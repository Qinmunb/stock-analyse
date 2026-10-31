import type { ClusteredNewsItem } from "./news-cluster";

/**
 * 模块级新闻快照存储（发布/订阅），刻意不做成 React Context：
 *
 * useNewsData 在 app/page.tsx 与 app/brief/page.tsx 两处被调用，而这两个
 * page.tsx 属于本次不可改动的文件，没法插入 Provider、也没法把 mergedCount /
 * 聚类后的条目当 props 传给 NewsFeed 与 AiAnalysisPanel。因此用「hook 发布、
 * 组件经 useSyncExternalStore 订阅」的方式打通：
 *   - NewsFeed 读 mergedCount 显示「已合并 N 条重复」；
 *   - AiAnalysisPanel 读 items 给结论行做证据匹配；
 *   - 高亮请求同样走这里：chip 点击后发布，NewsFeed 负责切页签、
 *     NewsCard 负责滚动定位与背景淡入淡出（卡片可能因切页签而重挂载，
 *     所以挂载时要能读到最近一次请求，用 at 时间戳判断新鲜度）。
 */

export interface NewsSnapshot {
  /** 聚类后的全部新闻（按 NewsFeed「全部证据」的顺序摊平） */
  items: ClusteredNewsItem[];
  /** 本次快照里被吸收掉的重复条数 */
  mergedCount: number;
}

const EMPTY_SNAPSHOT: NewsSnapshot = { items: [], mergedCount: 0 };

let snapshot: NewsSnapshot = EMPTY_SNAPSHOT;
const snapshotListeners = new Set<() => void>();

export function publishNewsSnapshot(next: NewsSnapshot): void {
  snapshot = next;
  snapshotListeners.forEach((listener) => listener());
}

export function getNewsSnapshot(): NewsSnapshot {
  return snapshot;
}

export function subscribeNewsSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export interface HighlightRequest {
  /** 目标条目的 newsItemId（不含 "news-" 前缀） */
  id: string;
  /** 单调递增序号：同一条目连续点击也能触发新的通知 */
  seq: number;
  /** 发起时刻（ms）：重挂载的卡片用它判断请求是否还新鲜 */
  at: number;
}

/** 请求超过这个年龄后不再补触发，避免用户后续切页签时旧请求又把卡片点亮 */
export const HIGHLIGHT_FRESH_MS = 3000;

let highlight: HighlightRequest | null = null;
let highlightSeq = 0;
const highlightListeners = new Set<() => void>();

export function requestNewsHighlight(id: string): void {
  highlight = { id, seq: ++highlightSeq, at: Date.now() };
  highlightListeners.forEach((listener) => listener());
}

export function getNewsHighlight(): HighlightRequest | null {
  return highlight;
}

export function subscribeNewsHighlight(listener: () => void): () => void {
  highlightListeners.add(listener);
  return () => {
    highlightListeners.delete(listener);
  };
}
