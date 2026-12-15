---
version: alpha-themes
name: Editorial Finance Terminal
description: A multi-theme editorial A-share pre-market decision workspace — magazine masthead over terminal data.
themes:
  ths:     { name: 同花顺, mode: light, bg: "#F5F5F5", accent: "#F12F37", page: "全站默认" }
  mist:    { name: 墨雾, mode: light, bg: "#F4F6F9", accent: "#5B5BD6", page: "可选" }
  aurum:   { name: 鎏金黑, mode: dark,  bg: "#0A0A0B", accent: "#C9A962", page: "/" }
  starry:  { name: 星空紫, mode: dark,  bg: "#0C0A16", accent: "#A78BFA", page: "/sectors" }
  pearl:   { name: 珍珠白, mode: light, bg: "#F6F4EE", accent: "#8A6C20", page: "/watchlist" }
  lagoon:  { name: 深海蓝, mode: dark,  bg: "#070D15", accent: "#56A8DC", page: "/login" }
  sakura:  { name: 晨樱粉, mode: light, bg: "#FAF5F4", accent: "#B04A75", page: "/screen" }
colors:
  bg: "{themes.ths.bg}"
  panel: "#FFFFFF"
  line: "rgba(var(--accent-rgb), .22)"
  ink: "#323232"
  gold: "#F12F37"
  goldBright: "#D9262E"
  up: "#FF2536"
  down: "#009900"
  note: >-
    以上是 ths（2026-11-16 起的全站默认）的值；实际颜色全部走 CSS 变量，主题见
    globals.css 的 [data-theme="…"] 块。强调色变量仍叫 --gold（历史名），语义是
    「当前主题的强调色」。ths 的色值与 mobile/src/theme.ts 的 T 常量逐条对应，两处必须同步改。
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

盘前作战台是一张编辑部式的金融终端：杂志刊头负责“今天该看什么”，数据区负责“数据说了什么”。它把盘前工作拆成市场状态、AI 归纳、风险确认和原始证据四步。

**两套视觉秩序并存**：`ths`（默认）走同花顺形态——实心红顶栏、白卡、软圆角、无衬线，层级靠品牌红与卡片描边；其余 5 套走编辑部形态——发丝线网格、衬线大标题、1px 分隔、零圆角、无阴影。前者对齐手机端，后者是原始的宽屏阅读方案。因此「可以用圆角与描边」还是「只能用 1px 网格」取决于当前主题，不是全站铁律。

## Themes（多主题系统）

全站共 6 套主题。**`ths 同花顺` 是全站默认**（`DEFAULT_THEME`，2026-11-16 起；与手机端 App 同一套色，红顶栏 + 白卡 + 红涨绿跌）。其余 5 套保留为可选：顶栏「配色」切换器可手动锁定任意主题（localStorage `pm.theme`，全站生效），或选「跟随页面」按 `PAGE_THEMES` 分配。

| 主题 | 模式 | 页面默认 | 气质 |
| --- | --- | --- | --- |
| **ths 同花顺** | **浅** | **全站默认**（`DEFAULT_THEME`） | **红顶栏白卡，与手机端同一套** |
| aurum 鎏金黑 | 深 | 可选 | 编辑部终端原味 |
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

### ths 主题：两层实现（2026-11-16）

`ths` 与其他主题的实现方式不同，**分两层**，改的时候别只改一层：

1. **变量层**：`globals.css` 里的 `[data-theme="ths"]` 块（色值逐条抄自 `mobile/src/theme.ts` 的 `T` 常量，两边必须同步改）。只靠变量能解决颜色、字族、圆角、投影。
2. **结构覆盖层**：文件末尾「同花顺主题 · 结构覆盖层」（`html[data-theme="ths"]` 前缀，共 16 节）。变量表达不了的三类差异全在这里：
   - **元素顺序**：同花顺 App 第一条永远是红色品牌栏，所以 `.nav` 用 `order:-2; top:0`、`.tape` 用 `order:-1; top:82px`——两条的 sticky `top` 是耦合值（`.nav` 高 82px，≤820px 是 `--nav-h`），改一个必须改另一个。
   - **材料反转**：`--line` 在白底上不再是分隔线，`.bento/.work-grid/.index-strip` 等一批原本靠 `gap:1px` 露出发丝线网格的容器要显式 `background:transparent; border:0`，改由每个卡片自己的 `#efefef` 描边承担分隔。
   - **字号量级**：衬线刊头 → 无衬线 `clamp()` 标题，`.section-head h2` 从 30px 级降到 20–26px 级。
