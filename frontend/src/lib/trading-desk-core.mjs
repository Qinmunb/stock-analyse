/**
 * 盘前简报 / 收盘复盘纯计算核心（无框架依赖）。
 * 用 .mjs 供 Node 内置测试直接运行；TypeScript 通过 .d.ts 取类型。
 */

function pct(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function compact(value, limit = 120) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function buildMorningBrief({ overview, analysis, news, watchCount }) {
  const indices = (overview && overview.indices) || [];
  const sh = indices.find((index) => index.code === "sh000001");
  const breadth = (overview && overview.breadth) || null;
  const emotion = (overview && overview.emotion) || null;
  const topBoards = (overview && overview.top_industry_boards) || [];

  const up = breadth ? breadth.up : 0;
  const down = breadth ? breadth.down : 0;
  const tradeDay = breadth ? true : null;
  const stance = (analysis && analysis.market_sentiment) || (breadth ? (up > down ? "偏多" : down > up ? "偏空" : "无法判断") : "无法判断");

  const headline = analysis && analysis.comprehensive_summary
    ? compact(analysis.comprehensive_summary, 180)
    : news && news.total_items
      ? `今日已收录 ${news.total_items} 条新闻，等待生成综合研判。`
      : "尚未建立今日新闻快照。先拉取新闻，再生成结论。";

  const metrics = [
    {
      label: "上证指数",
      value: sh && sh.price !== null && sh.price !== undefined ? sh.price.toFixed(2) : "—",
      detail: pct(sh && sh.change_pct),
      tone: sh && sh.change_pct > 0 ? "positive" : sh && sh.change_pct < 0 ? "negative" : "neutral",
    },
    {
      label: "上涨 / 下跌",
      value: breadth ? `${up} / ${down}` : "—",
      detail: breadth ? `上涨占比 ${breadth.up_ratio.toFixed(1)}%` : "宽度数据未取得",
      tone: breadth && up > down ? "positive" : breadth && down > up ? "negative" : "neutral",
    },
    {
      label: "涨停 / 跌停",
      value: emotion ? `${emotion.limit_up === null || emotion.limit_up === undefined ? "—" : emotion.limit_up} / ${emotion.limit_down === null || emotion.limit_down === undefined ? "—" : emotion.limit_down}` : "—",
      detail: emotion && emotion.broken_ratio !== null && emotion.broken_ratio !== undefined ? `炸板率 ${emotion.broken_ratio}%` : "情绪池未取得",
      tone: emotion && (emotion.broken_ratio || 0) > 30 ? "warn" : "neutral",
    },
    {
      label: "自选",
      value: `${watchCount}`,
      detail: "只关注标的",
      tone: "neutral",
    },
  ];

  const headlines = (analysis && analysis.pre_market_headlines) || [];
  const risks = (analysis && analysis.risk_warnings) || [];
  const focus = (analysis && analysis.key_focus_today) || [];

  const sections = [
    {
      key: "headlines",
      title: "先看什么",
      items: headlines.slice(0, 4).map((item) => `${item.title}：${compact(item.summary, 90)}`),
      empty: "AI 研判还没有生成要闻。",
    },
    {
      key: "sectors",
      title: "板块强弱",
      items: topBoards.slice(0, 4).map((board) => `${board.name} ${pct(board.change_pct)}${board.leader_name ? ` · 领涨 ${board.leader_name}` : ""}`),
      empty: "板块数据暂不可用。",
    },
    {
      key: "risks",
      title: "风险与验证",
      items: risks.slice(0, 4).map((risk) => compact(risk, 120)),
      empty: "AI 研判生成后会列出需要核对的风险。",
      tone: "warn",
    },
    {
      key: "focus",
      title: "今天盯什么",
      items: focus.slice(0, 4).map((item) => compact(item, 120)),
      empty: "等待生成今日关注清单。",
    },
  ];

  return {
    as_of: (overview && overview.as_of) || (news && news.fetch_time) || "",
    trade_day: tradeDay,
    headline,
    stance,
    metrics,
    sections,
    disclaimer: "以上为公开数据归纳，不构成投资建议。",
  };
}

export function buildDailyReview({ rows, overview }) {
  const up = rows.filter((row) => (row.change_pct || 0) > 0).length;
  const down = rows.filter((row) => (row.change_pct || 0) < 0).length;
  const alertCount = rows.filter((row) => row.triggers.length > 0).length;
  const missingKline = rows.filter((row) => !row.kline_available).length;

  const reviewRows = rows.map((row) => ({
    code: row.code,
    name: row.name,
    change_pct: row.change_pct,
    triggered: row.triggers,
    note: row.triggers.length
      ? row.triggers.map((trigger) => trigger.label).join(" · ")
      : row.change_pct === null
        ? "行情未取得，复盘不可判定"
        : "未触发预设信号",
  }));

  const tomorrow = [
    up > down ? "自选整体偏强，明日优先验证强势能否延续。" : down > up ? "自选整体偏弱，明日先看止跌信号，不急于加仓。" : "自选涨跌均衡，明日以观察为主。",
    alertCount > 0 ? `${alertCount} 只触发了预警，明日开盘先复核这些标的。` : "今日无预警触发，明日维持原规则即可。",
    overview && overview.degraded ? "行情源处于降级状态，复盘结论的可信度需要打折。" : "行情源完整，复盘结论具备可比性。",
  ];

  return {
    as_of: (overview && overview.as_of) || "",
    summary: `自选 ${rows.length} 只：上涨 ${up}，下跌 ${down}，预警 ${alertCount}。`,
    stats: [
      { label: "自选上涨", value: `${up}`, tone: "positive" },
      { label: "自选下跌", value: `${down}`, tone: "negative" },
      { label: "触发预警", value: `${alertCount}`, tone: alertCount ? "warn" : "neutral" },
      { label: "K 线缺失", value: `${missingKline}`, tone: missingKline ? "warn" : "neutral" },
    ],
    rows: reviewRows,
    tomorrow,
  };
}
