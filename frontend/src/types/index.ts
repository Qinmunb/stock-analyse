// ============================================================
// 行情基础类型
// ============================================================

// 指数行情（腾讯接口，简化版，兼容早期组件）
export interface IndexQuote {
  code: string;
  name: string;
  price: number | null;
  change: number | null;
  changePercent: number | null;
}

// 指数行情（后端 /api/market/overview，字段更全）
export interface IndexQuoteFull {
  code: string;
  name: string;
  /** null = 上游未提供，绝不等同于真实 0 */
  price: number | null;
  prev_close: number | null;
  open: number | null;
  change: number | null;
  change_pct: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  amount: number | null;
  turnover_rate: number | null;
  as_of: string;
}

// 新闻条目
export interface NewsItem {
  title: string;
  content: string;
  time: string;
  source: string;
}

// 新闻拉取结果
export interface NewsFetchResult {
  flash_news: NewsItem[];
  economic_calendar: NewsItem[];
  cls_telegraph: NewsItem[];
  main_news: NewsItem[];
  cctv_news: NewsItem[];
  fetch_time: string;
  sources_attempted: number;
  sources_succeeded: number;
  total_items: number;
}

// ============================================================
// AI 综合分析
// ============================================================

export interface NewsAnalysis {
  market_sentiment: string;
  sentiment_reason: string;
  sentiment_score: number;
  confidence: number;
  comprehensive_summary: string;
  market_environment: MarketEnvironment | null;
  breadth_reading: string;
  capital_flow: CapitalFlow | null;
  technical_position: TechnicalPosition | null;
  news_sector_linkage: NewsSectorLink[];
  cross_validation: CrossValidation | null;
  sector_rotation: SectorRotation | null;
  scenarios: Scenario[];
  risk_level: string;
  watchlist: WatchItem[];
  pre_market_headlines: Headline[];
  bullish_factors: Factor[];
  bearish_factors: Factor[];
  international_markets: InternationalMarkets | null;
  policy_developments: PolicyItem[];
  sector_hotspots: Hotspot[];
  risk_warnings: string[];
  key_focus_today: string[];
  is_fallback?: boolean;
  // "model" = 真的调了外部模型（供应商见 llm_provider）；
  // "local-evidence" = 模型不可用，降级为本地证据分析。
  // 旧值 "doubao" 保留在联合类型里，兼容仍在缓存里的历史响应。
  analysis_mode?: "model" | "doubao" | "local-evidence";
  llm_provider?: string;
  provider_error?: string;
  market_as_of?: string;
  market_sources?: SourceStatus[];
}

export interface MarketEnvironment {
  trend?: string;
  risk_appetite?: string;
  liquidity?: string;
  style?: string;
  note?: string;
}

export interface CapitalFlow {
  summary?: string;
  net_inflow_sectors?: string[];
  net_outflow_sectors?: string[];
  signal?: string;
}

export interface TechnicalPosition {
  index_view?: string;
  key_levels?: string[];
  volume_note?: string;
}

export interface NewsSectorLink {
  news?: string;
  sectors?: string[];
  expectation?: string;
  market_confirmation?: string;
  evidence?: string;
  note?: string;
}

export interface CrossValidation {
  confirmed?: string[];
  contradicted?: string[];
  gaps?: string[];
}

export interface SectorRotation {
  leading?: string[];
  lagging?: string[];
  rotation_logic?: string;
}

export interface Scenario {
  name?: string;
  probability?: string;
  trigger?: string;
  market_implication?: string;
  sectors?: string[];
}

export interface WatchItem {
  name?: string;
  code?: string;
  reason?: string;
  trigger?: string;
}

export interface Headline {
  title: string;
  summary: string;
  impact: string;
  confidence: number;
  sectors?: string[];
  source?: string;
}

export interface Factor {
  factor: string;
  source: string;
  sectors_affected: string[];
  evidence_strength?: number;
}

export interface InternationalMarkets {
  us_market: MarketInfo | null;
  europe_market: MarketInfo | null;
  asia_overnight: MarketInfo | null;
  key_global_events: string[];
}

export interface MarketInfo {
  index: string;
  change: string;
  summary: string;
}

export interface PolicyItem {
  policy: string;
  source: string;
  sectors_affected: string[];
}

export interface Hotspot {
  sector: string;
  catalyst: string;
  strength: string;
  driver_type?: string;
  board_change_pct?: number | null;
  board_code?: string;
  persistence?: string;
  note?: string;
}

