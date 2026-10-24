---
version: alpha-themes
name: Editorial Finance Terminal
description: A multi-theme editorial A-share pre-market decision workspace — magazine masthead over terminal data.
themes:
  aurum:   { name: 鎏金黑, mode: dark,  bg: "#0A0A0B", accent: "#C9A962", page: "/" }
  starry:  { name: 星空紫, mode: dark,  bg: "#0C0A16", accent: "#A78BFA", page: "/sectors" }
  pearl:   { name: 珍珠白, mode: light, bg: "#F6F4EE", accent: "#8A6C20", page: "/watchlist" }
  lagoon:  { name: 深海蓝, mode: dark,  bg: "#070D15", accent: "#56A8DC", page: "/login" }
  sakura:  { name: 晨樱粉, mode: light, bg: "#FAF5F4", accent: "#B04A75", page: "/screen" }
colors:
  bg: "{themes.aurum.bg}"
  panel: "#131315"
  line: "rgba(var(--accent-rgb), .16)"
  ink: "#ECE7DC"
  gold: "#C9A962"
  goldBright: "#E8CF9A"
  up: "#E5484D"
  down: "#2FBF71"
  note: >-
    以上是 aurum（默认）的值；实际颜色全部走 CSS 变量，主题见 globals.css
    的 [data-theme="…"] 块。强调色变量仍叫 --gold（历史名），语义是「当前主题的强调色」。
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

## Themes（多主题系统）

全站共 5 套主题，**每个页面默认一套**，顶栏「配色」切换器可手动锁定任意主题（localStorage `pm.theme`，全站生效）或选「跟随页面」恢复每页一套：

| 主题 | 模式 | 页面默认 | 气质 |
| --- | --- | --- | --- |
| aurum 鎏金黑 | 深 | `/` 首页 | 编辑部终端原味 |
| starry 星空紫 | 深 | `/sectors` 板块 | 薰衣草夜空 |
| pearl 珍珠白 | 浅 | `/watchlist` 自选 | 暖纸面配古铜 |
| sakura 晨樱粉 | 浅 | `/screen` 盘后筛选 | 暖粉纸配玫瑰 |
| lagoon 深海蓝 | 深 | `/login` 登录 | 钢青月光海 |

实现约定：

- **颜色一律走变量，不写死值。** 主题只覆盖 `globals.css` 里 `[data-theme="…"]` 块的变量；散落规则只允许引用 `--bg/--panel/--gold/--accent-rgb/…`。透明衍生色用 `rgba(var(--accent-rgb), .x)` 的 RGB 三元组形式，主题块只改三元组即可全站跟随。
- `<html data-theme>` 是唯一开关：`layout.tsx` 的内联脚本在首帧前写入（防闪烁，路径表与 `lib/theme.ts` 的 `PAGE_THEMES` 手动同步）；`ThemeSync` 在客户端导航时按 auto/manual 重算；`ThemePicker` 负责选择与持久化。
- **红涨绿跌（A 股口径）在任何主题下都不变**；浅色主题里涨跌色会换更深的版本保证白底对比度。
- 浅色主题要点：发丝线透明度要加浓（`--line` 约 `.28~.3`）；强调色比深色主题深一档（如 pearl 用古铜 `#8A6C20` 而不是亮金）；`--panel-deep` 语义是「比面板沉半档」而非绝对深色；`color-scheme` 必须写 `light`，否则原生控件（滚动条、表单）仍是黑的。
- 图表类组件（canvas）不认 CSS 变量：MastheadChart 用 `getComputedStyle` 取值 + `MutationObserver` 监听 `data-theme` 重绘；内联 SVG 直接写 `var(--x)`（KlinePanel 网格线与三条均线走 `--c-news/--c-verdict/--c-market`）。
- 新增主题时：在 `lib/theme.ts` 的 `THEMES` 注册（供切换器显示）、globals.css 加 `[data-theme]` 块、`layout.tsx` 内联脚本的合法值数组里补 id。三处缺一不可。

## Colors

