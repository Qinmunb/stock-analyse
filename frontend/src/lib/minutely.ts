// 分时 / 五日分时：桌面端与手机端（mobile/src/quotes.ts）共用同一批免费接口。
//
// 为什么不走后端：这两条都是「一只股票一次请求」的轻量 JSON，没有聚合价值，
// 而后端加路由要走 ECS 部署流程；Next 侧代理一层即可，浏览器同域无 CORS 问题。
//
// 数据源：
//   新浪分钟线 https://quotes.sina.cn/cn/api/openapi.php/CN_MinlineService.getMinlineData
//             → { result: { data: [{ m, p, avg_p, v }] } }，v 是「该分钟成交量（股）」，
//               不是累计值：264 行里有 135 行比上一行小，而全部相加才等于当日总量。
//   腾讯五日   https://web.ifzq.gtimg.cn/appstock/app/day/query?code=sh600000
//             → { data: { sh600000: { data: [{ date, data: ["0930 10.19 5024 5119456.00"] }] } } }
//             行内是「时间 价格 累计成交量（手） 累计成交额（元）」——这条才是累计，须差分。

const TIMEOUT_MS = 12_000;
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  Referer: "https://finance.sina.com.cn/",
};

/** 6 位代码 → 交易所前缀。与 lib/kline.ts 的 prefixOf 保持同一套规则。 */
export function symbolOf(code: string): string {
  if (/^(60|68|90|11|13|50|51|58)/.test(code)) return `sh${code}`;
  if (/^(43|83|87|92|40|42)/.test(code)) return `bj${code}`;
  return `sz${code}`;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === "" || s === "-") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface MinutePoint {
  /** HH:MM */
  t: string;
  price: number;
  /** 均价（新浪 avg_p），停牌或首分钟可能为 null */
  avg: number | null;
  /** 该分钟成交量，单位「手」（累计值已差分） */
  vol: number;
}

/**
 * 当日分时。
 *
 * 新浪的 v 字段是「该分钟成交量」，不是累计量：把 264 行全加起来正好等于当日总量，
 * 且中间有 135 行比上一行小。早先按累计量做差分，副图会变成一半柱子是 0、
 * 另一半忽高忽低 —— 差分只对腾讯五日那条有效。
 */
export async function fetchMinute(code: string): Promise<{
  points: MinutePoint[];
  prevClose: number | null;
  error: string | null;
}> {
  const symbol = symbolOf(code);
  try {
    const res = await fetch(
      `https://quotes.sina.cn/cn/api/openapi.php/CN_MinlineService.getMinlineData` +
        `?symbol=${symbol}&_=${Date.now()}`,
      { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      result?: {
        status?: { code?: number };
        data?: { m?: string; p?: string; avg_p?: string; v?: string }[];
      };
    };
    const rows = body.result?.data ?? [];
    if (!rows.length) throw new Error("无分时数据（可能停牌或尚未开盘）");

    const points: MinutePoint[] = [];
    for (const r of rows) {
      const price = num(r.p);
      if (price === null) continue;
      points.push({
        t: String(r.m ?? "").slice(0, 5),
        price,
        avg: num(r.avg_p),
        vol: (num(r.v) ?? 0) / 100, // 股 → 手
      });
    }
    if (!points.length) throw new Error("分时数据无法解析");

    // 昨收：新浪这条接口不直接给，用「首分钟均价 ≈ 昨收」不可靠，
    // 因此留给调用方用快照（/api/stock/quotes）补，这里只回传 null。
    return { points, prevClose: null, error: null };
  } catch (e) {
    return { points: [], prevClose: null, error: e instanceof Error ? e.message : "分时取不到" };
  }
}

export interface FiveDaySession {
  date: string; // YYYY-MM-DD
  label: string; // MM-DD
  points: { t: string; price: number; vol: number }[];
}

/** 最近 5 个交易日的分时，按时间升序（早 → 晚）。 */
export async function fetchFiveDay(code: string): Promise<{
  days: FiveDaySession[];
  error: string | null;
}> {
  const symbol = symbolOf(code);
  try {
    const res = await fetch(
      `https://web.ifzq.gtimg.cn/appstock/app/day/query?code=${symbol}&_=${Date.now()}`,
      { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as {
      data?: Record<string, { data?: { date?: string; data?: string[] }[] }>;
    };
    const raw = body.data?.[symbol]?.data ?? [];
    const days: FiveDaySession[] = [];
    for (const d of raw) {
      const date = String(d.date ?? "");
      if (date.length < 8) continue;
      let prev = 0;
      const points: { t: string; price: number; vol: number }[] = [];
      for (const line of d.data ?? []) {
        const parts = line.split(" ");
        if (parts.length < 3) continue;
        const price = num(parts[1]);
        const cum = num(parts[2]);
        if (price === null || cum === null) continue;
        points.push({
          t: `${parts[0].slice(0, 2)}:${parts[0].slice(2, 4)}`,
          price,
          vol: Math.max(cum - prev, 0),
        });
        prev = cum;
      }
      if (!points.length) continue;
      days.push({
        date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
        label: `${date.slice(4, 6)}-${date.slice(6, 8)}`,
        points,
      });
    }
    if (!days.length) throw new Error("无五日数据");
    return { days, error: null };
  } catch (e) {
    return { days: [], error: e instanceof Error ? e.message : "五日分时取不到" };
  }
}
