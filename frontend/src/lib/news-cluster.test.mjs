import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clusterNews,
  normalizeTitle,
  titleSimilarity,
  SIMILARITY_THRESHOLD,
} from "./news-cluster-core.mjs";

// 测试写法与运行方式跟随 alert-evaluate.test.mjs：node --test 直接跑 .mjs 纯函数核心。

function item(overrides = {}) {
  return {
    title: "默认标题",
    content: "",
    time: "2026-10-28 07:00:00",
    source: "财联社",
    ...overrides,
  };
}

test("normalizeTitle 去掉括号源前缀、时间戳与标点", () => {
  assert.equal(
    normalizeTitle("【财联社】23:06 央行宣布降准50个基点，释放约1万亿元流动性！"),
    "央行宣布降准50个基点释放约1万亿元流动性"
  );
  assert.equal(normalizeTitle("Reuters: Fed cuts rates by 25bp."), "fedcutsratesby25bp");
});

test("同一事件不同源的两条合并为一条", () => {
  const res = clusterNews([
    item({
      title: "【财联社】央行宣布降准50个基点，释放约1万亿元长期流动性",
      time: "2026-10-28 07:10:00",
      source: "财联社",
    }),
    item({
      title: "央行宣布降准50个基点 释放约1万亿元长期流动性",
      time: "2026-10-28 07:12:00",
      source: "东财7x24",
    }),
  ]);
  assert.equal(res.items.length, 1);
  assert.equal(res.merged_count, 1);
  // 保留最早时间
  assert.equal(res.items[0].time, "2026-10-28 07:10:00");
});

test("sources 数组合并去重，标题取最长，impact 取最强", () => {
  const res = clusterNews([
    item({
      title: "央行宣布降准50个基点，释放约1万亿元长期流动性",
      time: "2026-10-28 07:00:00",
      source: "财联社",
      impact: "bearish",
    }),
    item({
      title: "央行宣布降准50个基点，释放约1万亿元长期流动性，支持实体经济",
      time: "2026-10-28 07:05:00",
      source: "东财7x24",
      impact: "neutral",
    }),
    item({
      title: "央行宣布降准50个基点，释放约1万亿元长期流动性",
      time: "2026-10-28 07:06:00",
      source: "财联社",
      impact: "bullish",
    }),
  ]);
  assert.equal(res.items.length, 1);
  assert.equal(res.merged_count, 2);
  assert.deepEqual(res.items[0].sources, ["财联社", "东财7x24"]);
  assert.equal(
    res.items[0].title,
    "央行宣布降准50个基点，释放约1万亿元长期流动性，支持实体经济"
  );
  // bullish > neutral > bearish
  assert.equal(res.items[0].impact, "bullish");
});

test("不相似的两条不合并", () => {
  const res = clusterNews([
    item({ title: "央行宣布降准50个基点", source: "财联社", time: "2026-10-28 07:00:00" }),
    item({ title: "证监会拟收紧半导体行业监管", source: "东财7x24", time: "2026-10-28 07:05:00" }),
  ]);
  assert.equal(res.items.length, 2);
  assert.equal(res.merged_count, 0);
  assert.ok(
    titleSimilarity("央行宣布降准50个基点", "证监会拟收紧半导体行业监管") < SIMILARITY_THRESHOLD
  );
});

test("空数组返回空结果", () => {
  assert.deepEqual(clusterNews([]), { items: [], merged_count: 0 });
});