3. **不许用 `color-mix`/`filter` 反色**来做「浅色版」：`--up`/`--down` 的红绿语义必须与手机端逐位一致（`#ff2536`/`#009900`），反色会让涨跌色漂移。
4. **五档栏宽度是硬约束**：`.kline-level` 是 `名称 + 价格 + 量` 三列，`1454.00` 七位等宽数字在 12.5px 下需要 ≈56px，加名称 26px、量 42px、两处 6px 间隙、左右 20px padding → **桌面基准 168px**；≤560px 时同花顺手机端只显示「名称 + 价格」，故该断点隐藏 `.kline-level-vol` 并把栏宽压到 96px。曾经压到 132px 会把价格挤成 `145`（截断）、放到 108px 则价格与量黏成 `1454.00004`。
5. **展开 K 线的那一行不要用品牌红提亮**：`.mw-row.chart-open` 原本是 `rgba(--c-watch-rgb, .07)`，深色主题下几乎看不见，ths 的 `--c-watch` 是 `#f12f37`，乘 `.07` 后整块图表被染成粉红，看起来像告警。ths 下改成白底 + `inset 3px 0 0 var(--gold)` 左侧红条。
6. **窄屏截图必须走 CDP**：headless Edge 的 `--window-size=390` 给不出 390 的视口（实测恒为 492），`@media (max-width:430px)` 根本不触发。可靠做法是 `--remote-debugging-port` + `Emulation.setDeviceMetricsOverride {width:390,height:844,deviceScaleFactor:3,mobile:true}`，并同时断言 `documentElement.scrollWidth === 390`（有横向溢出就说明某处还在 `nowrap`）。


## Colors

主题承载底色与强调色（见 Themes 表）。**默认的 `ths` 之下**：`#F5F5F5` 页面灰底承载全部内容，卡片纯白 `#FFF` 配 `#EFEFEF` 描边，层级靠品牌红 `#F12F37`（顶栏、主按钮、选中态）与卡片描边划分，不用阴影堆叠。旧的 aurum 之下是另一种秩序：单一深色底 `#0A0A0B`，面板仅比底色亮一档，层级靠金发丝线划分。

**涨跌遵循 A 股惯例：红涨（`--up`）绿跌（`--down`）**，所有主题一致，ths 用 `#FF2536`/`#009900`（与手机端逐位一致），旧深色主题用 `#E5484D`/`#2FBF71`，浅色旧主题用更深的红绿保证白底对比。颜色从不作为唯一语义，涨跌同时带符号与数值。分区语义色（快报蓝 / 研判紫 / 结构绿 / 盘面橙 / 自选红）是导航用的第二层色相，不与红绿争抢涨跌语义——**但在 ths 下它们会被结构覆盖层第 13 节统一压成 `var(--gold)`**，因为白底红顶栏上三块彩色标签只是噪声，同花顺本身也只有一个强调色。

## Typography

三套字族各司其职：衬线只出现在刊头与章节标题，用斜体金色标注关键词；无衬线承载中文正文；等宽只用于价格、涨跌幅、时间、来源等真实测量数据，并启用 `tabular-nums` 保证数字列对齐。字号以 `clamp()` 响应式缩放。

字体是这个设计里最容易翻车的一环，因为**设计稿里的字体名在本机基本都不存在**（Didot、Bodoni MT、Playfair Display、JetBrains Mono、SimSun、PingFang SC 全部缺失）。写一个装不上的字体名不会报错，只会静默回退——中文退回位图宋体，等宽退回一个又小又糊的字面，这正是「字体模糊」的根因。因此：

- 字族按**本机实际安装**的选择：中文衬线用 `Noto Serif SC`，无衬线用 `Microsoft YaHei UI`（注意是 `UI` 后缀，`Microsoft YaHei` 并不存在），等宽用 `Cascadia Mono` / `Consolas`。
- **不要**在 `html` 上写 `-webkit-font-smoothing: antialiased`：它会关掉 Windows 的 ClearType 次像素渲染，深色底上的小字会明显发虚。
- 标签字号下限 13.5px，正文基准 15.5px / 行高 1.7；发丝线透明度不低于 `.1`，否则被放大后的文字压没。