主题承载底色与强调色（见 Themes 表）；aurum 之下：单一深色底（`#0A0A0B`）承载全部内容，面板仅比底色亮一档，层级靠金发丝线划分。**涨跌遵循 A 股惯例：红涨（`--up`）绿跌（`--down`）**，所有主题一致，浅色主题用更深的红绿保证白底对比。颜色从不作为唯一语义，涨跌同时带符号与数值。分区语义色（快报青 / 研判紫 / 结构蓝绿 / 盘面橙 / 自选玫红）是导航用的第二层色相，不与红绿争抢涨跌语义。

## Typography

三套字族各司其职：衬线只出现在刊头与章节标题，用斜体金色标注关键词；无衬线承载中文正文；等宽只用于价格、涨跌幅、时间、来源等真实测量数据，并启用 `tabular-nums` 保证数字列对齐。字号以 `clamp()` 响应式缩放。

字体是这个设计里最容易翻车的一环，因为**设计稿里的字体名在本机基本都不存在**（Didot、Bodoni MT、Playfair Display、JetBrains Mono、SimSun、PingFang SC 全部缺失）。写一个装不上的字体名不会报错，只会静默回退——中文退回位图宋体，等宽退回一个又小又糊的字面，这正是「字体模糊」的根因。因此：

- 字族按**本机实际安装**的选择：中文衬线用 `Noto Serif SC`，无衬线用 `Microsoft YaHei UI`（注意是 `UI` 后缀，`Microsoft YaHei` 并不存在），等宽用 `Cascadia Mono` / `Consolas`。
- **不要**在 `html` 上写 `-webkit-font-smoothing: antialiased`：它会关掉 Windows 的 ClearType 次像素渲染，深色底上的小字会明显发虚。
- 标签字号下限 13.5px，正文基准 15.5px / 行高 1.7；发丝线透明度不低于 `.1`，否则被放大后的文字压没。

## Layout

顶部是 40px 滚动行情条加 82px 吸顶导航（毛玻璃 `blur(18px)`，暖象牙色文字）。主内容宽度上限 1440px，刊头全出血到 `-44px`（窄屏同步收窄，否则会出现横向溢出）。章节用 12 列 bento 网格组织，`gap:1px` 让单元格背景自然形成发丝线；跨列类 `.b-3` ~ `.b-12`。进入视口时元素按 `cubic-bezier(.16,1,.3,1)` 依次上浮。

### 页面职责（2026-10-24 拆分）

盘前页曾一页塞 7 大块（快报/结论/宽度/板块/涨跌榜/自选卡/数据源），手机 21 屏长；自选页也曾一页两个标签（我的自选 + 盘后筛选）。现在按决策阶段划分，每页一件事：

| 页面 | 职责 | 内容 |
| --- | --- | --- |
| `/` 盘前 | 今天开盘前什么在驱动市场 | 快报（证据）→ AI 研判 + 风险确认（结论）→ next-strip 去向卡 ×3 |
| `/sectors` 盘中 | 盘面结构 | 板块排行 + 资金流 4 榜 → 市场宽度 → 个股涨跌榜 |
| `/watchlist` 盘后·自选 | 自己的票 | 我的自选清单（增删/看行情） |
| `/screen` 盘后·筛选 | 筛出来的票 | 三条件漏斗 → 入选表 → 板块参考 |

- **介绍性文案已全站删除**（页头 lede、section-head 的 `.sub`、面板头说明行）：编辑部口吻的说明段在手机上挤占数据空间；保留的只有数据行（如「当前最强：XX +x% · 覆盖 N 个板块」「N/N 个来源可用」）。新增文案时先问「这是数据还是介绍」，介绍一律不进页面。

- **AI 完整报告默认折叠**（`AiAnalysisPanel` 的 `.ai-toggle`）：常驻只有结论卡 + 综合研判；联动验证/热点/情景推演/要闻排序等 13 节在 `.ai-full[hidden]` 里按需展开。全量铺开有 1.2 万 px 高。
- 首页锚点 `#sec-news` / `#sec-verdict`；板块页 `#sec-sectors` / `#sec-breadth` / `#sec-movers`。移动端金刚区跨页锚点（如 `/sectors#sec-movers`）依赖 sectors 页挂载后的轮询滚动（Next 客户端导航带 hash 不会自动滚，pushState 也不触发 hashchange），并需在 1.2s 后二次校正——首滚后表格骨架换真实数据会把锚点顶走。

