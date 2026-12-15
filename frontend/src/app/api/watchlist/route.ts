import { NextResponse, type NextRequest } from "next/server";
import { currentUserId } from "@/lib/session-user";
import { autoRemoveFailedAiPicks } from "@/lib/ai-cleanup";

const BACKEND = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000";

/** 盘后全市场扫描结果。无产物时返回空分组，前端据此显示"尚未生成"。 */
function emptyResult(error: string) {
  return {
    trade_date: "",
    generated_at: "",
    from_cache: false,
    scan: null,
    picks: {
      label: "三条件 · 板块口径",
      hint: "五日内涨停 · 三日内回调不超过 10% · 所属板块不破 10 日线",
      count: 0,
      items: [],
    },
    picks_week: {
      label: "三条件 · 强势加速口径",
      hint: "当日涨停 · 近 5 日累计涨幅 >30% · 收盘偏离 5 日均线 ≥15%",
      count: 0,
      items: [],
    },
    picks_dual: {
      label: "二条件 · 强势封板口径",
      hint: "近 5 日累计涨幅 >30% · T 日收盘封板（收盘价 = 当日最高价）",
      count: 0,
      items: [],
    },
    picks_triple: {
      label: "三条件 · 封板连板口径",
      hint: "近 5 日累计涨幅 >30% · T 日收盘封板 · 连板数 ≥2",
      count: 0,
      items: [],
    },
    picks_combo: {
      label: "四条件 · 加速封板口径",
      hint: "开盘涨幅>3% · 近 5 日涨幅>30% · 连板≥2 · 偏离 5 日线 15%~20% · T 日收盘封板",
      count: 0,
      items: [],
    },
    picks_stable_a: {
      label: "稳定A · 连板≥4+中价+大盘不弱",
      hint: "筛选日涨停 · 5日涨幅>30% · 偏离5日线15~20% · 连板≥4 · 股价≥10元 · 当日大盘上涨家数≥40%",
      count: 0,
      items: [],
    },
    picks_stable_b: {
      label: "稳定B · 连板≥3+5日≥40%+中价",
      hint: "筛选日涨停 · 5日涨幅>30% · 偏离5日线15~20% · 连板≥3 · 5日涨幅≥40% · 股价≥10元",
      count: 0,
      items: [],
    },
    picks_merged: {
      label: "合并池 · 四口径并集",
      hint: "二条件强势封板 ∪ 三条件封板连板 ∪ 四条件加速封板 ∪ 三条件强势加速（去重）",
      count: 0,
      items: [],
    },
    picks_anomaly: {
      label: "已剔除 · 严重异动风险",
      hint: "仅过滤明日上涨达到阈值后新增的严重异动累计风险，普通异动、今日已达线不据此剔除；指数明日涨跌0%假设",
      count: 0,
      items: [],
    },
    board_ref: {
      label: "板块参考",
      hint: "近期不破 10 日线的行业板块，按离 10 日线的距离排序",
      count: 0,
      items: [],
    },
    funnel: null,
    sources: [],
    error,
  };
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const refresh = searchParams.get("refresh") || "false";
  const mode = searchParams.get("mode") || "auto";
  if (!["auto", "intraday", "close"].includes(mode)) return NextResponse.json({ error: "不支持的筛选模式" }, { status: 400 });
  try {
    const res = await fetch(
      `${BACKEND}/api/watchlist?refresh=${encodeURIComponent(refresh)}&mode=${mode}`,
      { cache: "no-store", signal: AbortSignal.timeout(180000) }
    );
    if (!res.ok) {
      return NextResponse.json(emptyResult(`后端返回 ${res.status}`));
    }
    const payload = await res.json();
    // 扫描完成 = 后端刚跑完 AI 精选的次日验证（auto_validate）：
    // 正好在这里把验证失败的票从当前账号自选里清掉（内部有游标，只删一次）。
    // 清理结果不并进扫描响应 —— AI 面板随后的 ai-picks 请求会带回 auto_removed。
    if (payload.screen_mode !== "intraday" && !payload.error) await autoRemoveFailedAiPicks(currentUserId(request));
    return NextResponse.json(payload);
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? "扫描超时" : "无法连接后端服务";
    return NextResponse.json(emptyResult(msg));
  }
}
