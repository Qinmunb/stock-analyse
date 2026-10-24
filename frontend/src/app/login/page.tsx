"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import ThemePicker from "@/components/layout/ThemePicker";

// 登录 / 注册页（同一个页面两个模式）。
//
// 之前用的是浏览器原生 Basic Auth 弹窗 —— 那个框是浏览器画的，样式完全
// 不可控（系统白底灰框），和站点的深色金融终端风格完全打架。现在换成
// 这一页，视觉语言与主站一致：同一套深底 + 金色强调 + Georgia 衬线标题。
//
// 目标路径从 window.location 读，不用 useSearchParams：那个 hook 会让整棵
// 子树退化成纯客户端渲染（SSR 只能吐 fallback），首屏会白一下再闪出内容。

/** 只接受站内相对路径，避免开放重定向。 */
function safeNext(raw: string | null): string {
  if (!raw) return "/";
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  return raw;
}

type Mode = "login" | "register";

/**
 * 登录失败时把「环境事实」拼成一行给人看。
 *
 * 为什么要单独做这个：手机上打不开网页时，你看不到对方的控制台，
 * 用户也不会描述到底是「转圈」「白屏」还是「提示密码错」。以前这里
 * 只有一句笼统的错误，排查只能靠猜。把能拿到的信息（UA、屏幕、时区、
 * 是不是 HTTPS）一次性摊开，用户截图发过来就能定位。
 */
async function diagnose(res: Response): Promise<string> {
  const bits: string[] = [];
  bits.push(`HTTP ${res.status}`);
  try {
    bits.push(`ua=${navigator.userAgent.slice(0, 60)}`);
    bits.push(`screen=${screen.width}x${screen.height}`);
    bits.push(`tz=${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
    bits.push(`secure=${window.isSecureContext}`);
  } catch {
    /* 某些 App 内置浏览器会在这几个 API 上抛异常，忽略即可 */
  }
  return bits.join(" | ");
}

export default function AuthPage() {
  const router = useRouter();
  const [next, setNext] = useState("/");
  const [mode, setMode] = useState<Mode>("login");

  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [debug, setDebug] = useState("");

  const userRef = useRef<HTMLInputElement>(null);
  const passRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setNext(safeNext(p.get("next")));
    // ?mode=register 直接进注册（管理员分享注册链接时可用）
    if (p.get("mode") === "register") setMode("register");
    userRef.current?.focus();
  }, []);

  function switchMode(m: Mode) {
    setMode(m);
    setError("");
    setNotice("");
    setDebug("");
    setPassword("");
    setConfirm("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);

    try {
      if (mode === "register") {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user, password, confirm }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(data.error || `HTTP ${res.status}`);
          setDebug(await diagnose(res));
          setAttempts((n) => n + 1);
          return;
        }
        // 注册成功直接登录，省得再输一遍
        setNotice("注册成功，正在为你登录…");
        const li = await fetch("/api/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ user, password, next }),
        });
        if (li.ok) {
          router.replace(next);
          router.refresh();
          return;
        }
        setMode("login");
        setNotice("注册成功，请用新账号登录");
        setPassword("");
        return;
      }

      const res = await fetch("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user, password, next }),
      });

      if (res.ok) {
        router.replace(next);
        router.refresh();
        return;
      }

      const data = await res.json().catch(() => ({}));
      setError(data.error || `HTTP ${res.status}`);
      setDebug(await diagnose(res));
      // 只清密码，账号留着 —— 让人能改错的那一个
      setPassword("");
      setAttempts((n) => n + 1);
      passRef.current?.focus();
    } catch (e) {
      // 这里以前只写「网络异常」，手机上白屏 / WiFi 切换 / 证书问题全被
      // 归成这一句，用户和你都无从判断到底哪一步断了。
      setError("网络请求失败，请检查手机网络或换个网络再试");
      setDebug(`exception: ${e instanceof Error ? e.message : String(e)}`);
      setAttempts((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      {/* 登录页没有导航栏，主题切换器浮动在右下角 */}
      <ThemePicker variant="floating" />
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

      <main className="auth-panel">
        <form className="auth-form" onSubmit={submit} noValidate>
          <div className="auth-form-head">
            <span className="auth-eyebrow">
              {mode === "login" ? "MEMBER ACCESS" : "CREATE ACCOUNT"}
            </span>
            <h2>{mode === "login" ? "登录" : "注册"}</h2>
            <p>
              {mode === "login"
                ? "请使用账号进入工作台。"
                : "创建一个账号，开始使用盘前工作台。"}
            </p>
          </div>

          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "on" : ""}
              onClick={() => switchMode("login")}
            >
              登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={mode === "register" ? "on" : ""}
              onClick={() => switchMode("register")}
            >
              注册
            </button>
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
              placeholder="3~24 位字母数字"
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
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                placeholder={mode === "login" ? "请输入密码" : "至少 8 位"}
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

          {mode === "register" && (
            <div className="auth-field">
              <label htmlFor="auth-confirm">确认密码</label>
              <input
                id="auth-confirm"
                type={show ? "text" : "password"}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                placeholder="再输入一次"
                disabled={busy}
                required
              />
            </div>
          )}

          {error && (
            <div className="auth-error" role="alert">
              <span className="auth-error-mark">!</span>
              <span>
                {error}
                {attempts >= 3 && mode === "login" && (
                  <em>连续多次失败，请确认账号密码。</em>
                )}
              </span>
            </div>
          )}

          {notice && (
            <div className="auth-notice" role="status">
              <span className="auth-notice-mark">✓</span>
              <span>{notice}</span>
            </div>
          )}

          <button type="submit" className="auth-submit" disabled={busy}>
            {busy
              ? "处理中…"
              : mode === "login"
                ? "进 入 工 作 台"
                : "创 建 账 号"}
          </button>

          {debug && (
            <p className="auth-debug">
              <span>诊断</span>
              <code>{debug}</code>
            </p>
          )}

          <p className="auth-help">
            {mode === "login" ? (
              <>
                还没有账号？
                <button type="button" className="auth-link" onClick={() => switchMode("register")}>
                  立即注册
                </button>
              </>
            ) : (
              <>
                已有账号？
                <button type="button" className="auth-link" onClick={() => switchMode("login")}>
                  返回登录
                </button>
              </>
            )}
          </p>
        </form>
      </main>
    </div>
  );
}