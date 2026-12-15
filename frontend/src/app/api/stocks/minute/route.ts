import { NextResponse } from "next/server";
import { fetchMinute, fetchFiveDay } from "@/lib/minutely";

// 个股分时 / 五日分时（桌面 K 线面板用）。
//
// ?code=600519&kind=minute   → 当日分时（每分钟价格 + 均价 + 成交量）
// ?code=600519&kind=five     → 最近 5 个交易日分时
//
// 与项目其它行情代理一致：上游抖动返回 200 + 空数据 + 说明，
// 让面板显示「暂时取不到分时」而不是整块打成错误页。

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = (url.searchParams.get("code") || "").trim().slice(-6);
  const kind = url.searchParams.get("kind") === "five" ? "five" : "minute";

  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json(
      kind === "five"
        ? { code, days: [], error: "股票代码必须是 6 位数字" }
        : { code, points: [], prevClose: null, error: "股票代码必须是 6 位数字" },
      { status: 400 },
    );
  }

  if (kind === "five") {
    const r = await fetchFiveDay(code);
    return NextResponse.json({ code, days: r.days, error: r.error });
  }
  const r = await fetchMinute(code);
  return NextResponse.json({ code, points: r.points, prevClose: r.prevClose, error: r.error });
}
