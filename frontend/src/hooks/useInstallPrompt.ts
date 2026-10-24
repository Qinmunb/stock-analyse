"use client";

import { useEffect, useState } from "react";

/**
 * PWA 安装入口。
 * ------------------------------------------------------------
 * 安卓 Chrome 基本不主动弹安装横幅（要满足活跃度启发式），但会在
 * 页面加载时抛 beforeinstallprompt —— 拦下它，等用户点「安装应用」
 * 再触发系统安装弹窗。「我的」弹层据此显示安装行。
 *
 * iOS Safari 不支持 beforeinstallprompt：只能走「分享 → 添加到主屏幕」，
 * 这里检测 iOS 显示引导文案而不是死按钮。
 * 已以 standalone 模式运行（即已安装）时整行隐藏。
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function useInstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    // display-mode: standalone = 已从桌面图标启动，不需要再装
    if (window.matchMedia("(display-mode: standalone)").matches) {
      setInstalled(true);
      return;
    }
    const onPrompt = (e: Event) => {
      e.preventDefault(); // 拦住 Chrome 自己的迷你横幅，改用站内按钮
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function install(): Promise<boolean> {
    if (!deferred) return false;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    setDeferred(null);
    return choice.outcome === "accepted";
  }

  // iOS 永远拿不到 beforeinstallprompt：可安装 = 未安装 且 是 iOS（走引导）
  const ios = isIOS();
  return {
    canInstall: !installed && (!!deferred || ios),
    installed,
    ios,
    install,
  };
}
