import assert from "node:assert/strict";
import { test } from "node:test";
import { matchEvidence, newsItemId } from "./evidence-link-core.mjs";

// 测试写法与运行方式跟随 alert-evaluate.test.mjs：node --test 直接跑 .mjs 纯函数核心。

const NEWS = [
  {
    title: "半导体板块多股涨停，国产替代逻辑强化",
    content: "",
    time: "2026-10-28 07:52:00",
    source: "财联社",
  },
  {
    title: "央行宣布降准50个基点，释放约1万亿元长期流动性",
    content: "",
    time: "2026-10-28 06:40:00",
    source: "路透",
  },
  {
    title: "某地放开核心区住房限购",
    content: "",
    time: "2026-10-28 06:00:00",
    source: "东财7x24",
  },
];

test("板块命中标题关键词时返回 evidence", () => {
  const links = matchEvidence(
    { news: "国产替代加速", sectors: ["半导体"], expectation: "板块走强", evidence: "" },
    NEWS
  );
  assert.equal(links.length, 1);
  assert.equal(links[0].kind, "evidence");
  assert.equal(links[0].source, "财联社");
  assert.equal(links[0].time, "2026-10-28 07:52:00");
  assert.equal(links[0].id, newsItemId(NEWS[0]));
});

test("结论行 news 与快报标题逐字相同时直连为 evidence", () => {
  // 真实数据里 AI 的 news 字段就是快报原标题（可能差标点/截断），
  // 这是唯一不靠猜的证据链，必须命中且排在板块命中之前。
  const links = matchEvidence(
    {
      news: "央行宣布降准50个基点，释放约1万亿元长期流动性",
      sectors: ["半导体"],
      evidence: "半导体板块多股涨停",
    },
    NEWS
  );
  assert.equal(links[0].id, newsItemId(NEWS[1]));
  assert.equal(links[0].kind, "evidence");
});

test("news 直连优先于板块命中，且总数封顶 3", () => {
  const links = matchEvidence(
    { news: "半导体板块多股涨停，国产替代逻辑强化", sectors: ["半导体"], evidence: "" },
    NEWS
  );
  assert.equal(links[0].id, newsItemId(NEWS[0]));
  assert.ok(links.length <= 3);
});

test("仅 evidence 文本与标题词面重叠时返回 related", () => {
  const links = matchEvidence(
    {
      news: "流动性宽松",
      sectors: [],
      evidence: "据路透报道，央行宣布降准50个基点，释放约1万亿元长期流动性，支持实体经济",
    },
    NEWS
  );
  assert.equal(links.length, 1);
  assert.equal(links[0].kind, "related");
  assert.equal(links[0].source, "路透");
  assert.equal(links[0].id, newsItemId(NEWS[1]));
});

test("无任何命中返回空数组，不硬凑", () => {
  const links = matchEvidence(
    { news: "白酒提价", sectors: ["白酒"], evidence: "白酒龙头企业宣布提价" },
    NEWS
  );
  assert.deepEqual(links, []);
});

test("结果最多 3 条且 evidence 优先于 related", () => {
  const many = [
    { title: "半导体设备国产化率提升", content: "", time: "2026-10-28 05:00:00", source: "A" },
    { title: "半导体材料板块异动拉升", content: "", time: "2026-10-28 06:00:00", source: "B" },
    { title: "半导体封装测试订单回暖", content: "", time: "2026-10-28 07:00:00", source: "C" },
    { title: "半导体存储芯片价格反弹", content: "", time: "2026-10-28 08:00:00", source: "D" },
  ];
  const links = matchEvidence({ sectors: ["半导体"], evidence: "" }, many);
  assert.equal(links.length, 3);
  assert.ok(links.every((l) => l.kind === "evidence"));
  // evidence 内部按时间最新在前
  assert.equal(links[0].time, "2026-10-28 08:00:00");
});