// ============================================================
// 盘中市场数据
// ============================================================

export interface SourceStatus {
  name: string;
  ok: boolean;
  detail: string;
}

// 板块行情。降级到新浪数据源时资金/涨跌家数类字段为 null
export interface SectorBoard {
  code: string;
  name: string;
  board_type: string;
  change_pct: number | null;
  change: number | null;
  index_value: number | null;
  turnover: number | null;
  turnover_rate: number | null;
  market_cap: number | null;
  main_inflow: number | null;
  huge_inflow: number | null;
  huge_inflow_pct: number | null;
  up_count: number | null;
  down_count: number | null;
  flat_count: number | null;
  member_count: number | null;
  leader_name: string;
  leader_code: string;
  leader_change_pct: number | null;
  laggard_name: string;
  laggard_code: string;
  laggard_change_pct: number | null;
  as_of: string;
  source: string;
  rank: number;
}

export interface MarketBreadth {
  total: number;
  scanned: number;
  complete: boolean;
  failed_pages: number;
  up: number;
  down: number;
  flat: number;
  suspended: number;
  limit_up: number;
  limit_down: number;
  up_ratio: number;
  buckets: Record<string, number>;
  fetched_at: string;
  source: string;
}

export interface EmotionPools {
  trade_date: string;
  fetched_at: string;
  source: string;
  limit_up: number | null;
  limit_down: number | null;
  broken: number | null;
  strong: number | null;
  broken_ratio: number | null;
}

export interface BoardStock {
  code: string;
  name: string;
  price: number | null;
  change_pct: number | null;
  turnover_rate: number | null;
  market_cap: number | null;
  main_inflow: number | null;
}

export interface MarketOverview {
  as_of: string;
  /** 是否发生数据源降级；具体缺失字段见 missing_fields */
  degraded?: boolean;
  missing_fields?: string[];
  indices: IndexQuoteFull[];
  breadth: MarketBreadth | null;
  emotion: EmotionPools | null;
  top_industry_boards: SectorBoard[];
  top_concept_boards: SectorBoard[];
  bottom_industry_boards: SectorBoard[];
  top_inflow_boards: SectorBoard[];
  top_outflow_boards: SectorBoard[];
  gainers: BoardStock[];
  losers: BoardStock[];
  sources: SourceStatus[];
  error: string;
}

export type BoardType = "industry" | "concept";
export type BoardSort = "change" | "inflow" | "turnover";

export interface SectorListResponse {
  board_type: BoardType;
  sort: BoardSort;
  as_of: string;
  total: number;
  boards: SectorBoard[];
  degraded: boolean;
  source: string;
  error: string;
}

export interface BoardStocksResponse {
  board_code: string;
  board_name: string;
  as_of: string;
  stocks: BoardStock[];
  error: string;
}

// 前端在 SectorBoard 之上叠加的「监测」信息
export interface SectorWatchRow extends SectorBoard {
  rankDelta: number;        // 排名变化（正数=名次上升）
  changeDelta: number;      // 相邻两次快照的涨跌幅变化（涨速，百分点）
  surged: boolean;          // 涨速异动
  fresh: boolean;           // 新进入前列
  displayRank: number;      // 当前排序下的展示名次
}

// 涨跌幅榜
export interface StockMover {
  code: string;
  name: string;
  price: number | null;
  changePct: number | null;
}

// AI 选股（功能已下线，仅保留行情行结构供参考）
export interface StockResult {
  code: string;
  name: string;
  price: number;
  change_pct: number;
  pe_ratio: number;
  pb_ratio: number;
  market_cap: number;
}

// ---------- 自选（盘后全市场扫描） ----------

/**
 * 入选个股：同时满足四个条件（2026-10-25 口径）。
 *   ① 近 5 个交易日出现过涨停        -> days_since_limit_up / limit_up_date
 *   ② 近 3 个交易日累计回调 ≤ 10%    -> change_3d
 *   ③ 近 3 日收盘不破当日 5 日均线   -> ma5_hold_3d
 *   ④ 现价 ≤ 20 元                   -> price
 *   板块字段仅作参考信息，不再是筛选条件。
 */