## Layout

顶部是 40px 滚动行情条加 82px 吸顶导航（毛玻璃 `blur(18px)`，暖象牙色文字）。**ths 主题下顺序翻转**：红顶栏（实心 `#f12f37`，无毛玻璃）在最上，白底行情带压在它下面（`order:-2` / `order:-1`）。主内容宽度上限 1440px，刊头全出血到 `-44px`（窄屏同步收窄，否则会出现横向溢出）。章节用 12 列 bento 网格组织，`gap:1px` 让单元格背景自然形成发丝线；跨列类 `.b-3` ~ `.b-12`。进入视口时元素按 `cubic-bezier(.16,1,.3,1)` 依次上浮。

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

- `public/manifest.webmanifest`：standalone、竖屏、`/` 起步，192/512 + maskable 四枚图标（`public/icons/`，红底金牛头，与 App 启动器同源，由 `mobile/tools/mkicon.py` 生成），带 自选/板块 两个快捷方式。
- `layout.tsx` 挂 manifest、apple-touch-icon、`appleWebApp`（iOS 添加到主屏幕全屏）与 `viewport`（`viewportFit: cover` 支持刘海屏）。
- `applyTheme()` 切主题时同步改写 `<meta name="theme-color">`（值 = 各主题 swatch 底色），安卓状态栏 / PWA 标题栏随主题变色。
- 没有做 Service Worker / 离线：本站是实时行情终端，离线缓存价值低。**注意：局域网明文 HTTP 下安卓 Chrome 可能不弹「安装」提示**——PWA 安装要求安全上下文，需 HTTPS（见 DEPLOY.md 的隧道方案）或把站点跑在 localhost。想要真 APK 可用 Capacitor 包同一 URL，成本高于 PWA 但免 HTTPS 前提。

### 服务端响应缓存（2026-11-16）

`frontend/src/lib/server-cache.ts` 的 `swr(key, ttlMs, load, staleMs)`：`ttlMs` 内直接命中；`ttlMs ~ staleMs` 返回旧值并在后台续期（用户永不排队）；超过 `staleMs` 才同步等待；同 key 并发单飞。四个只读路由接上了它——`/api/market/overview`（2s/10s）、`/api/market/sectors`（5s/20s）、`/api/rank`（3s/12s）、`/api/indices`（2s/8s），响应头带 `x-cache-age`。

**这条缓存里有用户身份就会串号**：键里没有用户维度，自选、AI 精选用品一律不进。判断标准是「同一个 URL 对不同人是否返回同一份数据」。

客户端轮询节奏（`useMarketOverview` 的 `pollIntervalFor`：交易中 15s / 集合竞价 30s / 午休 60s / 收盘不轮询）保持不变——服务端缓存已经把多客户端合并成一次上游请求，再压客户端间隔只会让高峰期更抖。

**后端侧的对应手段**（`backend/services/market_service.py`）：六个数据源并行取（串行会把各自延迟相加）、情绪池四路并行、东财失败后 30 秒熔断、**降级结果也写缓存**（`TTL_DEGRADED = 15`）——否则上游被重置期间每次轮询都重新撞一轮超时，接口返回 200 但用户每次刷新都卡几秒。

### 原生 App（`mobile/`，2026-11-13，同花顺 11.63.02 实机取样；对外名称「覃花顺」）

`mobile/` 是与网站并列的第二客户端：React Native 0.88 + React 19，**除 react/react-native 外零依赖**（无导航库 / 图标库 / 图表库，图标用 View 拼、蜡烛图用绝对定位 View 画）。它不复用网站的黑金 aurum 主题，而是直接复刻同花顺手机端形态，因为手机端的阅读场景是「扫一眼行情」，不是「读一篇研判」。App 对外名称是 **覃花顺**（启动器 `app_name`、`app.json` 的 `displayName`、界面内所有品牌字），「同花顺」在本节只作为被复刻的原型。

色板（`src/theme.ts` 的 `T`，全部从 1272×2800 截图逐像素取样）：

