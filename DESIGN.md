---
version: alpha
name: Editorial Finance Terminal
description: A dark, editorial A-share pre-market decision workspace — magazine masthead over terminal data.
colors:
  bg: "#0A0A0B"
  bgSoft: "#101012"
  panel: "#131315"
  panel2: "#18181B"
  line: "rgba(201,169,98,.16)"
  lineSoft: "rgba(236,231,220,.07)"
  ink: "#ECE7DC"
  inkDim: "#B5AFA2"
  inkFaint: "#8A8474"
  gold: "#C9A962"
  goldBright: "#E8CF9A"
  up: "#E5484D"
  down: "#2FBF71"
typography:
  serif:
    fontFamily: "Georgia, Times New Roman, Noto Serif SC, Source Han Serif SC, Songti SC, serif"
    usage: 标题、刊头、编辑精选标题
  sans:
    fontFamily: "Segoe UI, Microsoft YaHei UI, PingFang SC, Noto Sans SC, sans-serif"
    usage: 正文与中文阅读
  mono:
    fontFamily: "Cascadia Mono, Consolas, Microsoft YaHei UI, PingFang SC, monospace"
    usage: 价格、涨跌幅、时间、来源、所有测量数据
    feature: "font-variant-numeric: tabular-nums"
  notes: >-
    字族按「本机实际装了什么」选，而不是按设计稿的原始字体名：
    Didot / Bodoni MT / Playfair Display / JetBrains Mono / SimSun / 宋体 /
    PingFang SC 在本机都不存在，写进去只会静默回退成模糊的位图字形。
    中文字面统一落到 Noto Serif SC（衬线）与 Microsoft YaHei UI（无衬线、等宽兜底）。
    另：不要在 html 上设 -webkit-font-smoothing: antialiased —— 它会关掉
    Windows 的 ClearType 次像素渲染，深色底上的小字会明显发虚。
    正文基准 15.5px / 行高 1.7，标签字号下限 13.5px。
rounded:
  card: 0px
spacing:
  section: 76px
  cell: 30px 32px
components:
  primary-action:
    backgroundColor: "{colors.gold}"
    textColor: "#141207"
    fontFamily: "{typography.mono.fontFamily}"
    letterSpacing: 0.3em
  ai-decision-panel:
    backgroundColor: "#0D0D0F"
    textColor: "{colors.ink}"
  evidence-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
---

## Overview

盘前作战台是一张编辑部式的金融终端：杂志刊头负责“今天该看什么”，发丝线网格负责“数据说了什么”。视觉秩序来自排版层级（衬线大标题 vs 等宽数据）和 1px 网格分隔，而不是卡片圆角、阴影或渐变。它仍然把盘前工作拆成市场状态、AI 归纳、风险确认和原始证据四步。

## Colors

单一深色底（`#0A0A0B`）承载全部内容，面板仅比底色亮一档，层级靠 `rgba(201,169,98,.16)` 的金色发丝线划分。香槟金是唯一的强调色：品牌、编号、操作按钮与刊头关键词。**涨跌遵循 A 股惯例：红涨（`#E5484D`）绿跌（`#2FBF71`）**——与旧浅色主题相反。颜色从不作为唯一语义，涨跌同时带符号与数值。

## Typography

三套字族各司其职：衬线只出现在刊头与章节标题，用斜体金色标注关键词；无衬线承载中文正文；等宽只用于价格、涨跌幅、时间、来源等真实测量数据，并启用 `tabular-nums` 保证数字列对齐。字号以 `clamp()` 响应式缩放。

字体是这个设计里最容易翻车的一环，因为**设计稿里的字体名在本机基本都不存在**（Didot、Bodoni MT、Playfair Display、JetBrains Mono、SimSun、PingFang SC 全部缺失）。写一个装不上的字体名不会报错，只会静默回退——中文退回位图宋体，等宽退回一个又小又糊的字面，这正是「字体模糊」的根因。因此：

