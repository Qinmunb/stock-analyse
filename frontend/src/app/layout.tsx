import type { Metadata } from "next";
import "./globals.css";
import MainLayout from "@/components/layout/MainLayout";

export const metadata: Metadata = {
  title: "盘前作战台 — A股盘前智能看板",
  description: "A股盘前财经新闻聚合、AI研判、盘中板块监测与盘后自选筛选",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full">
      <body className="min-h-full antialiased">
        <MainLayout>{children}</MainLayout>
      </body>
    </html>
  );
}
