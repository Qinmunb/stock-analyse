# 2026-11-13 手机端复刻同花顺

本次处理：把 `mobile/` 从「黑金 5 页签盘前工作台」重做成「同花顺手机端形态的 6 页签行情终端」。

目标明确为**界面范式对齐**（Tab 结构、信息层级、配色、字号节奏），不是照搬同花顺的业务（没有 Level-2、券商通道、基金代销）。所有取色与布局来自同花顺 11.63.02（`com.hexin.plat.android`，versionCode 5252）在其 1272×2800 真机截图上的像素取样与 APK 内配置文件。

## 1. 设计语言从黑金换成同花顺红

- 新增 `mobile/src/theme.ts` 的 `T`：品牌红 `#F12F37`、涨 `#FF2536`（列表价 `#E83030`）、跌 `#009900`、正文 `#323232`、次级 `#666`/`#999`、分割线 `#EFEFEF`、页面底 `#F5F5F5`、卡底 `#FFFFFF`、指数卡浅粉 `#FFECEE`。
- 删除旧的黑金常量 `C`（bg `#0A0A0B` / gold `#C9A962`）。旧页面 `Me.tsx`、`Sectors.tsx`、`Watchlist.tsx` 移到 `src/screens/_legacy/` 并在 `tsconfig.json` 里 `exclude`，留在仓库里可查但不参与编译。
- 网站仍是 aurum 等 5 套主题，两端**有意不统一**：手机端的阅读场景是扫行情，不是读研判。理由与差异表写进 `DESIGN.md` 的「原生 App」一节。

## 2. 六页签骨架

`App.tsx` 重写：`TABS` = 首页 / 行情 / 自选 / 交易 / 资讯 / 理财。

- 不引 react-navigation。`src/nav.ts` 提供 `NavCtx`，暴露 `openStock(code,name)`、`openBoard(code,name)`、`openSearch()`、`goTab(k)` 四个回调；`App.tsx` 用 `useMemo` 装配。
- 个股详情（`StockDetail`）与搜索（`Search`）是两个全屏 `Modal`，栈深度固定为 2。
- 图标全部自绘（`src/icons.tsx`，396 行纯 View/Text）：首页三根蜡烛、行情圆角框折线、自选人形、交易圆内 ¥（选中态红实心）、资讯文档、理财钱袋。零图标库依赖。
- 交易页选中时图标变红实心圆 + 白 ¥，是同花顺唯一的特殊态，照抄。

## 3. 新增页面

| 文件 | 内容 |
| --- | --- |
| `screens/Market.tsx` | 品种横滑 9 项 + 大盘/板块/个股三段。板块支持 industry/concept × change/inflow/turnover 六种组合；个股走 `/api/stocks/universe` 四种排序 |
| `screens/Watch.tsx` | 指数条（大红价 + 4 个功能钮）+ 自选股/持仓股/关注/条件筛选/分组 五段 |
| `screens/Trade.tsx` | 买入/卖出/撤单/持仓/查询，本地模拟撮合 |
| `screens/News.tsx` | 要闻/快讯/深度/直播 + 频道关键词过滤 + 编号热榜 + 图文流 |
| `screens/Wealth.tsx` | 基金/黄金/债券/保险/稳健 五品类 → 相关板块与个股 |
| `screens/Search.tsx` | suggest 防抖搜索 + 最近在看 |
| `screens/StockDetail.tsx` | 手绘蜡烛图 + 资讯/盘口/资金/简况/财务 五段 |

`ScreenPage.tsx`（条件筛选漏斗）保留并重写，嵌进自选的「条件筛选」段。

## 4. 补齐 API 客户端

`src/api.ts` 从 12 个方法扩到 21 个，补齐 `indices / rank / sectors / boardStocks / universe / suggest / kline`。类型与后端严格对齐：

- `SectorBoard.turnover` 是**成交额**（不是换手率，换手率是 `turnover_rate`）。
- `IdxQuote.changePercent`（腾讯源，驼峰）与 `IndexQuote.change_pct`（FastAPI 源，蛇形）并存，不可混用。

## 5. 数据缺口一律写明，不伪造

- 港股/美股/期货/黄金等品种 Tab 可点，内容显示「暂未接入本项目数据源」。
- 个股详情的盘口/资金/简况/财务四段给出可得字段 + 一行说明「本项目数据源只有价格与成交额，五档/Level-2/财务三表未接入」。
- 资讯页脚注声明同花顺还有社区 UGC、视频直播、研报原文，未接入。
- 理财页不做产品货架（需要代销牌照与支付），改成按品类筛板块与个股。
- 交易页顶栏写「模拟账户」，`submit()` 里「委托价 ≥ 现价视为立即成交」是刻意简化，接真实通道时替换该函数即可。

多请求统一 `Promise.allSettled`：全失败才报错，部分失败提示「N 个数据源未取到，其余已更新」。

## 6. 验证

```
npx tsc --noEmit -p tsconfig.json      # 0 error
npx eslint src --ext .ts,.tsx          # 0 error（367 warning 全是 no-inline-styles）
npx react-native bundle --platform android --dev false
  → Done writing bundle output
cd C:\StockTerminalBuild\android && gradlew assembleRelease
  → BUILD SUCCESSFUL in 8m 29s
```

产物：`mobile/dist/StockTerminal-1.1.0-ths.apk`（54.6MB，`versionCode 7` / `versionName 1.1.0`，debug keystore 签名）。

**未做**：真机/模拟器验证（`adb devices` 为空，本机无 AVD）；视觉走查只做了代码层面的布局核对，没有截图比对。

## 7. 踩到的坑

- **RN 0.88 的 `StatusBar` 类型没有 `backgroundColor`**：写了会 `TS2769: No overload matches this call`。红底靠 `RedBar` 外层 `View` 的 backgroundColor 撑，`StatusBar` 只留 `barStyle`。踩了 5 处（`App.tsx`、`ui.tsx`、`Login.tsx`）。
- **`react/no-string-refs`**：`Fact` 组件误用了 `ref` 字段名做业务参数，改成删掉该参数、直接传 `raw`。
- **`react-hooks/exhaustive-deps`**：`Wealth.tsx` 里关键词匹配函数被 `useMemo` 引用却没进依赖数组，改成 `useCallback([cur])` 后把 `hit` 放进依赖。
- **构建镜像的 `build.gradle` 不会自动同步**：`C:\StockTerminalBuild` 是 robocopy 镜像，改版本号必须两边都改，否则打出来的 APK 还是旧 versionCode（第一次构建就是这样，`aapt2 dump badging` 才发现）。
- 项目路径含中文（股票监测）→ AGP 拒绝构建，仍必须镜像到 `C:\StockTerminalBuild` 再打包，流程没变。

## 8. 本轮改动文件

```
mobile/README.md              重写结构段（6 Tab / 同花顺配色 / 新旧文件对照）
mobile/DESIGN 相关 → DESIGN.md 新增「原生 App」一节（色板表 + 与网站的差异 + 数据来源表）
PRODUCT.md                    Platform 改为 web + native app，补 App 的能力缺口
mobile/android/app/build.gradle  versionCode 6→7, versionName 1.0.5→1.1.0
mobile/src/                   theme/api/ui/nav/icons/App + 10 个 screen 全部重写或新增
mobile/src/screens/_legacy/   旧黑金页面（不参与编译）
mobile/dist/                  StockTerminal-1.1.0-ths.apk
```

---

## 9. 真机第一轮修复（1.2.0 / 1.2.1 / 1.2.2）

接 OPPO PLR110（1272×2800，density 560 → dpr 3.5，窗口 363×800dp）实测后按反馈修的六项。

