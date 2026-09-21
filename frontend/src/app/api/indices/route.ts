import { NextResponse } from "next/server";

// 指数行情代理：浏览器直连腾讯 JSONP 接口受 CORS 限制，
// 改由 Next 服务端拉取（Node 侧无同源限制）并做 GBK 解码。
//
// 解析注意：腾讯各品种字段布局略有差异，涨跌额/涨跌幅位置并不固定，
// 因此锚定在 14 位时间戳字段之后（T+1=涨跌额, T+2=涨跌幅%），
// 解析不到时才退回固定下标。旧实现把 fields[4]/[5] 当作涨跌额/涨跌幅
// 兜底，而这两个位置实际是昨收/开盘，会在缺字段时给出错误数值。
const INDEX_CONFIG: { code: string; name: string }[] = [
  { code: "sh000001", name: "上证指数" },
  { code: "sz399001", name: "深证成指" },
  { code: "sz399006", name: "创业板指" },
  { code: "sh000688", name: "科创50" },
  { code: "sh000300", name: "沪深300" },
];

function parseTencent(raw: string) {
  const results = [];
  for (const cfg of INDEX_CONFIG) {
    const m = raw.match(new RegExp(`v_${cfg.code}="([^"]*)"`));
    if (!m) continue;
    const fields = m[1].split("~");
    if (fields.length < 10) continue;

    const price = parseFloat(fields[3]) || 0;
    const prevClose = parseFloat(fields[4]) || 0;

    const stampIdx = fields.findIndex((f) => /^\d{14}$/.test(f.trim()));
    let change: number;
    let changePercent: number;
    let amount: number | null = null;

    if (stampIdx >= 0) {
      change = parseFloat(fields[stampIdx + 1]) || 0;
      changePercent = parseFloat(fields[stampIdx + 2]) || 0;
      const amountWan = parseFloat(fields[stampIdx + 7]);
      amount = Number.isFinite(amountWan) ? amountWan * 1e4 : null;
    } else {
      change = parseFloat(fields[31]) || 0;
      changePercent = parseFloat(fields[32]) || 0;
    }

    // 涨跌幅缺失时用昨收反推，避免展示为 0
    if (!changePercent && prevClose) {
      changePercent = Number((((price - prevClose) / prevClose) * 100).toFixed(2));
    }
    if (!change && prevClose) {
      change = Number((price - prevClose).toFixed(2));
    }

    results.push({
      code: cfg.code,
      name: fields[1] || cfg.name,
      price,
      change,
      changePercent,
      amount,
    });
  }
  return results;
}

export async function GET() {
  try {
    const codes = INDEX_CONFIG.map((i) => i.code).join(",");
    const resp = await fetch(`https://qt.gtimg.cn/q=${codes}`, {
      headers: { Referer: "https://finance.qq.com" },
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const buf = await resp.arrayBuffer();
    const text = new TextDecoder("gbk").decode(buf);
    return NextResponse.json({ indices: parseTencent(text), source: "tencent" });
  } catch (e) {
    return NextResponse.json(
      { indices: [], source: "tencent", error: e instanceof Error ? e.message : "indices failed" },
      { status: 200 }
    );
  }
}
