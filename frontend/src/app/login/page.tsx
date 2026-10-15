"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// 站内登录页。
//
// 之前用的是浏览器原生 Basic Auth 弹窗 —— 那个框是浏览器画的，样式完全
// 不可控（系统白底灰框），和站点的深色金融终端风格完全打架。现在换成
// 这一页，视觉语言与主站一致：同一套深底 + 金色强调 + Georgia 衬线标题。
//
// 目标路径从 window.location 读，不用 useSearchParams：那个 hook 会让整棵
// 子树退化成纯客户端渲染（SSR 只能吐 fallback），首屏会白一下再闪出内容。
// 这里只需要一个查询参数，location.search 完全够用。

/**
 * 只接受站内相对路径，避免开放重定向：
 * 攻击者可以构造 ?next=//evil.com 把登录后的人甩到钓鱼站。
 */
function safeNext(raw: string | null): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

export default function LoginPage() {
  const router = useRouter();
  const [next, setNext] = useState("/");

  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState(0);

  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNext(safeNext(new URLSearchParams(window.location.search).get("next")));
    userRef.current?.focus();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);

    try {
      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user, password, next }),
      });

      if (res.ok) {
        // 服务端还会再校验一次 next，这里跳转的只是体验
        router.replace(next);
        router.refresh();
        return;
      }

      const data = await res.json().catch(() => ({}));
      setError(data.error || `HTTP ${res.status}`);
      // 只清密码，账号留着 —— 让人能改错的那一个
      setPassword("");
      setAttempts((n) => n + 1);
      passRef.current?.focus();
    } catch {
      setError("网络异常，请稍后重试");
      setAttempts((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      {/* 左侧品牌区：编辑部封面式排版 */}
      <aside className="auth-brand">
        <div className="auth-brand-inner">
          <div className="auth-logo">
            盘前<em>.</em>
            <small>Pre-Market Terminal</small>
          </div>

          <h1 className="auth-headline">
            A 股盘前
            <br />
            决策工作台
          </h1>

          <p className="auth-lede">
            隔夜要闻聚合 · AI 综合研判
            <br />
            盘中板块监测 · 盘后自选筛选
          </p>

          <ul className="auth-feats">
            <li>
              <b>盘前新闻聚合</b>
              <span>一键抓取财经新闻，经大模型综合分析给出当日观察重点</span>
            </li>
            <li>
              <b>板块行情监测</b>
              <span>实时板块涨跌概览，支持下钻查看成分股</span>
            </li>
            <li>
              <b>盘后自选筛选</b>
              <span>涨停、近三日跌幅、连涨板块三类信号清单</span>
            </li>
          </ul>

          <p className="auth-disclaimer">
            本站数据来自公开行情源与公开新闻源，仅供研究参考，不构成投资建议。
          </p>
        </div>
      </aside>

      {/* 右侧表单区 */}
      <main className="auth-panel">
        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="auth-form-head">
            <span className="auth-eyebrow">MEMBER ACCESS</span>
            <h2>登录</h2>
            <p>请使用管理员分配的账号进入工作台。</p>
          </div>

          <div className="auth-field">
            <label htmlFor="auth-user">账号</label>
            <input
              id="auth-user"
              ref={userRef}
              value={user}
              onChange={(e) => setUser(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="请输入账号"
              disabled={busy}
              required
            />
          </div>

          <div className="auth-field">
            <label htmlFor="auth-pass">密码</label>
            <div className="auth-pass-wrap">
              <input
                id="auth-pass"
                ref={passRef}
                type={show ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="请输入密码"
                disabled={busy}
                required
              />
              <button
                type="button"
                className="auth-eye"
                onClick={() => setShow((v) => !v)}
                aria-label={show ? "隐藏密码" : "显示密码"}
                tabIndex={-1}
              >
                {show ? "隐藏" : "显示"}
              </button>
            </div>
          </div>

          {error && (
            <div className="auth-error" role="alert">
              <span className="auth-error-mark">!</span>
              <span>
                {error}
                {attempts >= 3 && (
                  <em>连续多次失败，请确认账号密码或联系管理员。</em>
                )}
              </span>
            </div>
          )}

          <button type="submit" className="auth-submit" disabled={busy}>
            {busy ? "验证中…" : "进 入 工 作 台"}
          </button>

          <p className="auth-help">
            账号由管理员开通 · 忘记密码请联系管理员重置
          </p>
        </form>
      </main>
    </div>
  );
}