| # | 问题 | 根因 | 修法 |
| --- | --- | --- | --- |
| 1 | 首页顶部看起来偏移 | 红顶栏高度本来就对（THS 84.0dp / 我们 84.3dp），但搜索胶囊 31.7dp 偏高偏左 | `RedBar` 内层 `paddingHorizontal` 12→10、`SearchPill` 高度 32→28（THS 实测 27.7dp）、首页「去签到」块 42→32dp。修后 pill 实测 `y=48.3..76.0dp h=27.7dp`，与同花顺逐像素一致 |
| 2 | 金刚区只有 4 列 | `gridItem` 用 `width:"20%"` 在 `flexWrap` 容器里没被约束 | 改用 `useWindowDimensions` + `Math.floor(winW/5)` 固定列宽，tile 44→41dp，底色 `#FFF`→`#F0F0F0`（THS 实测 `rgb(240,240,240)`）。修后 5 列左边界 15.4/87.4/159.4/231.4/303.4dp，THS 16.3/88.9/161.7/234.3/306.9dp |
| 3 | 自选页 Tab 行下方 289dp 空白 | `TabRow` 的横滑分支 `<ScrollView horizontal>` 在纵向 flex 父级里被撑高，抢走了剩余高度 | 给该 ScrollView 加 `flexGrow:0`；`Watch.tsx` 的 `sub==="self"` 分支从裸 `<>` 改为 `<View style={{flex:1}}>`。Market 的品种横滑条同样加 `flexGrow:0` |
| 4 | 每次切页都转圈重载 | `App.tsx` 用 `const Body = tab==="home" ? ... ` 每次切 Tab 新建组件类型 → 卸载重挂 → 所有 `useEffect` 重跑 | 改 `PAGES` 数组 + `mounted` 懒挂载：首次访问才挂，之后 `display:"none"` + `pointerEvents:"none"` 隐藏。切页零重载 |
| 5 | 剔除视频直播、理财 | — | `News.tsx` 删 `live` 分支与相关文案；`Wealth.tsx` 删除，`App.tsx` / `nav.ts` / `icons.tsx`（`IcoWealth`）同步移除，底部由 6 页签变 5 页签 |
| 6 | 状态栏底色还是黑金 | `res/values/styles.xml` 的 `AppTheme` 残留 `#0A0A0B` | 改 `android:statusBarColor` `#F12F37`、`android:windowBackground` `#F5F5F5` |

顺带修的：行情页指数原本 5 只挤成 5 卡导致价格折行 → 只取前 3 只并用 `adjustsFontSizeToFit`；资讯列表右侧的灰色「占位缩略图」其实是假图 → 整块删除，标题独占整行。

验证：`tsc --noEmit` 0 error、`eslint src` 0 error（367 warning 全是 `react-native/no-inline-styles`），真机逐屏截图核对首页/行情/自选/交易/资讯五页。

产物：`mobile/dist/StockTerminal-1.2.2-ths.apk`（54.6MB，`versionCode 10` / `versionName 1.2.2`）。

踩坑补充：`adb pull` 在 Git-Bash 下会被 MSYS 改写成 Windows 路径，必须 `export MSYS_NO_PATHCONV=1` 且 `cd` 到目标目录用相对文件名；设备会自己进锁屏 / 拉下通知栏，`mCurrentFocus=Window{... NotificationShade}` 时截图只有 20KB 空白，解锁序列是 `input keyevent 224` → `input swipe 636 2400 636 600 200`。

---

## 10. 顶栏压状态栏修复（1.2.4）

1.2.3 装机后出现回归：首页/行情/个股详情的红顶栏整体上移，状态栏的时间、信号图标压在「去签到」「搜索胶囊」「同花顺 logo」「返回箭头」上。像素实测红区只有 43.7dp（首页）与 45.7dp（详情），而 1.2.0 正常时为 84.3dp。

**根因**：`src/ui.tsx` 的 `RedBar` / `SubBar` 用 `const pad = Platform.OS === "android" ? StatusBar.currentHeight ?? 24 : 44;`。RN 的 `StatusBar.currentHeight` 来自 `StatusBarModule.getTypedExportedConstants()`，JS 侧 `static currentHeight` 是**进程内只求值一次的常量**；首帧 `ViewCompat.getRootWindowInsets(decorView)` 还没分发（`DisplayMetricsHolder.getStatusBarHeightPx` 里 `?: return 0`），于是缓存到 0。`??` 只挡 `null/undefined`，挡不住 `0`，红栏就失去状态栏留白。
本机状态栏实测 40.3dp（`InsetsSource type=statusBars frame=[0,0][1272,141]`，`dpr 3.5`，挖孔屏），比常规 24dp 高，压字更明显。

**修法**：新增原生模块直读 `WindowInsets`，不再依赖 JS 静态常量。

| 文件 | 内容 |
| --- | --- |
| `mobile/src/insets.ts` | `useStatusBarPad()`：先调原生 `NativeModules.StatusBarInset.getTopInsetDp()`；失败回退 `StatusBar.currentHeight`（要求 > 0）；再失败按 60ms 重试 10 次；成功后写模块级 cache。iOS 直接 44，兜底 24 |
| `mobile/android/.../StatusBarInsetModule.kt` | `@ReactModule(name="StatusBarInset")`。`readTopPx()` = `ViewCompat.getRootWindowInsets(decorView).getInsets(statusBars() or displayCutout()).top`；`getTopInsetDp(promise)` 在 UI 线程先读一次，为 0 则 `Handler` 每 50ms 重试至多 20 次（≈1s）；另有 `getNavBarDp()` |
| `mobile/android/.../StatusBarInsetPackage.kt` | `ReactPackage`，`createNativeModules` 返回该模块 |
| `mobile/android/.../MainApplication.kt` | `PackageList(this).packages.apply { add(StatusBarInsetPackage()) }` 手动注册 |
| `mobile/src/ui.tsx` | `RedBar` / `SubBar` 改 `const pad = useStatusBarPad();` |
| `mobile/src/screens/Search.tsx` | Modal 是 `statusBarTranslucent`，顶栏补 `paddingTop: pad, height: 52 + pad` |

**Kotlin 编译坑**：首版构造参数写成 `private val context: ReactApplicationContext`，`compileReleaseKotlin` 报 `Unresolved reference 'currentActivity'` / `Unresolved reference 'getInsets'` / `Cannot infer type for this parameter`。必须保留 `reactContext: ReactApplicationContext` 传给父类、再用 `reactApplicationContext` 访问；`getRootWindowInsets` 结果要先判空再调 `getInsets`，否则类型推断失败。

**验证**：`tsc --noEmit` 0 error、`eslint src` 0 error（341 warning 全是 `react-native/no-inline-styles`）；顺手清掉 `Watch.tsx` 残留的未用导入 `Label/Delta/Money/Empty/IcoPencil`。真机红区实测：

| 页面 | 红区高度 | 组成 |
| --- | --- | --- |
| 首页 | 84.0dp | 状态栏 40.3 + 内容行 44 |
| 行情 | 118.0dp | 状态栏 40.3 + 顶栏 46 + 品种 Tab 行 |
| 自选 | 86.0dp | 状态栏 + 顶栏 |
| 交易 | 86.0dp | 状态栏 + 顶栏 |
| 资讯 | 88.0dp | 状态栏 + 48 高顶栏 |

产物：`mobile/dist/StockTerminal-1.2.4-ths.apk`（54,593,196 字节，`versionCode 12` / `versionName 1.2.4`，minSdk 24 / compileSdk 37），`adb install -r` 后冷启逐屏截图核对通过。

**给后续维护的提醒**：`android/app/src/main/java/com/stockterminal/` 现在有自己写的 Kotlin 文件（`StatusBarInsetModule.kt`、`StatusBarInsetPackage.kt`），**robocopy 镜像到 `C:\StockTerminalBuild` 时必须带上整个目录**，否则那三个文件不同步，红顶栏会再次压状态栏（且 tsc/eslint 都发现不了——问题在原生侧）。

---

## 11. 个股详情页复刻成同花顺形态（1.3.0）