export interface WatchPick {
  code: string;
  name: string;
  price: number;
  change_pct: number;
  turnover_rate?: number | null;
  market_cap?: number | null;
  /** 主力净流入（元），数据源降级时为 null */
  main_inflow?: number | null;
  // ---- 条件 ① ----
  /** 距最近一次涨停的交易日偏移：0 = 扫描当日，N = T-N（交易日口径） */
  days_since_limit_up?: number | null;
  limit_up_date?: string | null;
  limit_up_pct?: number | null;
  /** 连板数 */
  streak?: number | null;
  limit_up_count?: number | null;
  limit_up_days?: string[] | null;
  // ---- 条件 ② ----
  /** 近 3 个交易日累计涨跌幅，必须 ≥ -10 */
  change_3d?: number | null;
  /** 近 5 个交易日累计涨跌幅（方案三条件②的判定依据） */
  change_5d?: number | null;
  /** 近日成交额（元，universe 快照的最新交易日），参考列，缺数据为 null */
  amount?: number | null;
  // ---- 条件 ③：近 3 日收盘都不破当日 5 日均线 ----
  ma5_hold_3d?: boolean | null;
  /** 收盘价偏离 5 日均线的百分比（方案三条件③的判定依据） */
  ma5_gap?: number | null;
  /** T 日收盘价是否等于当日最高价（即封在涨停板上）；方案四/五的判定依据 */
  sealed?: boolean | null;
  /** T 日开盘涨幅（开盘 / 前收 - 1，%），参考列 */
  t_open_chg?: number | null;
  // ---- 板块参考（非筛选条件） ----
  board_code?: string | null;
  board_name?: string | null;
  board_change_pct?: number | null;
  board_streak?: number | null;
  /** 板块指数收盘价高出自身 10 日线的百分比（截至昨收） */
  board_gap_pct?: number | null;
  /** 连续守住 10 日线的交易日数（截至昨收） */
  board_hold_days?: number | null;
  board_ma10?: number | null;
  // ---- 条件 ③ 的当日实时口径 ----
  /** 板块当日实时涨跌幅（含盘中）；null 表示取不到实时数据 */
  board_live_change_pct?: number | null;
  /** 把当日实时涨跌并进 10 日均线后的站位（%）；负值表示已跌破 */
  board_live_gap_pct?: number | null;
  board_live_ma10?: number | null;
  /** 当日盘中是否仍站在 10 日线上方；null 表示实时数据缺失 */
  board_live_above?: boolean | null;
  board_live_known?: boolean;
  // ---- 合并池（方案九）专用：这只股票命中了哪几个口径 ----
  /** 命中口径名列表，例如 ["二条件","三条件·封板","四条件·加速封板","三条件·强势加速"] */
  merged_hits?: string[] | null;
  /** 命中口径的个数（1~4），用于按共振强度排序 */
  merged_hit_count?: number | null;
  // ---- 严重异动风险（方案十）专用 ----
  /** 最近 10 个交易日收盘涨跌幅偏离值累计（%），个股涨跌幅 − 对应指数涨跌幅 */
  anomaly_dev10?: number | null;
  /** 最近 2 个交易日累计偏离值（%） */
  anomaly_dev2?: number | null;
  anomaly_events3?: number | null;
  anomaly_triggered?: boolean | null;
  anomaly_forecast?: boolean | null;
  anomaly_need?: number | null;
  /** 该股单日涨停幅度（%），10/20/30 */
  anomaly_limit_pct?: number | null;
  anomaly_dev30?: number | null;
  anomaly_trigger_price?: number | null;
  anomaly_rule?: string | null;
  anomaly_benchmark?: string | null;
  anomaly_index_assumption?: number | null;
  anomaly_status?: string | null;
  anomaly_rule_version?: string;
}

/** 兼容旧字段名：旧契约里这个类型叫 WatchStock（且含跌超组专用字段）。 */
export type WatchStock = WatchPick;

export interface WatchBoard {
  code: string;
  name: string;
  board_type: BoardType | string;
  change_pct: number;
  change_1d?: number | null;
  change_2d?: number | null;
  streak: number;
  leader_name?: string | null;
  turnover?: number | null;
  /** 板块指数收盘价 */
  close?: number | null;
  /** 板块指数自身 10 日线 */
  ma10?: number | null;
  /** 收盘价高出 10 日线的百分比 */
  gap_pct?: number | null;
  /** 连续守住 10 日线的交易日数 */
  hold_days?: number | null;
}

