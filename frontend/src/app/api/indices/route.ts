import { NextResponse } from "next/server";
import { swr } from "@/lib/server-cache";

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

/** 上游空值、'-' 必须保持 null；真实 0 不能被吞掉。 */
function numberOrNull(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const text = raw.trim();
  if (text === "" || text === "-" || text === "--") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function parseTencent(raw: string) {
  const results: {
    code: string;
    name: string;
    price: number | null;
    change: number | null;
    changePercent: number | null;
    amount: number | null;
  }[] = [];
  for (const cfg of INDEX_CONFIG) {
    const m = raw.match(new RegExp(`v_${cfg.code}="([^"]*)"`));
    if (!m) continue;
    const fields = m[1].split("~");
    if (fields.length < 10) continue;

    const price = numberOrNull(fields[3]);
    const prevClose = numberOrNull(fields[4]);

    const stampIdx = fields.findIndex((f) => /^\d{14}$/.test(f.trim()));
    let change: number | null;
    let changePercent: number | null;
    let amount: number | null = null;

    if (stampIdx >= 0) {
      change = numberOrNull(fields[stampIdx + 1]);
      changePercent = numberOrNull(fields[stampIdx + 2]);
      const amountWan = numberOrNull(fields[stampIdx + 7]);
      amount = amountWan === null ? null : amountWan * 1e4;
    } else {
      change = numberOrNull(fields[31]);
      changePercent = numberOrNull(fields[32]);
    }

    // 涨跌幅缺失时用昨收反推，避免展示为 0
    // 只有“确实缺失”才反推；真实平盘（0%）必须保留为 0。
    if (changePercent === null && price !== null && prevClose) {
      changePercent = Number((((price - prevClose) / prevClose) * 100).toFixed(2));
    }
    if (change === null && price !== null && prevClose) {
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

// 指数五档量级的数据，2 秒缓存对用户无感，却能把并行请求合并成一次。
const TTL_MS = 2000;
const STALE_MS = 8000;

async function load() {
  try {
    const codes = INDEX_CONFIG.map((i) => i.code).join(",");
    const resp = await fetch(`https://qt.gtimg.cn/q=${codes}`, {
      headers: { Referer: "https://finance.qq.com" },
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    const buf = await resp.arrayBuffer();
    const text = new TextDecoder("gbk").decode(buf);
    return { indices: parseTencent(text), source: "tencent" };
  } catch (e) {
    return {
      indices: [],
      source: "tencent",
      error: e instanceof Error ? e.message : "indices failed",
    };
  }
}

export async function GET() {
  const { value, age } = await swr("indices", TTL_MS, load, STALE_MS);
  return NextResponse.json(value, {
    status: 200,
    headers: { "x-cache-age": String(Math.round(age)) },
  });
}