用户要求：「点击股票后的 k 线图可以复刻成同花顺样式的吗」。原详情页只有一条
20/60/120 日的自绘蜡烛图，没有任何分时、均价线、五档、周月K。本次把整个图表区
按同花顺个股页（`Screenshot_2026-11-13-18-12-04-02` 思美传媒 002712）重做。

**新增两个文件**

| 文件 | 内容 |
| --- | --- |
| `mobile/src/quotes.ts`（240 行） | 直连三家免费行情源：`toSymbol()` 补 `sh/sz/bj` 前缀；`fetchMinute()` 拉分时并做累计量差分；`fetchFiveDay()` 拉腾讯五日；`fetchBars(code, scale, datalen)` 拉日/周/月K（`scale=240/1200/7200`）并把成交量从股换算成手；`fetchSnapshot()` 拉五档与估值字段（GBK 用 `getText` + 手工解码）；`ma(bars,n)` 返回等长数组 |
| `mobile/src/chart.tsx`（496 行） | 零依赖纯 View 图表：`Polyline`（逐段旋转的绝对定位 View 拼折线）、`MinuteChart`（左右双轴、昨收中线、橙色均价线、成交量副图、09:30/11:30/15:00 时间轴）、`KChart`（红涨绿跌、MA5/10/20、OHLC 气泡）、`FiveChart`（五日首尾相接 + 竖分隔）、`LevelBook`（卖五→卖一 / 买一→买五，量条底纹）；两者都用 `PanResponder` 支持横拖十字光标 |

**`screens/StockDetail.tsx` 全文重写（478 行）**

- 顶部价格区改同花顺九宫格：左侧大字价 + 涨跌额/涨幅；右侧 3 列 2 行 = 高/低/开、
  市值/流通/市盈、量比/换/额（数据来自 `fetchSnapshot`，缺值渲染 `—`）。
- 周期栏 `分时 日K 周K 月K 五日`，选中黑粗 + 红下划线（`TabRow`）。
- 图例行：分时显示「均价:x」橙字 + 「最新:x 涨跌 涨幅」；K 线显示 MA5/10/20 三色。
- 分时与五日右侧挂 100 宽五档栏（卖五到卖五 / 买一到买五，量条底纹，价格对现价染红绿）。
- 底部详情 Tab 改 `看点 资讯 盘口 资金 简况(F10)`（对齐 `assets/tabConfigNew` 的
  `tab_hushena` 顺序），每段给 `KV` 行，缺的字段直说缺什么，不填假数。
- 底部工具条 4 项：返回 / 分时 / 加自选 / 刷新。

**数据源验证（全部 curl 实测）**

| 用途 | 接口 | 结果 |
| --- | --- | --- |
| 分时 + 均价 | `quotes.sina.cn/cn/api/openapi.php/CN_MinlineService.getMinlineData?symbol=sz002712` | `data[].m/p/avg_p/v` 齐全 |
| 日/周/月K | `money.finance.sina.com.cn/.../CN_MarketData.getKLineData?...&scale=240\|1200\|7200` | `scale=1200` 周、`7200` 月，日期按交易所切分 |
| 五日 | `web.ifzq.gtimg.cn/appstock/app/day/query?code=sz002712` | 5 组 `{date, data:["0930 5.88 26989 …"]}` |
| 五档 + 估值 | `qt.gtimg.cn/q=sz002712`（GBK，88 字段） | 买五档 9..18、卖五档 19..28、换手 38、市盈 39、流通 44、总市值 45、量比 49 |
| 逐笔明细 | 新浪 `CN_TransListService.getTransListNew` | **已失效**：`{"status":{"msg":"Service not valid","code":11}}`，故不做该栏 |

**验证与产物**：`tsc --noEmit` 0 error；`eslint src` 0 error / 358 warning（全
`react-native/no-inline-styles`）。`versionCode 12→13`、`versionName 1.2.4→1.3.0`，
APK 54,623,364 字节 → `mobile/dist/StockTerminal-1.3.0-ths.apk`，`adb install -r` Success。

真机逐屏截图核对（OPPO PLR110，`C:\dsh-workspace\shots\`）：

| 截图 | 周期 | 内容 |
| --- | --- | --- |
| `d3.png` | 分时 | 东方海洋 002086，4.82 −6.59%，右侧卖5 4.87/367 … 买1 4.82/75636，成交量副图 + 三段时间轴 |
| `d4.png` | 日K | MA5 4.73 / MA10 4.10 / MA20 3.22，26-05-21 → 26-11-13 |
| `d5.png` | 周K | MA5 3.16 / MA10 2.61 / MA20 2.26，24-07-26 → 26-11-13 |
| `f2.png` | 月K | MA5 2.72 / MA10 2.37 / MA20 2.48，21-12-31 → 26-11-13 |
| `f3.png` | 五日 | 11-13 / 11-12 / 11-11 / 11-10 / 11-09 五段 + 竖分隔 + 右五档 |

**踩坑**

- 周期 Tab 的点击坐标必须用 px（`330 / 575 / 730 / 880, y=714`）：dp×3.5 换算后
  若取整方向不同就会点到相邻项，第一次点「日K」实际落在「分时」上。
- `adb shell screencap` 之间设备会自动锁屏，锁屏截图是 51KB 的黑屏。恢复序列：
  `input keyevent 4`（收通知栏）→ `monkey -p com.stockterminal` 重启 → 再点。
- 分时量的语义**按源区分**：新浪 `CN_MinlineService.getMinlineData` 的 `v` 是「该分钟成交量（股）」，直接 `/100` 转手即可（早期误按累计差分，导致副图一半柱子为 0）；腾讯 `appstock/app/day/query` 的第三列才是**累计**，必须相邻差分。见第 12 节。

**仍未做（有意留白，不是漏）**：逐笔明细、Level-2、融资融券余额、盘后固定价格
交易条、弹幕/看涨看跌投票、齿轮设置。界面上没有对应入口，避免空壳。

---

## 12. 分时成交量口径修正 + 时间轴错位修复（1.4.2 / 1.4.3）

### 12.1 新浪分时量不是累计值（推翻第 11 节的旧结论）

`CN_MinlineService.getMinlineData` 返回的 `v` 是**该分钟成交量（股）**，不是累计。
证据：`sz002086` 的 264 行里 **135 行比上一行小**（累计量不可能下降），而全行直接相加
`6.12912943e8` 股正好等于当日总成交量（腾讯 `qt.gtimg.cn` 给出的 `6129129` 手）。

修法（两端同步）：
- `mobile/src/quotes.ts` 的 `fetchMinute`：`const vol = (num(r.v) ?? 0) / 100;`，删掉 `let prev = 0` 与相邻差分。
- `frontend/src/lib/minutely.ts` 的 `fetchMinute`：同上，并把文件头注释改为
  「新浪 v = 该分钟量；腾讯 `day/query` 才是累计，须差分」。
- `mobile/src/quotes.ts` 的 `fetchFiveDay` 保持差分（腾讯五日确实是累计）。

### 12.2 分时横轴改为「交易分钟」定位

- 同一接口返回 **264 行**：`09:25`（集合竞价）+ `09:30..11:29`（121 行）+ `13:00..15:30`（143 行），
  **没有 11:30 / 15:00 这两行本身**，264 ≠ 240 交易分钟。
- 旧实现按行号等分（`i * slot + slot/2`），于是 11:30 落在 **45.6%** 而不是 50%，时间轴标签与折线真实时刻对不上。
- 新实现（`mobile/src/chart.tsx`）：`AM_OPEN=9*60+30 / AM_CLOSE=11*60+30 / PM_CLOSE=15*60 / SESSION_MIN=240`，
  `slotOf(t)` 把 `HH:MM` 折算为 0..240 的交易分钟（`≤11:30` 取 `mins-570`；`<13:00` 压到 120；
  其余 `120+(mins-780)` 并夹到 240），`x = slotOf(t)/240*W`。
  配套：`volBars` 柱宽按相邻点分钟间距、午休分界竖线 `left: W/2`（主图 + 副图各一条 `#E4E4E4`）、
  时间轴三档改绝对定位（`left:0` / `left:W/2-14` / `right:0`）、新增 `pickMinuteIdx(x,w,pts)` 供十字光标反查。

