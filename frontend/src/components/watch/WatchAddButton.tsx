"use client";

import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { useMyWatch } from "@/hooks/useMyWatch";

// 列表行里的一键加自选。
//
// 挂在板块成分股、涨幅榜/跌幅榜这些「看到就想关注」的位置：不用先跳页、再搜索、
// 再从结果里挑 —— 少两次跳转。
//
// 已加入的票显示成勾，点一下移出（同一个按钮做两件事，避免两个图标挤在一行里）。

interface Props {
  code: string;
  name: string;
  /** 视觉尺寸：sm 用于表格行，md 用于卡片 */
  size?: "sm" | "md";
  /** 是否显示文字 */
  label?: boolean;
}

export default function WatchAddButton({ code, name, size = "sm", label = false }: Props) {
  const { items, add, remove, pending } = useMyWatch();
  const [flash, setFlash] = useState<"add" | "del" | null>(null);

  const hit = items.find((it) => it.code === code);
  const owned = Boolean(hit);
  const cls = `wab wab-${size}${owned ? " owned" : ""}${label ? " wab-labeled" : ""}`;

  async function toggle() {
    if (pending) return;
    if (owned) {
      await remove(code);
      setFlash("del");
    } else {
      await add(code, name);
      setFlash("add");
    }
    setTimeout(() => setFlash(null), 1200);
  }

  return (
    <button
      type="button"
      className={cls}
      onClick={(e) => {
        // 行本身可能是可点展开的（板块行），别顺带把抽屉打开
        e.stopPropagation();
        e.preventDefault();
        void toggle();
      }}
      disabled={pending}
      title={owned ? `把 ${name} 移出自选` : `把 ${name} 加入自选`}
      aria-label={owned ? `把 ${name} 移出自选` : `把 ${name} 加入自选`}
      aria-pressed={owned}
      data-flash={flash ?? undefined}
    >
      {owned ? <Check /> : <Plus />}
      {label && <span>{owned ? "已自选" : "加自选"}</span>}
    </button>
  );
}