/** 三条件的收敛漏斗：每一步剩下多少只。 */
export interface WatchFunnel {
  /** 全市场样本 */
  universe: number;
  /** 仅条件 ①：五日内涨停 */
  limit_up: number;
  /** 叠加条件 ②：三日内回调 ≤ 10% */
  pullback: number;
  /** 方案一③：板块不破 10 日线 = 方案一最终 picks（截至昨收口径） */
  board_hold: number;
  /** 满足 ①② 但板块不达标（或取不到板块数据）而落选的数量 */
  no_board: number;
  /** 截至昨收符合、但按当日实时涨跌板块已跌破 10 日线的数量 */
  live_broken?: number;
  /** 方案三②（2026-11-18 改版）：当日涨停（T-0）的数量。旧缓存可能没有这些键，故为可选 */
  strong_today?: number;
  /** 方案三③：当日涨停 且 近 5 日累计涨幅 > 30% */
  strong_gain?: number;
  /** 方案三④：再叠加收盘偏离 5 日均线 ≥ 15% = 方案三最终 picks */
  strong_gap?: number;
  /** 当日涨停但 5 日涨幅 / 偏离度缺数据而无法判定的数量 */
  strong_missing?: number;
  /** 方案四（2026-11-24）：近 5 日累计涨幅 > 30% 的数量 */
  sealed_gain?: number;
  /** 方案四：再叠加 T 日收盘封板 = 二条件最终 picks */
  sealed_close?: number;
  /** 方案五：再叠加连板 ≥ 2 = 三条件最终 picks */
  sealed_streak?: number;
  /** 5 日涨幅 / 封板 / 连板缺数据而无法判定的数量 */
  sealed_missing?: number;
  /** 方案六（2026-11-25）：当日开盘涨幅 > 3% 的数量 */
  combo_open?: number;
  /** 方案六②：再叠加近 5 日累计涨幅 > 30% */
  combo_gain?: number;
  /** 方案六③：再叠加连板 ≥ 2 */
  combo_streak?: number;
  /** 方案六④：再叠加偏离 5 日均线 15%~20%（触板候选最终） */
  combo_gap?: number;
  /** 方案六⑤：再叠加 T 日收盘封板 = 最终可成交 picks */
  combo_sealed?: number;
  /** 开盘涨幅 / 5 日涨幅 / 偏离度 / 封板缺数据而无法判定的数量 */
  combo_missing?: number;
  /** 方案七/八（2026-11-25）：筛选日涨停（days_since_limit_up==0）数量 */
  stable_today?: number;
  /** 稳定池基础：5日>30% + 连板≥2 + 偏离15~20% */
  stable_base?: number;
  /** 稳定A：过连板≥4+价≥10、只差大盘门槛前的数量 */
  stable_a_pool?: number;
  /** 稳定A 最终（再要求大盘上涨家数≥40%） */
  stable_a?: number;
  /** 稳定B 最终（连板≥3 + 5日≥40% + 价≥10） */
  stable_b?: number;
  /** 因 5日涨幅/偏离度/收盘价缺数据而未参与判定的数量 */
  stable_missing?: number;
  /** 当日全市场上涨家数占比（%，方案A 的择时开关） */
  stable_breadth?: number | null;
  /** 方案九（2026-11-25）：来自二条件·强势封板的只数 */
  merged_dual?: number;
  /** 合并池：来自三条件·封板连板的只数 */
  merged_triple?: number;
  /** 合并池：来自四条件·加速封板的只数 */
  merged_combo?: number;
  /** 合并池：来自三条件·强势加速的只数 */
  merged_week?: number;
  /** 合并池：四口径并集去重后总数 */
  merged_union?: number;
  /** 合并池：只被 1 个口径命中的只数 */
  merged_overlap?: number;
  /** 方案十（2026-11-25）：已触发严重异常波动的只数 */
  anomaly_triggered?: number;
  anomaly_forecast?: number;
  /** 方案十：合计被剔除的只数 */
  anomaly_excluded?: number;
}

export interface WatchPickGroup {
  label: string;
  hint: string;
  count: number;
  items: WatchPick[];
}

export interface WatchBoardGroup {
  label: string;
  hint: string;
  count: number;
  items: WatchBoard[];
  /** 实际取到数据的板块数 */
  scanned?: number;
}

export interface WatchScanMeta {
  universe: number;
  scanned: number;
  boards_scanned: number;
  /** 板块成分股映射覆盖的个股数 */
  members_scanned?: number;
  /** 取到日 K 的候选股数 */
  klines_scanned?: number;
  elapsed_ms: number;
}