### 12.3 真正的错位根源：图表宽度传了整屏宽

`StockDetail.tsx` 原先把 `const chartW = winW - 24` 传给 `<MinuteChart width={chartW}>`，
但分时图右侧还有 **104dp 的 `LevelBook` 五档栏** → 折线按整屏宽绘制被裁掉一截，标签却按整屏摆，必然错位。
修法：删掉 `width` prop，统一走 `chart.tsx` 的 `usePlotWidth()`（`onLayout` 实测宽度）。

像素验证（`h1.png`，dpr 3.5）：绘图区 `x0=42 / x1=865`，午休分界 `#E4E4E4` 落在 **x=454**，
恰为 `(42+865)/2 = 453.5` 的中点；三档文字 x 区间 `(44,83) / (412,481) / (785,863)`，与 `0 / 50% / 100%` 自洽。

### 12.4 桌面端同款修复

`frontend/src/components/watch/KlinePanel.tsx` 新增模块级 `minuteSlot(t)` 与 `SESSION_MIN`，
组件内新增 `fxOf(i)` / `mx(i)` / `barWOf(i)`：K 线走 `(i+0.5)/count`，分时走
`(p.seg*SESSION_MIN + minuteSlot(p.t))/(span*SESSION_MIN)`；`pricePath` / `avgPath` / 量柱 / 十字光标 /
五日分段竖线 / 三档轴标签全部改用 `mx`；`onMouseMove` 由「按像素除步长」改成「反解目标分钟后找最近行」。

产物：1.4.2（versionCode 16，SHA-256 `9c8ac20f7f0263f8177bc80f30857ed2ea1ed4b8835f60937977c481d2e2fd2b`）、
1.4.3（versionCode 17，改掉 `width` 传参后重建），均 54.6MB，均已 `adb install -r` 成功。

---

## 13. 自选页表头排序（1.4.2）

`mobile/src/screens/Watch.tsx`：
- `type SortKey = "price" | "pct" | "delta"`；`type Sort = { key: SortKey; dir: "asc"|"desc" } | null`。
- `tapSort(key)` 三态循环：无排序 → 降序 → 升序 → 无。
- `list` 在关键字过滤后排序，取 `price` / `change_pct` / `change`；**缺值恒定沉底**（与方向无关）。
- 表头 `最新 / 涨幅 / 涨跌` 三列改为 `Pressable`（`hitSlop={4}`），选中列文字转红加粗 + `SortArrow` 显示 `▲/▼`
  （未选中 `#CCCCCC`，选中方向 `#F12F37`）。

真机验证：`g2.png` 点击「涨幅」后变红 + ▼，列表由 `+20.01%` 递减到 `+2.30%`。

---

## 14. 六条件选股 + AI 精选 + 次日验证上手机端（1.4.0 / 1.4.1）

### 14.1 数据契约补齐（`mobile/src/api.ts`）
- `WatchlistData` 补 `picks_week`（六条件分组）、`funnel` 补 `week_band / week_board / week_price / week_amount / live_broken`、
  `scan` 补 `universe / klines_scanned`；`WatchPick` 补 `change_5d / amount / board_hold_days / board_live_above /
  limit_up_date / limit_up_pct / limit_up_count`。
- 新增 `AiPick / AiBatch / AiValidation / AiValidationRow / AiPayload / AiRunResult`。
- `Api` 新增 `aiPicks()`（`GET /api/watchlist/ai-picks`，20s）与 `aiPicksRun()`（`POST`，300s）。

### 14.2 新增 `mobile/src/screens/AiPicks.tsx`
- provider 徽标映射 `doubao/workbuddy/deepseek/glm/kimi`；**`local-rule` 必须显示为「本地规则选定（模型未生效）」并转橙底**，
  同时把 `provider_error` 原文摆出来（后端在模型不可用时降级为本地评分，不能装作是模型选的）。
- 主按钮「让 AI 从条件池选 5 只」/「全部加入自选」；候选行含序号、名称/代码、理由、`passed_sets`、
  5 格 confidence、板块、价格/涨幅、`+ 自选`。
- 「次日验证 x/y 正确」可展开；无 `validation` 时明确写「还没到验证日的扫描，不拿隔日数据冒充次日」。
- 折叠态（1.4.1 起默认收起）只留一行标题，解决面板过高把方案胶囊挤出屏幕的问题。

### 14.3 `ScreenPage.tsx` 三方案
- `SchemeKey = "s1" | "s2" | "s3"`：三条件·板块 / 四条件·均线低价 / 六条件·周涨温和，胶囊上直接显示各分组只数。
- 六条件漏斗六步：`全市场 → ① 5 日内涨停 → ②③ 周涨 -15%~+30% → ④ 板块在 10 日线上 → ⑤ 现价 <15 元 → ⑥ 成交额 >5 亿`。
- 顺序调整（1.4.1）：**方案胶囊移到 AI 面板之前**——方案是本页主控件，不能被上面的 AI 名单推到屏幕外。

真机验证（`e1.png`~`e4.png`）：`三条件 82 只 / 四条件 59 只 / 六条件 36 只`；
六条件漏斗实测 `236 → 223 → 186 → 97 → 36`；入选首行 `东方海洋 002086 +21.41% 4.82 -6.59%`。

---

## 15. 品牌改名「覃花顺」+ 新图标（1.5.0 / 1.5.1）

### 15.1 改名
- `mobile/src/` 内「同花顺」全部替换为「覃花顺」（15 个文件、40 处），含顶栏 logo、自选页标题、登录页品牌字、
  以及各处「同花顺还含 …… 本项目未接入」的说明文案。
- `mobile/app.json` → `displayName: "覃花顺"`；`android/app/src/main/res/values/strings.xml` → `app_name = 覃花顺`。
- 登录页标语由「A 股盘前工作台 · 手机端」改为「A 股行情 · 自选 · 选股」。

### 15.2 图标（红底 + 金牛头，「牛」元素）
生成器 `mobile/tools/mkicon.py`（已迁入仓库，默认直接写 `android/app/src/main/res/`，
1024 预览图写到 `dist/icon/`），纯 Pillow、无外部素材：
- 4× 超采样（4096²）+ Catmull-Rom 样条，最后 LANCZOS 降采样。
- 红底竖向渐变 `rgb(250,96,104)` → `rgb(194,16,26)`（自适应背景色 `#C4121A`），叠加左上柔光。
- 牛角：沿样条求法线偏移画「由粗到细」实心带，主体 `rgb(220,145,30)` + 上移高光 `rgb(255,234,172)`。
- 头部剖面用 13 个半宽采样点闭合；耳朵为旋转椭圆；口鼻 `rgb(255,222,226)` + 双鼻孔 + 弧线嘴；红瞳 + 白点高光；金色眉。
- 产出：`ic_launcher.png`（48/72/96/144/192）、`ic_launcher_round.png`（圆形遮罩抗锯齿）、
  `ic_launcher_foreground.png`（108/162/216/324/432，透明底、缩到 56%、下移 1.2% 落在 66/108 安全圆内）。
- `mipmap-anydpi-v26/ic_launcher.xml` + `ic_launcher_round.xml` 用 `<adaptive-icon>`；
  `res/values/colors.xml` 新增 `ic_launcher_background = #C4121A`、`brand_red = #F12F37`。

### 15.3 踩坑（都在 1.5.0 → 1.5.1 之间修的）
- 前景一开始用 `draw_bull(True)` 再抠图 → 边缘带红底、且 `convert("RGB")` 会让透明区变黑方块。
  必须让 `draw_bull(False)` 直接在 `RGBA(0,0,0,0)` 画布上绘制，耳朵合成后**保持 RGBA**。
