# -*- coding: utf-8 -*-
"""
统一的 LLM 客户端。

为什么要有这一层：
  项目原本直接写死调豆包（火山方舟 Responses API）。一旦账号欠费 / 模型下线 /
  想换个更便宜的供应商，就得改业务代码。这里把「怎么调模型」收敛成一个函数，
  业务侧只关心 prompt 和结果文本。

支持两种接口形态（用 LLM_API_STYLE 选）：
  - "responses"  ：火山方舟 /v1/responses（原豆包路径，入参 input/content 数组）
  - "chat"       ：OpenAI 兼容 /v1/chat/completions（workbuddy 反代、DeepSeek、
                   Kimi、GLM、以及绝大多数自建网关都是这个）

一个必须注意的坑：
  workbuddy 反代（127.0.0.1:8120）**即使传 stream:false 也返回 text/event-stream**。
  requests 的 resp.json() 会直接抛 JSONDecodeError。所以 chat 分支先看 content-type，
  是事件流就按 SSE 逐行拼 delta.content，不能想当然当 JSON 用。
"""

from __future__ import annotations

import json
from typing import Any

import requests

import config


# ============================================================
# 配置兜底：所有取值都走 config，业务侧不直接读环境变量
# ============================================================

def _cfg(name: str, default: Any = "") -> Any:
    return getattr(config, name, default)


def provider_name() -> str:
    """当前生效的供应商标识，会写进 AI 精选批次的 provider 字段。"""
    return str(_cfg("LLM_PROVIDER", "doubao") or "doubao")


def is_configured() -> bool:
    """没配 Key 就没必要发请求，直接让上层走降级。"""
    return bool(str(_cfg("LLM_API_KEY", "") or "").strip())


# ============================================================
# 错误翻译（火山方舟 / OpenAI 兼容网关的报错都翻成人话）
# ============================================================

_ERROR_HINTS = {
    # 火山方舟
    "AccountOverdueError": "账户余额不足（欠费），请到费用中心充值后重试",
    "InvalidApiKey": "API Key 无效或已被删除，请重新生成并更新配置",
    "AuthenticationError": "鉴权失败，请核对 API Key 是否属于当前账号",
    "ModelNotOpen": "该模型未开通，请到控制台「开通管理」开通对应模型",
    "ModelNotFound": "模型名不存在，请核对 LLM_MODEL 配置",
    "SetLimitExceeded": "触发限流，请降低调用频率或提升配额",
    "RateLimitExceeded": "触发限流，请稍后重试",
    "InvalidParameter": "请求参数不合法，请核对 LLM_BASE_URL 与 LLM_MODEL 是否匹配",
    # OpenAI 兼容网关常见
    "insufficient_quota": "账户额度不足，请充值后重试",
    "invalid_api_key": "API Key 无效，请核对配置",
    "rate_limit_exceeded": "触发限流，请稍后重试",
    "unauthorized": "API Key 无效或缺失，请核对 LLM_API_KEY 配置",
    "missing or invalid Authorization bearer": "API Key 无效或缺失，请核对 LLM_API_KEY 配置",
}


def _describe_error(resp: "requests.Response") -> str:
    """把 4xx/5xx 响应翻成「原因 + 该去哪儿处理」。

    只抛 raise_for_status() 的原话（403 Client Error: Forbidden for url: ...）
    用户看不出要做什么 —— 真正原因都在响应体里。
    """
    code = ""
    message = ""
    try:
        body = resp.json()
        err = body.get("error") if isinstance(body, dict) else None
        if isinstance(err, dict):
            code = str(err.get("code") or err.get("type") or "")
            message = str(err.get("message") or "")
        elif isinstance(body, dict):
            code = str(body.get("code") or body.get("type") or "")
            message = str(body.get("message") or "")
    except Exception:
        message = (resp.text or "").strip()[:200]

    # 网关/边缘返回 HTML 错误页（Cloudflare 的 1033 / 530 / 502 全是整页 HTML）。
    # 把整段 <!doctype html> 原样抛给前端，用户只能看到一屏标签，看不出该做什么。
    raw = (resp.text or "").lstrip()
    if raw[:1] == "<":
        status = resp.status_code
        if status in (502, 503, 530) or "cloudflare" in raw[:4000].lower():
            return (
                f"HTTP {status}：模型隧道离线（llm.qmapi.xyz 没有连上本机）"
                "，请确认本机 WorkBuddy(8120) 与 cloudflared 隧道在跑，然后重试"
            )
        return f"HTTP {status}：模型网关返回 HTML 而不是 JSON（代理异常，稍后重试）"

    hint = _ERROR_HINTS.get(code)
    if not hint:
        # 网关常把 code 放在 message 里，用包含匹配兜一次
        for key, text in _ERROR_HINTS.items():
            if key.lower() in (code + " " + message).lower():
                hint = text
                break

    if hint:
        return f"HTTP {resp.status_code} {code}：{hint}"
    detail = code or message or f"HTTP {resp.status_code}"
    if message and message != code:
        detail = f"{detail} / {message}"
    return detail[:300]


# ============================================================
# SSE 解析：workbuddy 反代强制流式，必须自己拼
# ============================================================

