// ============================================================
// 行情基础类型
// ============================================================

// 指数行情（腾讯接口，简化版，兼容早期组件）
export interface IndexQuote {
  code: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
}

// 指数行情（后端 /api/market/overview，字段更全）
export interface IndexQuoteFull {
  code: string;
  name: string;
  price: number;
  prev_close: number;
  open: number;
  change: number;
  change_pct: number;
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
  analysis_mode?: "doubao" | "local-evidence";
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
  change_pct: number;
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
  price: number;
  change_pct: number;
  turnover_rate: number | null;
  market_cap: number | null;
  main_inflow: number | null;
}

export interface MarketOverview {
  as_of: string;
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
  price: number;
  changePct: number;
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
 * 入选个股：同时满足三个条件。
 *   ① 近 5 个交易日出现过涨停        -> days_since_limit_up / limit_up_date
 *   ② 近 3 个交易日累计回调 ≤ 10%    -> change_3d
 *   ③ 所属行业板块不跌破 10 日线      -> board_* 字段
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
  change_5d?: number | null;
  // ---- 条件 ③ ----
  board_code?: string | null;
  board_name?: string | null;
  board_change_pct?: number | null;
  board_streak?: number | null;
  /** 板块指数收盘价高出自身 10 日线的百分比 */
  board_gap_pct?: number | null;
  /** 连续守住 10 日线的交易日数 */
  board_hold_days?: number | null;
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
  /** 再叠加条件 ③：板块不破 10 日线 = 最终 picks */
  board_hold: number;
  /** 满足 ①② 但板块不达标（或取不到板块数据）而落选的数量 */
  no_board: number;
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
  trade_date: string;
  generated_at: string;
  from_cache: boolean;
  from_disk?: boolean;
  scan: WatchScanMeta | null;
  /** 三条件交集结果 */
  picks: WatchPickGroup;
  /** 板块参考：站上 10 日线的行业板块 */
  board_ref: WatchBoardGroup;
  funnel?: WatchFunnel | null;
  sources: SourceStatus[];
  error: string;
}

/** 兼容旧名：页面此前引用的是 WatchlistResponse。 */
export type WatchlistResponse = WatchlistResult;

export interface WatchlistStatus {
  trade_date: string;
  cached: boolean;
  generated_at: string;
  stale: boolean;
  scan: WatchScanMeta | null;
}