### 响应式

桌面三个断点做「重排」；**≤820px 起是另一套移动 App 壳**（见下节），不再只是缩窄：

| 断点 | 主要动作 |
| --- | --- |
| ≤1000px | bento 降到 6 列；刊头负外边距由 `-44px` 收到 `-24px` |
| 701–880px | 表格仍是表格形态，但放开 `min-width: max-content` 让表头换行，并把 `th/td` 横向内边距收到 6px、表头字距收到 `.06em`，使 9 列自选表塞进版心 |
| ≤700px | 表格转卡片；bento 单列；`.masthead` 负边距同步收到 `-16px`；新闻流密度压缩（见下） |

- **平板带（701–880px）是表格最挤的一段**：卡片化要 ≤700px 才生效，而 9 列自选表在 `min-width: max-content` 下自然宽约 810px。只收紧内边距不够（701–753px 仍差 51px），必须同时放开 `min-width` 让表头换行。无 `data-label` 的表不受影响，仍走 `max-content` + 横向滚动。这段边界用 1px 步进扫过（700/701/820/821/880/881），确认 `clip=0`。

- **13.5px 是标签地板，窄屏也不破**：≤560px 曾把 `.auth-logo small` / `.auth-disclaimer` 压到 11px，是用来让登录页塞进窄屏的，但直接破了 m00906「字体太小」的原始诉求。现在靠**收字距 + 允许换行**省宽度，字号不再降。**新增窄屏规则时不要为了排版去降字号。**
- **`<small>` 必须显式给字号**：它默认落回浏览器的 `0.8em`（16px 正文里 = 12.8px），会静默跌破地板。globals.css 里有一条全局 `small { font-size: 13.5px }` 兜底，任何更具体的规则都能盖过它。这个坑犯过两次（`.factor-list li small`、`.breadth-facts li b small`），别再犯第三次。
- **认证类 cookie 的 `Secure` 由协议决定，不由 `NODE_ENV` 决定**：见 `DEPLOY.md`。`next start` 下 NODE_ENV 恒为 production，写成 `process.env.NODE_ENV === "production"` 会导致局域网明文 HTTP 访问时浏览器静默丢弃 cookie，表现为「密码没错但登不进去」。判断要读 `x-forwarded-proto`（隧道）或 `request.nextUrl.protocol`。

- **表格转卡片**：`.table-scroll` 包着的表在 ≤700px 变成一行一卡。前提是 `<td>` 上有 `data-label`，CSS 用 `::before { content: attr(data-label) }` 把表头搬到值前面（`table:has(td[data-label])` 命中才转，没标的表退回横向滚动）。**新增表格时必须补 `data-label`，否则该表在手机上会横向溢出。**
- **`.table-scroll` 必须有规则**：JSX 里到处用它包表，但早期 globals.css 里没有任何对应规则，表格会把 `<body>` 撑到几千像素宽。现在它是 `overflow-x: auto`，`table` 是 `min-width: max-content`；`body` 上还有 `overflow-x: clip` 兜底。
- **不要锁缩放**：`viewport` 保持 `width=device-width, initial-scale=1`，不加 `maximum-scale` / `user-scalable=no`——那会顶回「字体太小」的原始诉求。
- 触控热区 ≥44px；`.funnel-steps` 在 ≤560px 由四列转单列 `grid-template-areas`。

### 移动 App 壳（≤820px，2026-10-24，参考同花顺手机端）

手机端有自己的壳，规则集中在 globals.css 末尾「移动 App 壳」一节（写在文件末尾以覆盖前面 820/700/560 各档的耦合规则）：