- `Image.alpha_composite` 要求尺寸一致（否则 `ValueError: images do not match`）；
  用 `paste(src, box, src)` 传 RGBA 当 mask 会 `ValueError: bad transparency mask`。
  正确写法是先把小图画到同尺寸透明画布再 `paste(small, pos, small)`。
- 口鼻最初过于宽扁（像猪鼻），收窄到 `[.392,.588]-[.608,.712]`、鼻孔 `0.016` 圆角，并补一条弧线嘴。

### 15.4 验证
- `aapt2 dump badging` → `versionCode='19' versionName='1.5.1'`，`application-label:'覃花顺'`（**全部语言变体都是覃花顺**）。
- 从 APK 内解出的 `res/Gc.png`（192²）即新图标，确认 adaptive 资源已打包。
- 真机桌面「小布建议」磁贴已显示红底牛头；应用内 `p1.png`（首页）、`r1.png`（行情页白字斜体「覃花顺」）、
  `r2.png`（「覃花顺自选」）、`r3.png`（资讯页）四处品牌字全部正确。

---

## 16. 收尾（1.6.0）

- 图标生成器迁入仓库：`mobile/tools/mkicon.py`，默认输出到 `android/app/src/main/res/`，
  预览图写到 `dist/icon/`；不再依赖 `C:\dsh-workspace` 下的临时脚本。
- 文档对齐：`mobile/README.md` 标题与品牌段改为覃花顺、结构表补 `AiPicks.tsx`、
  数据源表纠正「新浪 `v` 是累计量」的旧说法、补「分时横轴按交易分钟」与「成交量口径按源区分」两条、
  「版本迭代」补三方案 / AI 面板折叠 / 品牌名 grep 三条；`DESIGN.md` 的 App 节补
  分时横轴、成交量口径、AI 面板折叠、表头排序、启动器图标五条结构约定；`PRODUCT.md`
  修正「6 底部页签」为 5，并注明对外名称是覃花顺。
- 1.6.0（versionCode 20）与 1.5.1 的运行时行为一致，差异只在图标生成器入库与文档；
  54,770,516 字节，SHA-256 `179126ff3b36a322f4cdd3cc901bd6e34cc2dac724b26abaeca19ae58dddb4c4`。

---

## 17. 注册模块 + 邀请码移除 + App 内退出登录（1.7.0 → 1.7.3）

### 17.1 缘起
用户：「增加新用户可注册模块」，随后：「删去邀请码部分」。
勘察发现服务端与网站侧早已完备，缺的只是手机端入口：
`frontend/src/app/api/auth/register/route.ts` 已有 `POST /api/auth/register`，
网站 `login/page.tsx` 也有 `Mode = "login" | "register"` 双模式。
公网实测 `POST https://stock.qmapi.xyz/api/auth/register` 空 body → `400`，
`GET` → `405`，说明线上注册口是通的，只是 App 没做界面。

### 17.2 服务端契约（照抄即用，不要在客户端重写规则）
| 闸门 | 条件 | 返回 |
| --- | --- | --- |
| 开关 | `SITE_ALLOW_REGISTER === "1"` | 403 `本站暂未开放注册` |
| 限流 | 同 IP 一小时 > 20 次 | 429 `注册过于频繁，请稍后再试` |
| 账号 | `/^[a-zA-Z0-9_.-]{3,24}$/` | 400 `账号需 3~24 位，仅限字母、数字、下划线、点或连字符` |
| 密码 | 长度 ≥ 8 | 400 `密码至少 8 位` |
| 确认 | `password === confirm` | 400 `两次输入的密码不一致` |
| 唯一 | `getUserByUsername` 未命中 | 409 `该账号已被注册` |

成功返回 `{ ok: true, isFirst, username }`；`isFirst = countUsers() === 0`（首个账号是管理员）。
**邀请码闸门保留在后端**（只在配了 `SITE_INVITE_CODE` 时生效），前端不再传这个字段。

### 17.3 客户端改动
- `mobile/src/api.ts`：新增 `RegisterResult` 与 `Api.register(user, password, confirm)`，
  注释写明「闸门都在服务端，这里只把 400/403/409/429 的中文 error 原样抛成 ApiError」。
  1.7.2 起签名里不再有 `invite`。
- `mobile/src/screens/Login.tsx` 重写为双模式（约 250 行）：顶部两个页签「登录 / 注册」
  （选中 17/700 黑字 + 28×3 红条）；账号 / 密码 / 确认三行下划线输入
  （`borderBottomWidth:1`）；主按钮 46 高圆角 23 红色；底部一行蓝字互相切换；
  注册成功后自动 `POST /api/session` 登录，`isFirst` 时提示「你是本站第一个账号（管理员）」。
  本地只拦「账号为空 / 密码为空 / 两次密码不一致」，其余交给后端；
  `403` 时额外给一句「该站点当前未开放注册，请用已有账号登录」。
- `mobile/src/nav.ts`：`Nav` 增加 `logout: () => void`。
- `mobile/src/App.tsx`：`nav.logout()` 先 `Api.logout()`（失败也继续），再清空
  `stock` / `search`、把 `mounted` 复位成只有 home、`setTab("home")`、转 `"guest"`。
  复位 `mounted` 是必要的：否则换个账号进来看到的是上一个人的自选缓存。
- `mobile/src/screens/Watch.tsx`：「分组」段新增「账号」卡 + 「退出登录」
  （`Alert.alert` 二次确认）。

### 17.4 踩坑
- **`pm clear` 在这台机器上用不了**：`java.lang.SecurityException: PID NNNN does not have
  permission android.permission.CLEAR_APP_USER_DATA to clear data of package com.stockterminal`；
  `pm clear --user 0`、`adb root`、`run-as` 全部被拒（非 root 的 release 包）。
  清登录态唯一办法是 `adb uninstall` 再 `adb install` —— 这也是必须留 App 内退出入口的原因。
- **Hermes bundle 里中文是 UTF-16LE**：验「邀请码 UI 是否真被删掉」要
  `unzip -o -q <apk> assets/index.android.bundle` 后按 `w.encode("utf-16-le")` 计数，
  按 UTF-8 数永远是 0，会误判成「已删除」。
- `aapt2 dump badging` 传 `/c/...` 风格路径会 `failed opening zip: I/O error`，
  必须传 Windows 路径 `"C:\StockTerminalBuild\..."`。

### 17.5 产物与验证
| 版本 | versionCode | 说明 | SHA-256 |
| --- | --- | --- | --- |
| 1.7.0 | 21 | 注册双模式 + 邀请码输入框 | `b392ee96…957f` |
| 1.7.1 | 22 | 删掉邀请码输入框 | `8bbbe0f4…1349` |
| 1.7.2 | 23 | `Api.register` 也去掉 `invite` | `1189e706…fa7f` |
| 1.7.3 | 24 | 退出登录（nav.logout + 自选页账号卡） | `fc40fd4f…6c90` |

1.7.3 真机（OPPO PLR110）实测 `uiautomator dump`：
- 自选 → 分组：`y=574.3dp 账号` / `576.9dp 自选与筛选缓存按账号隔离` / `622.0dp 退出登录`；
- 自选 → 条件筛选：三方案胶囊 `82 只 / 59 只 / 36 只`，切到「六条件 · 周涨温和」后漏斗六步全有值
  （`① 236 → ②③ 223 → ④ 186 → ⑤ 97 → ⑥ 36`），AI 精选显示 `WorkBuddy 模型 · 5 只`。
- `npx tsc --noEmit` = 0；`npx eslint src` = `390 problems (0 errors)`（全 `react-native/no-inline-styles`）。

## 18. 网页端按同花顺配色与交互同步（2026-11-16，`ths` 主题）

**需求**：网页端前端风格根据同花顺配色与交互页同步优化。

