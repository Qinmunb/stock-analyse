import type { NewsFetchResult, NewsItem } from "@/types";
import {
  clusterNews as coreClusterNews,
  normalizeTitle as coreNormalizeTitle,
  titleSimilarity as coreTitleSimilarity,
  SIMILARITY_THRESHOLD as CORE_THRESHOLD,
} from "./news-cluster-core.mjs";

// 纯计算在 news-cluster-core.mjs，这里只补 TypeScript 类型并做「拉取结果」级别的
// 分桶重组，让 Node 内置测试和 Next 构建共用同一份实现（约定同 alert-evaluate.ts）。

/** 聚类后的新闻条目：在 NewsItem 之上叠加合并信息 */
export interface ClusteredNewsItem extends NewsItem {
  /** 合并后的来源去重列表（未发生合并的条目也带，长度为 1） */
  sources?: string[];
  /** 影响方向；上游未必提供该字段，发生合并时按 bullish > neutral > bearish 取最强 */
  impact?: string;
}

export interface ClusterResult {
  items: ClusteredNewsItem[];
  /** 被吸收掉的重复条数（= 输入条数 - 输出簇数） */
  merged_count: number;
}

/** NewsFetchResult 里装新闻的五个桶（与 NewsFeed 的页签一一对应） */
export const NEWS_BUCKETS = [
  "flash_news",
  "main_news",
  "cls_telegraph",
  "economic_calendar",
  "cctv_news",
] as const;

export type NewsBucket = (typeof NEWS_BUCKETS)[number];

export const SIMILARITY_THRESHOLD: number = CORE_THRESHOLD;

export function normalizeTitle(title: string): string {
  return coreNormalizeTitle(title) as string;
}

export function titleSimilarity(a: string, b: string): number {
  return coreTitleSimilarity(a, b) as number;
}

export function clusterNews(items: ClusteredNewsItem[]): ClusterResult {
  return coreClusterNews(items) as ClusterResult;
}

/** 把拉取结果按 NewsFeed「全部证据」页签的顺序摊平成一条列表 */
export function allNewsItems(news: NewsFetchResult | null): ClusteredNewsItem[] {
  if (!news) return [];
  return NEWS_BUCKETS.flatMap((bucket) => (news[bucket] ?? []) as ClusteredNewsItem[]);
}

/**
 * 对整个拉取结果做跨源聚类。
 *
 * 同一事件常出现在不同桶（东财 7x24 与财联社各发一条），所以先把五个桶
 * 摊平并打上 _bucket 标记一起聚类；合并结果的「其余字段取首条」会把标记
 * 带回来，代表条目落回时间最早那条所在的桶，重复条目从各自桶里消失。
 * total_items 同步改为去重后的口径，保证界面上的计数与实际上屏一致。
 */
export function clusterFetchResult(news: NewsFetchResult): {
  news: NewsFetchResult;
  merged_count: number;
} {
  type TaggedItem = ClusteredNewsItem & { _bucket?: NewsBucket };
  const tagged: TaggedItem[] = NEWS_BUCKETS.flatMap((bucket) =>
    ((news[bucket] ?? []) as ClusteredNewsItem[]).map((item) => ({ ...item, _bucket: bucket }))
  );
  const { items, merged_count } = coreClusterNews(tagged) as unknown as {
    items: TaggedItem[];
    merged_count: number;
  };

  const out: NewsFetchResult = { ...news };
  let total = 0;
  for (const bucket of NEWS_BUCKETS) {
    const rows = items
      .filter((it) => it._bucket === bucket)
      .map(({ _bucket, ...rest }) => rest as NewsItem);
    (out as unknown as Record<string, NewsItem[]>)[bucket] = rows;
    total += rows.length;
  }
  out.total_items = total;
  return { news: out, merged_count };
}
