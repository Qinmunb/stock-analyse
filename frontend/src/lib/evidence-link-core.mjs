/**
 * AI 结论挂证据链接的纯计算核心（无框架依赖，.mjs 约定同 alert-core.mjs）。
 *
 * 原则：纯客户端匹配，不改后端、不改 prompt。结论行（NewsSectorLink）与
 * 新闻条目能对上就挂链接，对不上就返回空数组——宁可没有，绝不硬凑，
 * 否则违背「AI 结论必须能与新闻来源对应」的产品第一原则。
 *
 * 匹配按可信度从高到低取，kind 只有两种：
 *   evidence —— ① 结论行的 news 字段与某条快报标题归一化后同一条（AI 引用的就是它，
 *               实测 5/5 行都能逐字对上）；② 结论行的板块（sectors）命中条目板块标签或标题；
 *   related  —— 只有 evidence 自由文本与标题存在词面重叠（bigram 覆盖率）时兜底，最多 2 条。
 * 匹配不上就返回空数组——宁可没有，绝不硬凑。
 */

import { normalizeTitle, bigrams } from "./news-cluster-core.mjs";

const MAX_LINKS = 3;
const MAX_RELATED = 2;
/** related 判定：标题的字符 bigram 至少一半出现在 evidence 文本里 */
const RELATED_COVERAGE = 0.5;
/** related 判定：至少共享 3 个 bigram，排除短标题的偶然撞词 */
const RELATED_MIN_SHARED = 3;
/** news 直连判定：包含关系下较短一方的归一化长度下限，防短标题误配 */
const DIRECT_MIN_LEN = 8;

/**
 * 条目的稳定 id：title+time+source 的 djb2 哈希。
 * NewsItem 本身没有 id 字段（types/index.ts 不可改），而 AiAnalysisPanel 的
 * chip 和 NewsFeed 的 DOM 锚点必须对同一个条目算出同一个 id，所以用内容哈希。
 */
export function newsItemId(item) {
  const key = `${item?.title ?? ""}|${item?.time ?? ""}|${item?.source ?? ""}`;
  let h = 5381;
  for (let i = 0; i < key.length; i++) {
    h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  }
  return `x${h.toString(36)}`;
}

/** 条目展示用来源：合并过的条目取 sources 首个（chip 空间有限，全量留给卡片） */
function sourceOf(item) {
  if (Array.isArray(item.sources) && item.sources.length) return String(item.sources[0]);
  return String(item.source ?? "");
}

/** 结论行里可用于匹配的板块词：归一化后长度 >= 2 才有区分度 */
function collectSectors(row) {
  const sectors = Array.isArray(row?.sectors) ? row.sectors : [];
  return sectors
    .map((s) => normalizeTitle(s))
    .filter((s) => s && s.length >= 2);
}

function toLink(item, kind) {
  return {
    id: newsItemId(item),
    source: sourceOf(item),
    time: String(item.time ?? ""),
    kind,
  };
}

/**
 * 给一条结论行找最多 3 个可点回原文的新闻链接。
 *
 * @param row 结论行（NewsSectorLink：news / sectors / expectation / evidence …）
 * @param newsItems 聚类后的新闻条目列表
 * @returns {{ id, source, time, kind }[]} news 直连与板块命中为 evidence（时间最新在前），
 *          related 兜底（覆盖率 top2），总数封顶 3
 */
export function matchEvidence(row, newsItems) {
  const items = Array.isArray(newsItems) ? newsItems.filter(Boolean) : [];
  if (!row || !items.length) return [];

  const seen = new Set();
  const links = [];
  const push = (item, kind) => {
    const id = newsItemId(item);
    if (seen.has(id) || links.length >= MAX_LINKS) return;
    seen.add(id);
    links.push(toLink(item, kind));
  };

  // ① news 直连：结论行自带的 news 就是 AI 引用时的原始标题，
  //    归一化后等值（或长串包含）即同一条。这是唯一不靠猜的证据链，排最前。
  const rowNews = normalizeTitle(row.news ?? "");
  if (rowNews) {
    const direct = items.filter((item) => {
      const t = normalizeTitle(item.title);
      if (!t) return false;
      if (t === rowNews) return true;
      const shorter = Math.min(t.length, rowNews.length);
      return shorter >= DIRECT_MIN_LEN && (t.includes(rowNews) || rowNews.includes(t));
    });
    direct.sort((a, b) => String(b.time ?? "").localeCompare(String(a.time ?? "")));
    for (const item of direct) push(item, "evidence");
    if (links.length >= MAX_LINKS) return links;
  }

  // ② 板块命中 / ③ evidence 词面重叠兜底
  const sectors = collectSectors(row);
  const evidenceNorm = normalizeTitle(row.evidence ?? "");
  const evidenceGrams = evidenceNorm ? bigrams(evidenceNorm) : new Set();

  const evidenceHits = [];
  const relatedHits = [];

  for (const item of items) {
    const id = newsItemId(item);
    if (seen.has(id)) continue;
    const normTitle = normalizeTitle(item.title);
    if (!normTitle) continue;

    // 板块命中：条目自带板块标签，或板块词直接出现在标题里
    const sectorHit =
      sectors.length > 0 &&
      sectors.some(
        (sec) =>
          (Array.isArray(item.sectors) &&
            item.sectors.some((tag) => tag && (String(tag).includes(sec) || sec.includes(normalizeTitle(tag))))) ||
          normTitle.includes(sec)
      );
    if (sectorHit) {
      evidenceHits.push({ item, time: String(item.time ?? "") });
      continue;
    }

    // 词面重叠：evidence 文本对标题 bigram 的覆盖率
    if (evidenceGrams.size) {
      const titleGrams = bigrams(normTitle);
      let shared = 0;
      for (const g of titleGrams) if (evidenceGrams.has(g)) shared++;
      const coverage = titleGrams.size ? shared / titleGrams.size : 0;
      if (shared >= RELATED_MIN_SHARED && coverage >= RELATED_COVERAGE) {
        relatedHits.push({ item, coverage });
      }
    }
  }

  // evidence 取时间最新的在前；related 按覆盖率取 top2，总数封顶 3
  evidenceHits.sort((a, b) => b.time.localeCompare(a.time));
  relatedHits.sort((a, b) => b.coverage - a.coverage);

  for (const h of evidenceHits) push(h.item, "evidence");
  for (const h of relatedHits.slice(0, MAX_RELATED)) push(h.item, "related");
  return links;
}