| 用途 | 值 | 取样位置 |
| --- | --- | --- |
| 品牌红（顶栏底色） | `#F12F37` | 行情页/自选页顶栏大面积 |
| 涨（红） | `#FF2536` | 指数价、涨跌家数、TabBar 选中 |
| 涨（列表价，偏暗一档） | `#E83030` | 自选列表「最新」列 |
| 跌（绿） | `#009900` | 跌 909、跌停数 |
| 正文黑 | `#323232` | 股票名、板块名 |
| 次级灰 | `#666666` / `#999999` | 说明行 / 列标题 |
| 分割线 | `#EFEFEF` | 列表行间 |
| 页面底 / 卡底 | `#F5F5F5` / `#FFFFFF` | 灰底分组 / 内容卡 |
| 指数卡浅粉底 | `#FFECEE` | 行情页三张指数卡 |

与网站的差异（有意为之，不统一）：

- **圆角**：网站禁用圆角；App 允许 4–8px（同花顺的胶囊搜索条、指数卡、Tab 下划线都是圆角）。App 里没有「编辑部」的方角隐喻，硬套会让触控面显得生硬。
- **字体**：网站用衬线刊头 + 等宽数字；App 全用系统无衬线（安卓 Roboto / 中文 Noto Sans），数字列靠 `fontVariant: ["tabular-nums"]`（`src/theme.ts` 的 `num`）对齐，不引字体文件。
- **红涨绿跌**：两端一致（`up`/`down`），这是 A 股惯例，不改。
- **主题数**：网站 5 套主题可切；App 只有一套，因为同花顺自身就是单一品牌色，且 RN 里动态换肤的收益远小于维护成本。

结构约定：

