import { NextResponse } from "next/server";
import { fetchKline, type KlineScale } from "@/lib/kline";

const VALID_SCALES: KlineScale[] = [240, 1200, 7200];

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = (url.searchParams.get("code") || "").trim();
  const code = raw.slice(-6);

  if (!/^\d{6}$/.test(code)) {
    return NextResponse.json(
      { code, scale: 240, bars: [], ma5: [], ma10: [], ma20: [], error: "股票代码必须是 6 位数字" },
      { status: 400 }
    );
  }

  // scale：240 日 / 1200 周 / 7200 月（新浪同一接口的三个档位）
  const scaleRaw = Number(url.searchParams.get("scale") || 240);
  const scale: KlineScale = VALID_SCALES.includes(scaleRaw as KlineScale)
    ? (scaleRaw as KlineScale)
    : 240;

  const daysRaw = Number(url.searchParams.get("days") || 120);
  // 夹在 20..250：少于 20 根画不出均线，多于 250 屏幕上也糊成一片。
  // 周/月线同样适用：120 根周线≈两年半，120 根月线≈十年，够看形态了。
  const days = Math.min(250, Math.max(20, Number.isFinite(daysRaw) ? daysRaw : 120));

  // 与项目其它行情代理一致：上游抖动返回 200 + 空数据 + 说明，
  // 让界面显示「暂时取不到走势」而不是把整个面板打成错误页。
  return NextResponse.json(await fetchKline(code, days, scale));
}