def _collect_sse(raw: str) -> str:
    """从 text/event-stream 里拼出完整回复文本。

    只取 choices[0].delta.content；reasoning_content 是模型的思考过程，
    不属于答案，丢掉（否则会把思维链当结论喂回业务逻辑）。
    """
    parts: list[str] = []
    for line in raw.splitlines():
        line = line.strip()
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload or payload == "[DONE]":
            continue
        try:
            obj = json.loads(payload)
        except json.JSONDecodeError:
            continue
        choices = obj.get("choices") or []
        if not choices:
            continue
        delta = choices[0].get("delta") or {}
        content = delta.get("content")
        if content:
            parts.append(str(content))
        # 少数网关把完整结果放在 message 而不是 delta
        msg = choices[0].get("message") or {}
        if not content and msg.get("content"):
            parts.append(str(msg["content"]))
    return "".join(parts)


# ============================================================
# 两种调用形态
# ============================================================

def _call_chat(prompt: str, system: str | None, max_tokens: int) -> str:
    """OpenAI 兼容 /v1/chat/completions（workbuddy / DeepSeek / GLM / Kimi）。"""
    messages: list[dict[str, str]] = []
    if system:
        messages.append({"role": "system", "content": system})
    messages.append({"role": "user", "content": prompt})

    payload: dict[str, Any] = {
        "model": _cfg("LLM_MODEL"),
        "messages": messages,
        "max_tokens": max_tokens,
        # 显式要非流式；但 workbuddy 会忽略它照样返回 SSE，所以下面还要认 content-type
        "stream": False,
    }
    # 部分国产模型用 reasoning 字段控制思考强度，豆包 / 方舟忽略该字段也不报错
    thinking = str(_cfg("LLM_THINKING", "") or "").strip().lower()
    if thinking in ("disabled", "off", "false", "0"):
        payload["thinking"] = {"type": "disabled"}

    resp = requests.post(
        str(_cfg("LLM_BASE_URL")).rstrip("/") + "/chat/completions",
        headers={
            "Authorization": f"Bearer {_cfg('LLM_API_KEY')}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=float(_cfg("LLM_TIMEOUT", 240)),
    )

    if resp.status_code != 200:
        # 错误体也要按 UTF-8 解，否则中文原因会变乱码
        resp.encoding = "utf-8"
        raise RuntimeError(_describe_error(resp))

    # ★ 关键：workbuddy 反代的响应头是裸的 `text/event-stream`，没有 charset。
    # requests 对没有 charset 的 text/* 一律按 ISO-8859-1 解码，
    # 中文会变成「æ¶¨åæ¿」这种乱码。必须显式指定 UTF-8。
    resp.encoding = "utf-8"

    ct = (resp.headers.get("content-type") or "").lower()
    if "event-stream" in ct:
        text = _collect_sse(resp.text)
        if not text.strip():
            raise RuntimeError("模型返回了空事件流（可能被上游限流，请稍后重试）")
        return text

    data = resp.json()
    try:
        return str(data["choices"][0]["message"]["content"])
    except (KeyError, IndexError, TypeError):
        return str(data)


def _responses_url() -> str:
    """方舟 Responses 端点的完整 URL。

    LLM_BASE_URL 的约定是「不带端点」的根（如 https://ark.cn-beijing.volces.com/api/v3），
    chat 分支自己拼 /chat/completions；responses 分支原来直接 POST 到根，
    实测返回 HTTP 404 —— 必须先补 /responses。
    兼容两种写法：配了完整端点就不重复追加。
    """
    base = str(_cfg("LLM_BASE_URL")).rstrip("/")
    return base if base.endswith("/responses") else base + "/responses"


def _call_responses(prompt: str, system: str | None, max_tokens: int) -> str:
    """火山方舟 /v1/responses（项目原路径，保留以兼容旧配置）。"""
    payload: dict[str, Any] = {
        "model": _cfg("LLM_MODEL"),
        "input": [
            {"role": "user", "content": [{"type": "input_text", "text": prompt}]},
        ],
    }
    if system:
        payload["instructions"] = system
    thinking = str(_cfg("LLM_THINKING", "") or "").strip().lower()
    if thinking in ("disabled", "off", "false", "0"):
        payload["thinking"] = {"type": "disabled"}

    resp = requests.post(
        _responses_url(),
        headers={
            "Authorization": f"Bearer {_cfg('LLM_API_KEY')}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=float(_cfg("LLM_TIMEOUT", 240)),
    )
    if resp.status_code != 200:
        resp.encoding = "utf-8"
        raise RuntimeError(_describe_error(resp))

    data = resp.json()
    if "output" in data:
        for item in data["output"]:
            if item.get("type") == "message":
                for c in item.get("content", []):
                    if c.get("type") == "output_text":
                        return c["text"]
    return str(data)


# ============================================================
# 对外入口
# ============================================================

def chat(prompt: str, system: str | None = None, max_tokens: int = 4000) -> str:
    """调一次模型，返回纯文本。

    失败一律抛 RuntimeError，文案已经是人话（见 _describe_error）。
    业务侧该降级的降级，不要吞成 500。
    """
    if not is_configured():
        raise RuntimeError(f"LLM_API_KEY 未配置（当前供应商 {provider_name()}）")

    style = str(_cfg("LLM_API_STYLE", "chat") or "chat").strip().lower()
    if style == "responses":
        return _call_responses(prompt, system, max_tokens)
    return _call_chat(prompt, system, max_tokens)