export interface WatchlistResult {
  screen_mode?: "intraday" | "close";
  provisional?: boolean;
  quote_time_start?: string;
  quote_time_end?: string;
  screening_note?: string;
  live_coverage?: { received: number; requested: number; candidates: number; calculated: number };
  screen_rule_version?: string;
  trade_date: string;
  generated_at: string;
  from_cache: boolean;
  from_disk?: boolean;
  scan: WatchScanMeta | null;
  /** 方案一（三条件 · 板块口径）交集结果 */
  picks: WatchPickGroup;
  /** 截至昨收入选、但按当日实时涨跌板块已跌破 10 日线的个股 */
  picks_live_broken?: WatchPickGroup;
  /** 方案三（2026-11-18 改版，三条件 · 强势加速口径）交集结果 */
  picks_week?: WatchPickGroup;
  /** 方案四（2026-11-24 新增，二条件 · 强势封板口径）交集结果 */
  picks_dual?: WatchPickGroup;
  /** 方案五（2026-11-24 新增，三条件 · 封板连板口径）交集结果 */
  picks_triple?: WatchPickGroup;
  /** 方案六（2026-11-25 新增，四条件 · 加速封板口径）交集结果 */
  picks_combo?: WatchPickGroup;
  /** 方案七（2026-11-25 新增，稳定A · 高胜率低回撤，可执行不要求封板） */
  picks_stable_a?: WatchPickGroup;
  /** 方案八（2026-11-25 新增，稳定B · 宽口径，可执行不要求封板） */
  picks_stable_b?: WatchPickGroup;
  /** 方案九（2026-11-25 新增，合并池 · 四口径并集去重） */
  picks_merged?: WatchPickGroup;
  /** 方案十（2026-11-25 新增，已剔除 · 严重异动风险） */
  picks_anomaly?: WatchPickGroup;
  /** 板块参考：站上 10 日线的行业板块 */
  board_ref: WatchBoardGroup;
  funnel?: WatchFunnel | null;
  sources: SourceStatus[];
  error: string;
}

/** 兼容旧名：页面此前引用的是 WatchlistResponse。 */
export type WatchlistResponse = WatchlistResult;

export interface WatchlistStatus {
  screen_mode?: "intraday" | "close";
  provisional?: boolean;
  trade_date: string;
  cached: boolean;
  generated_at: string;
  stale: boolean;
  scan: WatchScanMeta | null;
}

/* ------------------------------------------------------------------
   用户自选（手动挑的票）
   与上面的盘后扫描是两套东西：上面是全市场筛出来的，这里是用户自己加的。
   ------------------------------------------------------------------ */

/** 一只自选股 + 它当前的行情快照；行情取不到时 price/change_pct 为 null。 */
export interface MyWatchItem {
  code: string;
  /** 加入自选时记下的名字（行情不通时也要能显示） */
  name: string;
  /** 行情源返回的名字，可能与加入时不同（改名、ST 摘帽） */
  quote_name: string;
  price: number | null;
  change: number | null;
  change_pct: number | null;
  high: number | null;
  low: number | null;
  turnover_rate: number | null;
  /** 成交额（元） */
  amount: number | null;
  /** 总市值（元） */
  market_cap: number | null;
  /** 行情时间戳 YYYYMMDDHHMMSS */
  quote_time: string | null;
  /** 这次是否真的取到了行情 */
  quoted: boolean;
}

export interface MyWatchResponse {
  items: MyWatchItem[];
  as_of: string;
  error: string | null;
}

/** 搜索联想结果。 */
export interface StockSuggestItem {
  code: string;
  name: string;
  pinyin: string;
  /** 沪A / 深A / 京A */
  market: string;
  prefix: "sh" | "sz" | "bj";
}

/** 全市场清单里的一行（浏览式选股用，不含分时数据）。 */
export interface UniverseStock {
  code: string;
  name: string;
  price: number;
  change: number;
  change_pct: number;
  /** 成交额（元） */
  amount: number;
  /** 换手率 % */
  turnover_rate: number;
  /** 总市值（元） */
  market_cap: number;
  /** 停牌或无成交 */
  halted: boolean;
}

export type UniverseSort = "change" | "change_asc" | "amount" | "turnover" | "code";

export interface UniverseResponse {
  items: UniverseStock[];
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  as_of: string;
  error: string | null;
}