1. **单层顶栏**：`.tape` 跑马灯 `display:none`（指数在首页刊头横滑条 / 板块页 index-strip 里已有），`.nav` 成为唯一 sticky 层（52px，≤560px 48px）；账号/CTA/退出全部收进底部「我的」弹层（`me-sheet`）。
2. **MobileHub**（`components/dashboard/MobileHub.tsx`，桌面 CSS 隐藏）：涨跌家数比例条（红涨绿跌三段）+ 3×2 金刚区（盘前快报/AI 研判锚点 + 自选/板块/涨跌榜/宽度路由）。数据复用 `useMarketOverview`，不发新请求。
3. **底部导航 5 页签**：盘前/自选/筛选/板块 + 「我的」（`BottomNav.tsx` 的 `MeSheet`：账号、服务状态、配色、退出登录）。筛选页从自选页拆出后加入底部导航。
4. **新闻流密度**（≤700px）：收起态一条 ≈ 88px（一屏 7-8 条），只留「序号 + 来源时间 + 标题两行」；正文与展开标签靠 `:has(.news-content.line-clamp-2)` 隐藏，点击展开。不支持 `:has` 的老 WebView 自动退回旧样式。
5. **密度压缩**：刊头 h1 一行 20px、宣传 lede 隐藏、操作条只留两颗按钮、section-head 收紧并隐藏 `.sub`。

改 `.tape` 高度 / `.nav` top / `.bnav` 列数时，记得回看末尾这一节是否仍成立。

### PWA（2026-10-24）

- `public/manifest.webmanifest`：standalone、竖屏、`/` 起步，192/512 + maskable 三枚图标（`public/icons/`，由脚本程序化生成的深底金色烛台图），带 自选/板块 两个快捷方式。
- `layout.tsx` 挂 manifest、apple-touch-icon、`appleWebApp`（iOS 添加到主屏幕全屏）与 `viewport`（`viewportFit: cover` 支持刘海屏）。
- `applyTheme()` 切主题时同步改写 `<meta name="theme-color">`（值 = 各主题 swatch 底色），安卓状态栏 / PWA 标题栏随主题变色。
- 没有做 Service Worker / 离线：本站是实时行情终端，离线缓存价值低。**注意：局域网明文 HTTP 下安卓 Chrome 可能不弹「安装」提示**——PWA 安装要求安全上下文，需 HTTPS（见 DEPLOY.md 的隧道方案）或把站点跑在 localhost。想要真 APK 可用 Capacitor 包同一 URL，成本高于 PWA 但免 HTTPS 前提。

## Components

Masthead 承载指数速览与移动端金刚区，其后是快报（原始证据）、AI 研判（结论 + 折叠的完整报告 + 风险确认）、去向卡。AI 研判使用更深的 `#0D0D0F` 作为判断锚点，内部用 confirm-badge、cross-cell、scenario-card 表达交叉验证与情景推演。板块页承接市场宽度、板块排行、资金流与个股涨跌榜。自选页是一张「盘后筛选清单」表，用 `.watch-*` 系列类承载三类信号与连续涨跌的 `streak-bar`。新闻使用带编号计数器的编辑部列表（移动端收起态只留两行标题）。

## Do's and Don'ts

- Do 让判断和来源时间在首屏可见。
- Do 在 AI 失败时保留原始新闻和明确恢复动作。
- Do 用等宽字体承载一切测量数据，保持数字列对齐。
- Do 保留噪声颗粒层（`body::after`）与入场动画的克制感。
- Do 在写字族前先确认本机装了什么字体，回退链留足同类候选。
- Do 给每个可转卡片的 `<td>` 写 `data-label`，并在 390px 实机宽度验一遍 `scrollWidth === innerWidth`。
- Do 写新样式时只用颜色变量（含 `rgba(var(--*-rgb), …)` 形式），让 5 套主题同时成立。
- Don't 引入圆角卡片、阴影、玻璃态或霓虹渐变。
- Don't 在 CSS/TSX 里硬编码主题相关的色值（投影用的纯黑除外）——切换主题时会残留旧色。
- Don't 把 AI 情绪写成确定性投资建议。
- Don't 使用颜色作为唯一的涨跌或风险信息。
- Don't 让动画阻碍阅读，尊重 `prefers-reduced-motion`。
- Don't 用低于 4.5:1 对比度的灰去做标签文字（深浅两种底都要验）。
- Don't 给 `<small>` 留空 CSS：它会落回浏览器默认的 `0.8em`，在 16px 正文里就是 12.8px，跌破字体地板。
- Don't 把新内容直接堆进盘前页：先看「页面职责」表，盘中结构归 /sectors、自选归 /watchlist；AI 报告新小节进折叠区。