**做法（关键决策）**：不重写组件 JSX。全站样式本来就是变量驱动（`[data-theme]` + 材料令牌 + `lib/theme.ts` 的注册表），所以新增 `ths` 主题并设为默认，只改变量；只有「元素顺序翻转、材料反转、字号量级」这三类变量表达不了的差异，才落到 `globals.css` 末尾的 `html[data-theme="ths"]` 结构覆盖层（16 节）。理由是组件规则全站只写一遍，重写 JSX 会让 5 套旧主题一起坏。

### 18.1 改动清单

| 文件 | 改动 |
| --- | --- |
| `frontend/src/lib/theme.ts` | `ThemeId` 加 `"ths"`；`THEMES` 首位插入 `{id:"ths",name:"同花顺",hint:"红顶栏白卡，手机端同一套",swatch:["#f5f5f5","#f12f37"],dark:false}`；`DEFAULT_THEME` 由 `"mist"` 改 `"ths"`；文件头注释同步 |
| `frontend/src/app/layout.tsx` | `viewport.themeColor` `#f4f6f9` → `#f12f37`；`THEME_BOOT` 的合法值数组首位加 `ths`、两处兜底改 `ths`；`<html data-theme="ths">` |
| `frontend/src/components/layout/ThemePicker.tsx` | 默认项文案 `默认 · 墨雾` → `默认 · 同花顺` |
| `frontend/src/app/globals.css` | 新增 `[data-theme="ths"]` 变量块（约 90 行）+ 末尾结构覆盖层 16 节（约 660 行） |
| `frontend/src/components/watch/KlinePanel.tsx` | `PAD_R` 52 → 62（`1457.14` 七位价格刻度末位被裁） |
| `frontend/src/lib/kline.ts`、`lib/minutely.ts`、`app/api/stocks/kline/route.ts`、`app/api/stocks/minute/route.ts`、`lib/stock-quote.ts` | 上一轮已做的 K 线扩展（周/月 K、分时、五日、五档），本轮未再改 |

### 18.2 `ths` 变量块（抄自 `mobile/src/theme.ts` 的 `T`）

`--bg:#f5f5f5 --bg-soft:#f0f0f0 --panel:#fff --panel2:#fafafa --panel-deep:#f5f5f5 --ink:#323232 --ink-dim:#666 --ink-faint:#999 --ink-rgb:50,50,50 --gold:#f12f37 --gold-bright:#d9262e --accent-rgb:241,47,55 --accent-contrast:#fff --up:#ff2536 --down:#009900 --up-rgb:255,37,54 --down-rgb:0,153,0 --line:rgba(241,47,55,.22) --line-soft:rgba(50,50,50,.1) --nav-bg:#f12f37 --scrollbar:#dcdcdc --shimmer:#efefef --chart-bg:#fff --placeholder:#bbbbbb --noise-o:0`；材料 `--r-sm:3px --r:6px --r-lg:8px --grid-line:transparent --cell-line:#efefef`；排版 `--serif` 与 `--sans` 同为一套无衬线（`Segoe UI / PingFang SC / Microsoft YaHei UI / Noto Sans SC`）、`--display-weight:600`、`--em-style:normal`、`color-scheme:light`。

**红涨绿跌在任何主题下都不变**，`ths` 的 `#ff2536`/`#009900` 与手机端逐位一致，不许用 `color-mix`/`filter` 反色做浅色版，否则涨跌色会漂移。

### 18.3 结构覆盖层 16 节要解决的具体问题

1. **顶栏顺序翻转**：`.nav` 用 `order:-2; top:0`，`.tape` 用 `order:-1; top:82px`（≤820px 是 `var(--nav-h)`）。两条 sticky `top` 是耦合值，改一个必须改另一个。
2. **红顶栏**：实心 `#f12f37`、去掉 `backdrop-filter`；`.nav-link.active` 白底 `#e01f28` 字、`.nav-cta` 白底红字、`.nav-user b` 白底红字、`.nav-dot` `#ffd400`。
3. **材料反转**：`.bento/.work-grid/.side-stack/.stack-cells/.status-strip/.index-strip/.index-row/.masthead-stats/.breadth-facts/.temp-grid` 全部 `background:transparent; border:0`——原本靠 `gap:1px` 露出的发丝线在白底上不再是分隔线，改由每张卡片自己的 `#efefef` 描边承担。
4. **刊头去衬线**：`.masthead h1` `clamp(24px,2.6vw,34px)`、`.section-head h2` `clamp(20px,2vw,26px)`、`.section-head{margin:34px 0 14px}`。
5. **底部导航**：白底 + `#efefef` 上边框、`.bnav-item` 无衬线 11px `#999`、选中 `#ff2536` 且隐藏 `::before` 短横线。
6. **按钮/徽标全圆柱化**：`.primary-btn` 实心红圆角 999、`.ghost-btn/.refresh-btn` 白底 `#e2e2e2` 圆角 999、`.chip/.tag/.badge/.phase-chip` 无衬线零字距圆角 999。
7. **密度收紧**：`.panel-header{padding:14px 16px 12px}` + `h2` 16.5px、`.panel-body{padding:14px 16px 16px}`、`.app-main` 灰底、`.page-wrap{padding:0 24px 72px}`。
8. **页脚去卡片化**。
9. **小卡统一白底 `#efefef` 细边**（`.ai-action/.env-chip/.cross-cell/.hotspot-card/.scenario-card/.m-tile/.next-card/.funnel-step/.kline-facts>div`）。
10. **≤820px**：`.page-wrap{padding:0 14px 64px}`、`.masthead{margin:0 -14px}`、`.masthead-inner{padding:20px 14px 18px}`。
11. **登录页**：白底红强调、`.auth-field input` 圆角 `var(--r)` 边框 `#e2e2e2`。
12. **状态卡**：`.status-cell/.index-strip-cell/.index-card/.breadth-facts li/.temp-cell` 白底 `#efefef` 边；`.control-strip` 白卡 + 3px 红条。
13. **分区色统一**：`zone-*` 的蓝/紫/绿（`--c-news/--c-verdict/--c-structure`）在深色主题里是导航线索，白底红顶栏下变成彩色噪声，全部改 `var(--gold)`。
14. **简报页去印刷品感**：`.brief-sheet` 的 2px 金色渐变顶条 → 3px 红条、正文/立场标签全部无衬线、立场标签变圆角胶囊、列表符号 `·`。
15. **`@media (max-width:430px)` 窄屏修复**（本轮最大发现，见 18.4）。
16. **自选展开行 + 五档栏**（见 18.5）。

### 18.4 390px 上三个真实缺陷与根因

| 症状 | 根因 | 修法 |
| --- | --- | --- |
| 自选表「涨跌幅」「操作」列被裁掉 | `.mw-head`（标题 + 只数 + 涨跌计数 + 两颗按钮）在 `nowrap` 下总宽 ~410px，把页面撑到 410px，被 `body{overflow-x:clip}` 切掉右半边。**不是列宽不够，是横向溢出** | `.watch-layout/.mw-panel/.mw-list-scroll{overflow-x:hidden}`、`.mw-head{flex-wrap:wrap}`、`.mw-stat-lbl{display:none}`、`.mw-rows-head/.mw-row` 改 `minmax(0,1fr) 64px 74px 30px`、`.mw-add-full{display:none}` + `.mw-add-short{display:inline}` |
| 首页「获取新闻并分析」按钮被裁一半 | `.cs-right` 两按钮在 `minmax` 下按内容宽分配 | `.cs-right{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}` + 按钮 `min-width:0; overflow:hidden; text-overflow:ellipsis` |
| 刊头指数三格读成 `3602.57 -0.87%10690.78 -2.53%` | base 的 `@media (max-width:700px)` 给 `.masthead-side .row` `min-width:128px` 且 `flex-direction:column`，三格 384px 正好卡进 390，价格与涨跌幅挤成一行 | `.row{flex:1 1 0;min-width:0}`、`.row .v` 改 `flex-direction:column`、`.row:nth-child(n+4){display:none}`（窄屏只留三格，与同花顺手机端一致） |