- 字族按**本机实际安装**的选择：中文衬线用 `Noto Serif SC`，无衬线用 `Microsoft YaHei UI`（注意是 `UI` 后缀，`Microsoft YaHei` 并不存在），等宽用 `Cascadia Mono` / `Consolas`。
- **不要**在 `html` 上写 `-webkit-font-smoothing: antialiased`：它会关掉 Windows 的 ClearType 次像素渲染，深色底上的小字会明显发虚。
- 标签字号下限 13.5px，正文基准 15.5px / 行高 1.7；发丝线透明度不低于 `.1`，否则被放大后的文字压没。

## Layout

顶部是 40px 滚动行情条加 82px 吸顶导航（毛玻璃 `blur(18px)`，暖象牙色文字）。主内容宽度上限 1440px，刊头全出血到 `-44px`（窄屏同步收窄，否则会出现横向溢出）。章节用 12 列 bento 网格组织，`gap:1px` 让单元格背景自然形成发丝线；跨列类 `.b-3` ~ `.b-12`。进入视口时元素按 `cubic-bezier(.16,1,.3,1)` 依次上浮。

### 响应式

三个断点，都只做「重排」不做「隐藏信息」：

| 断点 | 主要动作 |
| --- | --- |
| ≤1000px | bento 降到 6 列；刊头负外边距由 `-44px` 收到 `-24px` |
| ≤700px | 表格转卡片；bento 单列；`.masthead` 负边距同步收到 `-16px` |
| ≤560px | tape 34px 且 `.nav { top: 34px }` 成对调整；导航变横向可滑；版心 16px |

- **表格转卡片**：`.table-scroll` 包着的表在 ≤700px 变成一行一卡。前提是 `<td>` 上有 `data-label`，CSS 用 `::before { content: attr(data-label) }` 把表头搬到值前面（`table:has(td[data-label])` 命中才转，没标的表退回横向滚动）。**新增表格时必须补 `data-label`，否则该表在手机上会横向溢出。**
- **`.table-scroll` 必须有规则**：JSX 里到处用它包表，但早期 globals.css 里没有任何对应规则，表格会把 `<body>` 撑到几千像素宽。现在它是 `overflow-x: auto`，`table` 是 `min-width: max-content`；`body` 上还有 `overflow-x: clip` 兜底。
- **不要锁缩放**：`viewport` 保持 Next.js 默认的 `width=device-width, initial-scale=1`，不加 `maximum-scale` / `user-scalable=no`——那会顶回「字体太小」的原始诉求。
- 触控热区 ≥44px；`.funnel-steps` 在 ≤560px 由四列转单列 `grid-template-areas`。

## Components

Masthead 承载指数速览，其后依次是快报（原始证据）、AI 研判、市场宽度与情绪 + 板块监测、涨跌榜 + 自选入口，最后一格放风险确认与数据源。AI 研判使用更深的 `#0D0D0F` 作为判断锚点，内部用 confirm-badge、cross-cell、scenario-card 表达交叉验证与情景推演。自选页是一张「盘后筛选清单」表，用 `.watch-*` 系列类承载三类信号与连续涨跌的 `streak-bar`。新闻使用带编号计数器的编辑部列表。

## Do's and Don'ts

- Do 让判断和来源时间在首屏可见。
- Do 在 AI 失败时保留原始新闻和明确恢复动作。
- Do 用等宽字体承载一切测量数据，保持数字列对齐。
- Do 保留噪声颗粒层（`body::after`）与入场动画的克制感。
- Do 在写字族前先确认本机装了什么字体，回退链留足同类候选。
- Do 给每个可转卡片的 `<td>` 写 `data-label`，并在 390px 实机宽度验一遍 `scrollWidth === innerWidth`。
- Don't 引入圆角卡片、阴影、玻璃态或霓虹渐变。
- Don't 把 AI 情绪写成确定性投资建议。
- Don't 使用颜色作为唯一的涨跌或风险信息。
- Don't 让动画阻碍阅读，尊重 `prefers-reduced-motion`。
- Don't 用低于 4.5:1 对比度的灰去做标签文字（深色底上尤其容易糊）。
- Don't 给 `<small>` 留空 CSS：它会落回浏览器默认的 `0.8em`，在 16px 正文里就是 12.8px，跌破字体地板。
