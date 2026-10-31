/**
 * 新闻去重聚类纯计算核心（无框架依赖）。
 *
 * 用 .mjs 是为了让 Node 内置测试器直接运行（与 alert-core.mjs 同一约定），
 * TypeScript 侧通过 news-cluster.ts 的 wrapper 获得类型。不要在此处发网络请求。
 *
 * 算法：标题归一化（去标点/空白/常见源前缀/数字时间戳）后，
 * 用字符 bigram 的 Jaccard 相似度做贪心聚类——按时间正序遍历，
 * 与已有簇代表（锚点条目的归一化标题）相似度 >= 0.62 即归入该簇。
 */

/** 归入已有簇的相似度门槛（bigram Jaccard） */
export const SIMILARITY_THRESHOLD = 0.62;

/** 常见源自称前缀：多源转发同一条快讯时标题头部往往带媒体名 */
const SOURCE_PREFIXES = [
  "财联社", "东方财富", "东财", "科创板日报", "券商中国", "证券时报", "上证报",
  "央视新闻", "央视", "新华社", "新华", "人民日报", "中新网", "21世纪经济报道",
  "经济观察报", "每日经济新闻", "第一财经", "界面新闻", "界面", "路透", "彭博",
  "Reuters", "Bloomberg",
];

/** 常见的导语词，跟在源前缀后面或独立出现在标题头部。
    刻意不收「电/讯」这类单字：会把「电池龙头…」误伤成「池龙头…」 */
const LEAD_WORDS = ["快讯", "独家", "突发", "重磅", "速报", "最新", "报道"];

/**
 * 标题归一化：把「不同源转发同一事件」的表述差异尽量抹平。
 * 只去掉不影响语义的装饰（括号标签/源前缀/时间戳/标点），
 * 保留正文数字（如「降准50个基点」里的 50 是区分事件的关键）。
 */
export function normalizeTitle(title) {
  let s = String(title ?? "");
  // 去掉括号标签：【财联社】/[独家]/（快讯）等
  s = s.replace(/[【\[(（][^】\])）]*[】\])）]/g, "");
  // 去掉数字时间戳：先日期再时刻，避免「2026-10-15 23:06」被拆坏
  s = s.replace(/\d{4}\s*[-/年.]\s*\d{1,2}\s*([-/月.]\s*\d{1,2}\s*日?)?/g, "");
  s = s.replace(/\d{1,2}\s*[:：]\s*\d{2}(\s*[:：]\s*\d{2})?/g, "");
  // 去掉头部的源前缀与导语词（最多两轮，处理「财联社讯：快讯丨…」这类叠加）
  for (let round = 0; round < 2; round++) {
    for (const prefix of SOURCE_PREFIXES) {
      const re = new RegExp(`^\\s*${prefix}\\s*[:：|丨-]?\\s*`);
      s = s.replace(re, "");
    }
    for (const word of LEAD_WORDS) {
      const re = new RegExp(`^\\s*${word}\\s*[:：|丨-]?\\s*`);
      s = s.replace(re, "");
    }
  }
  // 去掉所有标点、符号与空白，只留字符本体
  s = s.replace(/[\p{P}\p{S}\s]/gu, "");
  return s.toLowerCase();
}

/** 字符串的字符 bigram 集合；长度不足 2 时退化为整串 */
export function bigrams(s) {
  const set = new Set();
  const str = String(s ?? "");
  if (!str) return set;
  if (str.length < 2) {
    set.add(str);
    return set;
  }
  for (let i = 0; i < str.length - 1; i++) set.add(str.slice(i, i + 2));
  return set;
}

/** 两个 bigram 集合的 Jaccard 相似度；任一为空视为不相似 */
export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  return inter / (a.size + b.size - inter);
}

/** 两个原始标题的相似度（归一化 + bigram Jaccard） */
export function titleSimilarity(a, b) {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  return jaccard(bigrams(na), bigrams(nb));
}

/** impact 强度排序：bullish > neutral > bearish（兼容中文口径），未知值最弱 */
const IMPACT_RANK = {
  bullish: 3, positive: 3, "利多": 3, "利好": 3,
  neutral: 2, "中性": 2,
  bearish: 1, negative: 1, "利空": 1,
};

function impactRank(value) {
  if (value === null || value === undefined) return 0;
  const key = String(value).trim().toLowerCase();
  return IMPACT_RANK[key] ?? 0;
}

/** 条目自带的来源列表：合并过的条目有 sources，未合并的只有 source */
function sourcesOf(item) {
  if (Array.isArray(item.sources) && item.sources.length) return item.sources;
  return item.source ? [item.source] : [];
}

/** 把一个簇合并成一条：最长标题、最早时间、sources 去重、impact 取最强、其余字段取首条 */
function mergeMembers(members) {
  const first = members[0];
  if (members.length === 1) {
    return { ...first, sources: sourcesOf(first) };
  }
  let title = String(first.title ?? "");
  let time = String(first.time ?? "");
  let impact = first.impact;
  let impactBest = impactRank(impact);
  const sources = [];
  for (const m of members) {
    const t = String(m.title ?? "");
    if (t.length > title.length) title = m.title;
    const stamp = String(m.time ?? "");
    if (stamp && (!time || stamp < time)) time = stamp;
    for (const s of sourcesOf(m)) if (s && !sources.includes(s)) sources.push(s);
    const r = impactRank(m.impact);
    if (r > impactBest) {
      impactBest = r;
      impact = m.impact;
    }
  }
  const out = { ...first, title, time, sources };
  if (impact !== undefined) out.impact = impact;
  return out;
}

/**
 * 贪心聚类主入口。
 * 按时间正序（旧条目做锚点，符合快讯「首发 + 跟进」的阅读顺序），
 * 每条与已有簇代表的归一化标题算 bigram Jaccard，>= 阈值归入，否则自成一簇。
 *
 * @returns {{ items: object[], merged_count: number }} merged_count = 被吸收掉的重复条数
 */
export function clusterNews(items) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (!list.length) return { items: [], merged_count: 0 };

  // 时间串是 "YYYY-MM-DD HH:MM:SS" 口径，字典序即时间序；localeCompare 保证稳定排序
  const ordered = [...list].sort((a, b) =>
    String(a.time ?? "").localeCompare(String(b.time ?? ""))
  );

  const clusters = []; // { grams: Set<string>, members: object[] }，grams 固定为锚点的归一化标题
  for (const item of ordered) {
    const norm = normalizeTitle(item.title);
    let target = null;
    if (norm) {
      const grams = bigrams(norm);
      for (const cluster of clusters) {
        if (cluster.grams.size && jaccard(grams, cluster.grams) >= SIMILARITY_THRESHOLD) {
          target = cluster;
          break;
        }
      }
      if (target) {
        target.members.push(item);
      } else {
        clusters.push({ grams, members: [item] });
      }
    } else {
      // 标题为空/全标点：不参与相似比较，独立成簇，避免空标题互相误合并
      clusters.push({ grams: new Set(), members: [item] });
    }
  }

  const merged = clusters.map((cluster) => mergeMembers(cluster.members));
  return { items: merged, merged_count: list.length - merged.length };
}
