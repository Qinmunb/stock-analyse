/**
 * 标签页可见性工具。
 * 后台标签页继续轮询既费电又白白打后端与上游行情接口，
 * 因此所有定时刷新都先过 pageHidden()；回前台时用 onPageVisible 立即补一次，
 * 避免用户切回来看到的是切走前的旧价。
 */

export function pageHidden(): boolean {
  return typeof document !== "undefined" && document.hidden;
}

/** 注册 visibilitychange 监听，仅在变为可见时回调；返回取消函数。 */
export function onPageVisible(cb: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const handler = () => {
    if (!document.hidden) cb();
  };
  document.addEventListener("visibilitychange", handler);
  return () => document.removeEventListener("visibilitychange", handler);
}
