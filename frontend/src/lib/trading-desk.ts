import type { MarketOverview, NewsAnalysis, NewsFetchResult } from "@/types";
import type { AlertSignal } from "@/lib/alert-evaluate";
import {
  buildDailyReview as coreBuildDailyReview,
  buildMorningBrief as coreBuildMorningBrief,
} from "./trading-desk-core.mjs";

// 纯计算在 trading-desk-core.mjs；这里是带类型的薄封装。
// 这样 Node 内置测试与 Next Turbopack 构建都能直接使用同一份实现。

export interface BriefMetric {
  label: string;
  value: string;
  detail?: string;
  tone?: "positive" | "negative" | "neutral" | "warn";
}

export interface BriefSection {
  key: string;
  title: string;
  items: string[];
  empty: string;
  tone?: "positive" | "negative" | "neutral" | "warn";
}

export interface MorningBrief {
  as_of: string;
  trade_day: boolean | null;
  headline: string;
  stance: string;
  metrics: BriefMetric[];
  sections: BriefSection[];
  disclaimer: string;
}

export interface ReviewRow {
  code: string;
  name: string;
  change_pct: number | null;
  triggered: AlertSignal[];
  note: string;
}

export interface DailyReview {
  as_of: string;
  summary: string;
  stats: BriefMetric[];
  rows: ReviewRow[];
  tomorrow: string[];
}

export function buildMorningBrief(input: {
  overview: MarketOverview | null;
  analysis: NewsAnalysis | null;
  news: NewsFetchResult | null;
  watchCount: number;
}): MorningBrief {
  return coreBuildMorningBrief(input) as MorningBrief;
}

export function buildDailyReview(input: {
  rows: Array<{
    code: string;
    name: string;
    change_pct: number | null;
    triggers: AlertSignal[];
    kline_available?: boolean;
  }>;
  overview: MarketOverview | null;
}): DailyReview {
  return coreBuildDailyReview(input) as DailyReview;
}