**踩坑**：一开始把 `.mw-add-short{display:none}` 当成「窄屏用短文案」，结果把「选股 / 管理」的**文字**藏了、只剩空按钮。正确方向是隐藏长的 `.mw-add-full`、显示短的 `.mw-add-short`。

### 18.5 K 线展开面板在白底下的两处修正

- **展开行不能用品牌红提亮**：`.mw-row.chart-open` 原来是 `rgba(var(--c-watch-rgb), .07)`，深色主题下几乎看不见；ths 的 `--c-watch` 是 `#f12f37`，乘 `.07` 后整块图表被染成粉红，看起来像告警。改成白底 + `inset 3px 0 0 var(--gold)` 左侧红条。
- **五档栏宽度是硬约束**：`.kline-level` 是「名称 + 价格 + 量」三列。`1454.00` 七位等宽数字在 12.5px 下需 ≈56px，加名称 26 + 量 42 + 两处 6px 间隙 + 左右 20px padding → 桌面基准 **168px**；≤560px 时同花顺手机端只显示「名称 + 价格」，故该断点 `display:none` 掉 `.kline-level-vol` 并把栏宽压到 96px。曾试 132px（价格被挤成 `145`）与 108px（价格与量黏成 `1454.00004`），都不行。
- `KlinePanel.tsx` 的 `PAD_R` 由 52 改 62：`1457.14` 七位刻度的末位原来正好贴到裁切边缘。

### 18.6 验证

- `npx tsc --noEmit`（frontend）= 0 错误；`npx next build` 连续通过（`✓ Compiled successfully`，约 3.7–4.6s），路由表含 `ƒ /api/stocks/minute`。
- **headless Edge 的 `--window-size=390` 不可信**：页面内 `window.innerWidth` 实测恒为 **492**，`@media (max-width:430px)` 根本不触发，会被误判成「CSS 没生效」。可靠做法是 CDP：`msedge --headless=new --remote-debugging-port=9222 --user-data-dir=…` + `Emulation.setDeviceMetricsOverride {width:390,height:844,deviceScaleFactor:3,mobile:true}`，并同时断言 `documentElement.scrollWidth === 390`（有溢出说明某处还在 `nowrap`）。
- 每次改完 CSS 必须 kill 3100 端口的 node 再 `next start -p 3100`，否则浏览器拿的是旧 chunk，改了像没改。
- 后端必须同时起（`uvicorn main:app --port 8000`），否则 `/sectors`、`/screen` 显示 `fetch failed`、`/watchlist` 无报价，会被误判成样式缺陷。

### 18.7 逐页截图核对

| 视口 | 页面 | 结论 |
| --- | --- | --- |
| 1440×1200 | `/` 盘前 | 红顶栏在最上、白行情带其下、白卡 + 红涨绿跌、「获取新闻并分析」红胶囊 |
| 1440×1200 | `/watchlist` 自选（9 行） | 表头与数字列对齐，展开 K 线为白底 + 左侧红条，五档栏价格与量分开显示 |
| 1440×1000 | `/sectors` 板块 | 7 张指数卡 + 板块表（#1 开发区 +2.91%） |
| 1440×1000 | `/alerts` 预警 | 4 只触发（宁德时代 240.50 +1.18%、九牧王 10.44 −10.00%、宁波东力 21.85 −7.84%、莱美药业 10.85 −4.32%） |
| 1440×1000 | `/review` 复盘 | 自选 9 只、上涨 6 / 下跌 3、预警 4、K 线缺失 0 |
| 390×844 | `/` 盘前 | 指数三格竖排不再连读 |
| 390×844 | `/watchlist` 自选 | 涨跌幅与操作列完整可见，无横向溢出（`scrollWidth=390`） |
| 390×844 | `/watchlist` 分时 / 日 K | 五档栏 96px 只留名称 + 价格；日 K 蜡烛 + MA5/10/20 + 成交量副图完整 |
| 390×844 | `/brief` 简报 | 去衬线、立场标签变红胶囊 |
| 390×844 | `/login` 登录 | 左侧品牌区隐藏、表单进首屏 |
| 390×844 | `/screen` 筛选 | 空态文案完整 |

**残留项（未做，记录在此）**：`/screen` 页三套口径的折叠分组在网页端仍是 `<Group>` 的 `open &&` 条件渲染（省 DOM），与手机端常驻渲染不一致；`.table` 系列在 ths 下已无等宽大写标签残留，但 `<th>` 仍走 `--ls-label`，窄屏可再收半档。这两个都不影响当前视觉结论。
## 19. 网页改名覃花顺 + 牛头图标 + 响应优化（2026-11-16）

本轮回应三件事：① 网页全面更名为「覃花顺」；② 网页图标设计成牛头；③ 优化响应与延迟。

### 19.1 改名（`frontend/src` 共 12 个文件）

先长后短批量替换，避免「盘前作战台」被「盘前」先吃掉：

| 原文 | 改为 |
| --- | --- |
| `盘前作战台 · Pre-Market Terminal` | `覃花顺 · THS Terminal` |
| `盘前作战台`（`TopNav` 的 `title`） | `覃花顺` |
| `盘前作战简报` | `盘前简报` |
| `A 股盘前决策工作台` | `A 股行情 · 研判 · 自选` |
| `Pre-Market Terminal` / `PRE-MARKET TERMINAL` | `THS Terminal` / `THS TERMINAL` |
| `盘前<em>.</em>` | `覃花顺<em>.</em>` |
| `.brand-mark` 的 `盘` | `覃` |
| 导航首项 `盘前` | `首页` |

逐文件补充：`layout.tsx` 的 `metadata.title` → `覃花顺 — A 股行情与盘前研判`、`appleWebApp.title` → `覃花顺`；`login/page.tsx` 大标题 → `A 股行情 / 研判与自选`、副标 `新闻聚合`、注册引导 → `创建一个账号，开始使用覃花顺。`；`page.tsx` 刊头 kicker → `覃花顺 · {PHASE_LABEL}`；`lib/theme.ts` 主题名 `同花顺` → `覃花顺`；`ThemePicker.tsx` 默认项 → `默认 · 覃花顺`。

**保留「盘前」的地方是功能名，不是品牌**：`盘前快报`、`盘前简报`、`盘前要闻`、`盘前新闻聚合`、以及三句文案（`开盘前，一页看完。`、`开盘前，先看清什么在驱动市场。`、`明日开盘前再看一页`）。品牌短语（含「作战台 / 工作台」的）一律换掉。

`public/manifest.webmanifest` 同步：`name` → `覃花顺 · THS Terminal`、`short_name` → `覃花顺`、`background_color` `#0a0a0b` → `#f5f5f5`、`theme_color` `#0a0a0b` → `#f12f37`。

验证：`curl -s http://127.0.0.1:3100/ | grep 覃花顺` 命中；`/manifest.webmanifest` 返回新值。

### 19.2 网页图标（牛头，与 App 同一张）

`mobile/tools/mkicon.py` 增 `export_web(web_dir)`，一次生成 PWA 全套：

- `public/icons/icon-192.png`（17074B）、`icon-512.png`（51739B）、`apple-touch-icon.png`（180，15711B）、`maskable-512.png`（39312B）
- `src/app/favicon.ico`（`sizes=[(16,16),(32,32),(48,48)]`，5507B，原 25931B）

`maskable` 与普通图标的差别：maskable 把红底铺满、牛头缩到 `S*0.62` 居中，因为 Android/Windows 会按自己的形状裁切，前景贴边会被切掉角。

调用：`python tools/mkicon.py "C:/dsh-workspace/iconTest" "<repo>/frontend"`（第二参数 = frontend 根目录；不传则只出 Android 资源）。顺手把 `main()` 的裸调用改成 `if __name__ == "__main__": main()`，否则模块被 import 时会直接跑一遍。

