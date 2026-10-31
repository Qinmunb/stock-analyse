import type { NewsItem, NewsSectorLink } from "@/types";
import type { ClusteredNewsItem } from "./news-cluster";
import {
  matchEvidence as coreMatchEvidence,
  newsItemId as coreNewsItemId,
} from "./evidence-link-core.mjs";

// 纯计算在 evidence-link-core.mjs，这里只补 TypeScript 类型
//（约定同 alert-evaluate.ts：让 Node 内置测试和 Next 构建共用同一份实现）。

export type EvidenceKind = "evidence" | "related";

export interface EvidenceLink {
  /** 对应 NewsCard 的 DOM 锚点：id={`news-${id}`} */
  id: string;
  /** 展示用来源名（合并条目取首个来源） */
  source: string;
  /** 条目原始时间串 */
  time: string;
  /** evidence = 板块/标题关键词命中；related = 仅 evidence 文本词面重叠 */
  kind: EvidenceKind;
}

/**
 * 给一条 AI 结论行匹配最多 3 个可点回原文的新闻链接。
 * 无命中返回空数组——宁可不挂，也不给读者伪造证据链。
 */
export function matchEvidence(
  row: NewsSectorLink | null | undefined,
  newsItems: (ClusteredNewsItem | NewsItem)[] | null | undefined
): EvidenceLink[] {
  return coreMatchEvidence(row ?? null, newsItems ?? []) as EvidenceLink[];
}

/** 条目的稳定内容哈希 id（chip 与 NewsCard 锚点共用） */
export function newsItemId(item: ClusteredNewsItem | NewsItem): string {
  return coreNewsItemId(item) as string;
}

/**
 * chip 上的时间文案："2026-10-28 07:52:31" → "07:52"；
 * 只有日期（经济日历口径）→ "10-28"；取不到 → 空串（chip 只显来源）。
 */
export function linkTimeLabel(time: string | null | undefined): string {
  const s = String(time ?? "");
  const full = s.match(/^\d{4}-(\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (full) return full[2] === "00:00" ? full[1] : full[2];
  const dayOnly = s.match(/^\d{4}-(\d{2}-\d{2})/);
  return dayOnly ? dayOnly[1] : "";
}