- **5 个底部页签**：首页 / 行情 / 自选 / 交易 / 资讯，图标 23px + 文字 10.5px，选中 `T.up` 且字重 600，交易页选中时图标变为红实心圆 + 白 ¥（同花顺的唯一特殊态）。同花顺的「理财」页整体不做——本项目无代销牌照与支付通道，留个空壳入口比没有更糟。
- **懒挂载常驻**：`App.tsx` 的 `PAGES` 用 `mounted` 记录已访问过的页，第一次进入才挂载，之后只切 `display` + `pointerEvents`。切 Tab 不卸载组件 → 不重跑 `useEffect` → 不重复转圈。
- **单层红顶栏**：`ui.tsx` 的 `RedBar` 自己加状态栏高度的 paddingTop，红底延伸到状态栏后面。留白高度统一走 `src/insets.ts` 的 `useStatusBarPad()`——先读原生 `StatusBarInset.getTopInsetDp()`（实时 `WindowInsets.statusBars() or displayCutout()`），失败才回退 `StatusBar.currentHeight`。**不许**直接用 `StatusBar.currentHeight`：RN 的该值是进程内只求值一次的常量，首帧 inset 未分发时取到 0 就永久是 0（1.2.3 顶栏压字事故即此）。二级页用 46px 的 `SubBar`（白底 + 返回 + 标题 + 右侧动作），同样用 `useStatusBarPad()`。
- **页签行**：`TabRow`（白底，选中 17/700 黑 + 3px 红下划线）与 `RedTabRow`（红底，选中 17.5/700 白 + 白下划线），对应同花顺「内容二级 Tab」和「顶栏一级 Tab」两种形态。
- **导航**：不引 react-navigation。`src/nav.ts` 暴露 `openStock / openBoard / openSearch / goTab` 四个回调，`App.tsx` 用 `useMemo` 装进 `NavCtx`。个股详情与搜索是两个全屏 `Modal`，所以整棵树的栈深度固定为 2。
- **数据缺口必须写在界面上**：同花顺有 Level-2、逐笔明细、券商交易、基金代销，本项目都没有。对应位置一律明文写「未接入 / 本项目数据源只有价格与成交额」，禁止用假数据填满——沿用 `PRODUCT.md` 的「时间、来源、失败状态必须可见」。（1.3.0 起五档盘口已由腾讯快照补齐，不再属于缺口；逐笔明细仍未接入，界面上不设入口。）
- **个股图表三件套**（`src/chart.tsx`，1.3.0）：分时用「线 + 均价线（`#E9A93C`）+ 昨收中线 + 左右双轴（左价右百分比）」，K 线用「涨=空心白体红边 / 跌=红实体」+ MA5/10/20 三色折线（`#F0A030` / `#3E8EF7` / `#B36BE0`），五日用「五段首尾相接 + 竖虚线分隔」。三者共用一条 54px 成交量副图与 16px 时间/日期轴，横向拖动出十字光标与 OHLC 气泡。**周/月K 用服务端 `scale=1200/7200` 切分，不在客户端聚合日线**（交易所自然周月边界与本地聚合不一致）。折线是「逐段旋转的绝对定位 View」拼出来的，不是 SVG，也不是 canvas——这样零依赖且能直接吃到 RN 的布局与手势。
- **右侧五档栏**（`LevelBook`）：卖五→卖一 / 买一→卖五，量以浅色底纹条表示，价格对现价染红绿；只挂在分时与五日，不挂在 K 线（同花顺亦然）。
- **分时横轴按交易分钟**：`chart.tsx` 的 `slotOf()` 把 `HH:MM` 折算成 0..240 的交易分钟（`SESSION_MIN = 240`），午休分界固定 `W/2`。**不能按数据行号等分**——新浪分时返回 264 行（含 `09:25` 集合竞价与 `15:00` 后的固定价格交易），且没有 `11:30`/`15:00` 这两行，按行号会让 11:30 落在 45.6%。图表宽度必须取 `usePlotWidth()` 的 `onLayout` 实测值，传整屏宽会在右侧有五档栏时把折线裁掉一截。
- **成交量口径按源区分**：新浪分时 `v` = 该分钟量（直接 `/100` 转手）；腾讯五日第三列 = 累计（必须差分）。混用会让副图一半柱子为 0。
- **AI 面板默认折叠**：`AiPicks.tsx` 展开态高 400+dp，会把同页的方案胶囊挤出首屏；折叠后只留一行（日期 + provider + 只数 + ▸）。`provider === "local-rule"` 时徽标转橙并写明「模型未生效」，同时展示 `provider_error`——不能把降级结果当作模型选股。
- **表头可排序**：`Watch.tsx` 的 `tapSort` 三态循环（无 → 降序 → 升序 → 无），缺值恒定沉底，与方向无关；选中列文字转红 + 显示 `▲/▼`。
- **启动器图标**：红底金牛头，`android/app/src/main/res/mipmap-*` 五密度 + `mipmap-anydpi-v26` 的 `<adaptive-icon>`（背景 `@color/ic_launcher_background = #C4121A`，前景透明底 PNG）。生成器 `mobile/tools/mkicon.py`（Pillow，4× 超采样 + Catmull-Rom）。前景必须在 `RGBA(0,0,0,0)` 画布上直绘，尺寸缩到 56% 才落在 66/108 的安全圆内。**同一个生成器也出网页图标**（第二个参数传 frontend 根目录）：`public/icons/` 的 192/512/apple-touch-180/maskable-512 + `src/app/favicon.ico`；`maskable` 版本红底铺满、牛头缩到 `S*0.62`，因为系统按自己的形状裁切前景。
- **两端品牌同源**：对外名称都是「覃花顺」（英文 `THS Terminal`），品牌红 `#F12F37`、涨 `#FF2536`、跌 `#009900`。网页的 `[data-theme="ths"]` 变量块与 App 的 `theme.ts` 的 `T` 是同一套值，改一处必须同步另一处；`盘前` 只作为功能名保留（盘前快报 / 盘前简报 / 盘前要闻），凡含「作战台 / 工作台」的品牌短语一律换成覃花顺口径。
- **注册与登录同页**：`Login.tsx` 用一个 `Mode = "login" | "register"` 切两个页签，不另开一屏——它俩字段有 2/3 相同，分屏只会让人来回跳。账号/密码规则**只写在服务端**，客户端只拦「空值」和「两次密码不一致」，其余把后端中文 `error` 原样贴出来；客户端抄一份规则，两边一漂移就会出现「前端说没问题、后端说不行」。第三方降级（`provider: "local-rule"`）与「未开放注册」都必须显式标出，不能静默。
- **退出登录放在自选页「分组」段的「账号」卡**：非 root 的 release 包无法 `pm clear`（`CLEAR_APP_USER_DATA` 被拒），手机上没有系统级出口可依赖，App 内必须自带。`nav.logout()` 除了清 session，还要把 `mounted` 复位——否则换账号后看到的是上一个人的自选缓存。

数据来源（全部复用网站已有路由，不新增后端接口）：

