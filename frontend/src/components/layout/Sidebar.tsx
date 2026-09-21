"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { TrendingUp, Search, Zap, Layers } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "盘前", icon: Zap },
  { href: "/sectors", label: "板块", icon: Layers },
  { href: "/screen", label: "选股", icon: Search },
];

export default function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="nav-rail">
      <Link href="/" className="mb-6 flex justify-center" title="返回盘前作战台">
        <TrendingUp className="h-6 w-6" />
      </Link>

      {/* Nav Items */}
      <nav className="flex flex-col items-center gap-1">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              title={label}
              className={`nav-link ${active ? "active" : ""}`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Bottom spacer */}
      <div className="mt-auto" />
    </aside>
  );
}
