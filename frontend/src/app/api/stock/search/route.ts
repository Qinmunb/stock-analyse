import { NextResponse, type NextRequest } from "next/server";

// 股票搜索（加自选时的输入提示）。
//
// 用东方财富的 suggest 接口而不是腾讯 smartbox：东财返回结构化 JSON（含
// SecurityTypeName「沪A/深A/京A」与 QuoteID），省掉解析 GBK 文本的活；
// 腾讯 smartbox 只给 `sh~600519~名称~拼音~GP-A` 这种 ~ 分隔串，虽然也能用，
// 但东财这份还带板块/概念之外的分类信息，过滤 A 股更准。
//
// 关键过滤：北交所（京A）在 Classify 里是 "NEEQ" 而不是 "AStock"，
// 只按 Classify==="AStock" 过滤会把北交所全漏掉，所以再看 SecurityTypeName。

const HOST = "https://searchapi.eastmoney.com/api/suggest/get";
// 东财前端写死的公开 token，非账号凭证
const TOKEN = "D43BF722C8E33BDC906FB84D85E326E8";
const TIMEOUT_MS = 6000;

interface EmRow {
  Code?: string;
  Name?: string;
  PinYin?: string;
  SecurityTypeName?: string;
  Classify?: string;
  QuoteID?: string;
  MktNum?: string;
}

export interface SuggestItem {
  code: string;
  name: string;
  pinyin: string;
  market: string; // 沪A / 深A / 京A
  prefix: "sh" | "sz" | "bj";
}

function prefixOf(mktNum: string | undefined, code: string): "sh" | "sz" | "bj" {
  // QuoteID 形如 1.600519 / 0.000001 / 0.920002：1=沪，0=深或北
  if (mktNum === "1") return "sh";
  if (/^(43|83|87|92|40|42)/.test(code)) return "bj";
  return "sz";
}

function isAShare(r: EmRow): boolean {
  if (!/^\d{6}$/.test(String(r.Code || ""))) return false;
  const name = r.SecurityTypeName || "";
  if (r.Classify === "AStock") return true;
  // 京A 的 Classify 是 NEEQ，靠这个字段捞回来
  return name === "沪A" || name === "深A" || name === "京A";
}

export async function GET(request: NextRequest) {
  const q = String(request.nextUrl.searchParams.get("q") || "").trim();
  const limit = Math.min(Math.max(Number(request.nextUrl.searchParams.get("limit") || 8), 1), 20);
  if (!q) return NextResponse.json({ items: [], error: null });

  const url = `${HOST}?input=${encodeURIComponent(q)}&type=14&token=${TOKEN}&count=${limit}`;
  try {
    const res = await fetch(url, {
      headers: {
        Referer: "https://www.eastmoney.com/",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { QuotationCodeTable?: { Data?: EmRow[] } };
    const rows = json.QuotationCodeTable?.Data || [];
    const items: SuggestItem[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      if (!isAShare(r)) continue;
      const code = String(r.Code);
      if (seen.has(code)) continue;
      seen.add(code);
      items.push({
        code,
        name: String(r.Name || code),
        pinyin: String(r.PinYin || "").toLowerCase(),
        market: String(r.SecurityTypeName || ""),
        prefix: prefixOf(r.MktNum, code),
      });
      if (items.length >= limit) break;
    }
    return NextResponse.json({ items, error: null });
  } catch (err) {
    // 搜索失败只是「补全不可用」，不该让加自选变不可用 —— 前端仍能按代码直接加
    return NextResponse.json({ items: [], error: (err as Error).message });
  }
}