| 屏 | 端点 |
| --- | --- |
| 首页 | `/api/indices`、`/api/market/overview?include_breadth=true`、`/api/news/fetch`、`/api/watchlist/my` |
| 行情·大盘 | 同上 overview + `/api/indices` |
| 行情·板块 | `/api/market/sectors?board_type=&sort=&limit=` |
| 行情·个股 | `/api/stocks/universe?sort=&limit=` |
| 自选 | `/api/watchlist/my`、`/api/rank` |
| 条件筛选 | `/api/watchlist/status`、`/api/watchlist?refresh=`（三条件·板块 / 强势加速 / 二条件·封板 / 三条件·封板连板 / 四条件·加速封板 / 稳定A / 稳定B / 合并池 八套分组 + funnel 计数） |
| AI 精选 / 次日验证 | `/api/watchlist/ai-picks`（GET 读批次，POST 触发选股） |
| 个股详情 | `/api/stocks/kline?code=&days=`（20/60/120）+ `src/quotes.ts` 直连新浪/腾讯（分时、五日、日周月K、五档） |
| 资讯 | `/api/news/fetch`、`/api/news/analysis` |
| 搜索 | `/api/stock/search?q=` |
| 登录 / 注册 | `/api/session`（POST 登录、GET 探登录态、DELETE 登出）、`/api/auth/register`（注册，闸门全在服务端） |
| 交易 | 无网络请求，本地模拟撮合 |

四条并行请求用 `Promise.allSettled`：全失败才报错，部分失败提示「N 个数据源未取到，其余已更新」，避免一个源挂掉整页空白。

## Components

Masthead 承载指数速览与移动端金刚区，其后是快报（原始证据）、AI 研判（结论 + 折叠的完整报告 + 风险确认）、去向卡。AI 研判在旧主题里使用更深的 `#0D0D0F` 作为判断锚点、内部用 confirm-badge / cross-cell / scenario-card 表达交叉验证与情景推演；`ths` 下这些单元格统一白底 `#efefef` 细边，判断锚点由品牌红的区块序号与标题色承担。板块页承接市场宽度、板块排行、资金流与个股涨跌榜。自选页是一张「盘后筛选清单」表，用 `.watch-*` 系列类承载三类信号与连续涨跌的 `streak-bar`；点名称展开 `KlinePanel`（分时 / 日K / 周K / 月K / 五日 + 右侧五档），`ths` 下展开行是白底 + 左侧 3px 红条。新闻使用带编号计数器的编辑部列表（移动端收起态只留两行标题）。

## Do's and Don'ts

- Do 让判断和来源时间在首屏可见。
- Do 在 AI 失败时保留原始新闻和明确恢复动作。
- Do 用等宽字体承载一切测量数据，保持数字列对齐。
- Do 保留噪声颗粒层（`body::after`）与入场动画的克制感。
- Do 在写字族前先确认本机装了什么字体，回退链留足同类候选。
- Do 给每个可转卡片的 `<td>` 写 `data-label`，并在 390px 实机宽度验一遍 `scrollWidth === innerWidth`。
- Do 写新样式时只用颜色变量（含 `rgba(var(--*-rgb), …)` 形式），让 6 套主题同时成立。
- Do **先判断当前主题属于哪一族**再选材料：`ths` 用白卡 + 圆角 + `#efefef` 描边；旧 5 套用发丝线网格 + 零圆角 + 无阴影。两套材料不能混用。
- Don't 引入圆角卡片、阴影、玻璃态或霓虹渐变——**这条只约束旧 5 套主题**；`ths` 的结构覆盖层本身就靠圆角与描边，是设计意图而非违规。
- Don't 在 `ths` 覆盖层里用 `color-mix`/`filter`/`invert` 反色生成浅色版：涨跌红绿必须与手机端逐位一致。
- Don't 在 CSS/TSX 里硬编码主题相关的色值（投影用的纯黑除外）——切换主题时会残留旧色。
- Don't 把 AI 情绪写成确定性投资建议。
- Don't 使用颜色作为唯一的涨跌或风险信息。
- Don't 让动画阻碍阅读，尊重 `prefers-reduced-motion`。
- Don't 用低于 4.5:1 对比度的灰去做标签文字（深浅两种底都要验）。
- Don't 给 `<small>` 留空 CSS：它会落回浏览器默认的 `0.8em`，在 16px 正文里就是 12.8px，跌破字体地板。
- Don't 把新内容直接堆进盘前页：先看「页面职责」表，盘中结构归 /sectors、自选归 /watchlist；AI 报告新小节进折叠区。