### 19.3 响应与延迟：先量再改

**第一步只量不改**，结论是「页面不慢、API 慢」：

| 层 | 冷 | 热 | 判断 |
| --- | --- | --- | --- |
| 页面路由（`/`、`/watchlist`…`/login`） | — | 0.005–0.032s | 不是瓶颈 |
| `/api/market/overview?include_breadth=true` | 6.59s | 3.1s | **首要热点** |
| `/api/watchlist`（首次） | 41.3s | 0.04s | 全市场扫描本身 |
| `/api/market/sectors` | 1.5s | 1.4s | 东财降级后每次重撞超时 |
| `/api/rank` | 0.57s | 0.57s | 无缓存 |
| `/api/indices` | 0.17s | 0.17s | 无缓存 |

两条独立修复：

**① 后端（`backend/services/market_service.py`）——冷启动 6.59s → 2.6s，热 3.1s → 0.005s**

- 六个数据源原是串行（indices → industry → concept → pools → movers → breadth），冷启动把各自延迟相加。改成 `ThreadPoolExecutor` 并行，总耗时收敛到最慢那一路。
- `fetch_emotion_pools()` 四个池子也是串行 for 循环，最坏 4×TIMEOUT。同样改并行 `pool.map`。
- **东财在本机被远端重置**（`HTTPS_PROXY=127.0.0.1:7890` 已死 + 直连也 `RemoteDisconnected`），但降级结果不缓存，导致每次轮询都重新撞一轮超时（接口返回 200，用户看到的是每次刷新都卡几秒）。新增 `_remember(key, value, TTL_DEGRADED=15)` 把降级结果也写进缓存。
- 新增东财熔断器 `_em_breaker_open/_trip/_reset`（`EM_BREAKER_SECONDS = 30`）：失败后 30 秒内不再尝试，日志从每次两条 `ProxyError` 变成一行 `[Market] 东财板块失败(东方财富接口熔断中（30s 内不再重试）)`。

**② 前端（新增 `frontend/src/lib/server-cache.ts`）——多客户端合并成一次上游请求**

`swr<T>(key, ttlMs, load, staleMs = ttlMs*4)`：`ttlMs` 内直接命中；`ttlMs~staleMs` 返回旧值并在后台续期（用户永不排队）；超过 `staleMs` 才同步等待；同 key 并发单飞。`MAX_ENTRIES = 200` 删最老键。

| 路由 | TTL | 陈旧上限 |
| --- | --- | --- |
| `/api/market/overview` | 2000ms | 10000ms |
| `/api/market/sectors` | 5000ms | 20000ms |
| `/api/rank` | 3000ms | 12000ms |
| `/api/indices` | 2000ms | 8000ms |

响应头带 `x-cache-age`，便于区分「真快」还是「命中旧值」。**带用户身份的接口（自选、AI 精选）一律不进这层缓存**——缓存键里没有用户维度，混进来会串号。

**修复后实测**：`overview` 冷 2.29s → 后续 0.0044–0.0068s；`indices` 0.157 → 0.0055s；`rank` 0.570 → 0.0047s；`sectors` 0.013/0.007s。页面路由全在 0.02s 内。

**`/api/watchlist` 首次 41s 没改**：那是全市场 5500 只 + 78 个板块的真实扫描耗时，改不掉，只能说明白。`screen/page.tsx` 加了秒表：`已等待 <b>{elapsed}s</b>。首次扫描约 40 秒…当天再次扫描会命中磁盘缓存，通常 1 秒内返回。`

### 19.4 AI 精选「模型未生效」的两个原因（一是欠费，二是真 bug）

面板一直显示 `模型不可用（403 Client Error: Forbidden…），已降级为本地规则评分`。查下来是**两件事叠加**：

**① 真 bug（已修）**：`config.py` 的 `LLM_BASE_URL` 兜底成 `DOUBAO_API_URL.rsplit("/responses",1)[0]`，即 `https://ark.cn-beijing.volces.com/api/v3`（不带端点）；而 `llm_client._call_responses()` 直接 `requests.post(LLM_BASE_URL)` 打到根，实测 **HTTP 404**。`chat` 分支自己拼了 `/chat/completions`，`responses` 分支漏了。

修法：新增 `_responses_url()`，`base.endswith("/responses") ? base : base + "/responses"`，兼容「配根」与「配全端点」两种写法。

**② 账号欠费（不是代码）**：修完 URL 后错误变成 `HTTP 403 AccountOverdueError：账户余额不足（欠费），请到费用中心充值后重试`（`_ERROR_HINTS` 的中文翻译生效）。`GET /api/v3/models` 仍 200，说明 Key 有效，只是账户有欠款。

**结论**：模型链路代码已通，充值后自动恢复；欠费期间 `provider="local-rule"` + 橙色 `provider_error` 是设计好的降级路径，不是缺陷。

### 19.5 网页 ths 主题收尾（390px 三处）

1. **主题按钮在窄屏只剩一个空红框**：base 的 `@media (max-width:560px)` 把 `.tp-btn-label` 藏了，只剩 14px 水滴 + 左右 10px padding = 34px 空框，用户认不出是「切换配色」。ths 覆盖层恢复标签并压字号（实测 36px → 63px 宽，文本「主题」可见）。
2. **自选表头四列不在同一基线**：base 里三格分别 `align-items: baseline / center / flex-end`，导致「涨跌幅」比「现价」低两三像素。ths 覆盖层统一 `center`。
3. **面板描边是粉色而不是灰**：ths 的 `--line` 是 `rgba(var(--accent-rgb), .22)`，即品牌红 22%。用在 1px 短横线上是品牌感，用在整个面板外框上就是粉色描边（390px 截图非常显眼）。覆盖层把 `.mw-panel / .alert-panel / .picker / .site-foot / .brief-sheet / .masthead-side / .masthead-stats / .status-strip / .index-strip / .breadth-facts` 的边框改成 `#efefef`，红色只留给选中态与强调数字。

### 19.6 踩坑

- **headless Edge 的 `--window-size=390` 不生效**：`window.innerWidth` 恒为 492，`@media (max-width:430px)` 永不触发，会被误判成「CSS 没写对」。可靠做法是 CDP：`--headless=new --remote-debugging-port=9222` + `Emulation.setDeviceMetricsOverride {width:390,height:844,deviceScaleFactor:3,mobile:true}`，并断言 `document.documentElement.scrollWidth === 390`。
- **CDP 脚本不要 `require("ws")`**：frontend 的 `node_modules` 里没有 ws；Node 22+ 有全局 `WebSocket`，直接用。
- **改完 CSS 必须 kill 3100 端口的 node 再 `next start`**，否则服务的是旧 chunk，改了像没改。
- **后端必须同时起**，否则 `/sectors`、`/screen` 显示 `fetch failed`、`/watchlist` 无报价，会被误判成样式缺陷。
- 重启后端要按 **PID** 杀（`Get-CimInstance Win32_Process -Filter "Name='python.exe'"`），`Get-NetTCPConnection -LocalPort 8000` 在本机返回空但端口确实被监听。

### 19.7 产物与验证

- `npx tsc --noEmit`（frontend）= 0；`npx next build` = `✓ Compiled successfully`。
- 桌面 1440：`rn_home.png`、`rn_watchlist.png`、`rn_screen.png`、`rn_sectors.png`、`rn_brief.png`、`rn_review.png`、`rn_alerts.png`。
- 手机 390（CDP）：`m_home.png`（1170×23976）、`m_watchlist.png`（1170×3231）、`m_screen.png`、`m_sectors.png`；裁切件 `mc_*.png`。
- 脚本：`C:\dsh-workspace\shots_web.sh`（桌面批量）、`C:\dsh-workspace\cdp_shot.js`（CDP 截图）、`C:\dsh-workspace\cdp_eval.js`（CDP 取计算样式）。
