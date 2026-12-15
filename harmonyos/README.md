# 覃花顺 HarmonyOS 原生工程

当前状态：业务源代码已移植到独立的 React Native OpenHarmony（RNOH）工程。原生 ArkTS/C++ 桥接代码待 Huawei SDK 编译和设备验收。源码包不是可安装 HAP。

## 功能与同步

- 原生 RN 组件呈现首页、行情、自选、模拟交易、资讯五个页面，包含港股、美股等市场数据入口。
- 业务源码取自主项目 mobile/src，调用同一后端 https://stock.qmapi.xyz；筛选策略和盘中数据逻辑保持共用。
- 在完整仓库中每次 npm run bundle 都重新同步 mobile/src；请在 mobile/src 修改业务，勿单独修改生成的 harmonyos/src。
- 独立源码包携带 src 快照，可在没有上级 mobile 目录时重建。它不会自动获得后续业务更新，需要重新导出或在完整仓库中构建。
- SimulationStore 通过 ArkTS 文件系统保存账户，用户名经 SHA-256 生成独立文件名；写入临时文件、fsync 和 rename 成功后才提交操作结果。支持超过小型首选项存储限制的账户记录。
- 模拟账户保存在设备应用沙箱；卸载会清除本地记录，安卓旧设备的账户不会自动迁移到鸿蒙。
- StatusBarInset 获取状态栏、挖孔和导航指示区高度，支持返回前台及窗口尺寸变化时刷新。
- 登录请求明确启用原生 Cookie 管理，实际登录恢复和退出行为仍需真机验证。
- 发布业务包使用预编译 Hermes 字节码；保留原有延迟加载、请求缓存和非活动页面暂停刷新逻辑。尚无鸿蒙真机速度测量数据。

## 系统与开发工具版本

最低运行版本配置为 HarmonyOS 5.0.0 / API 12，覆盖 HarmonyOS 6 及后续版本的兼容目标；未完成真机验收，不能据此保证所有未来系统版本。

依赖固定为 RNOH 0.82.37、React Native 0.82.1、React 19.1.1，独立于安卓工程的 React Native 0.88。不要直接把安卓工程的 node_modules 复制到这里。

**构建 SDK 与最低运行版本不同。** 所选官方 RNOH HAR 的元数据为 compileSdkVersion 26.0.0.105、targetAPIVersion 260000026、minAPIVersion 50000012。因此本工程沿用官方模板的 targetSdkVersion 26.0.0 与 BiSheng 编译器，开发机需安装支持该 SDK 的 DevEco Studio。不要仅因最低支持鸿蒙 5 就将构建 SDK 降为 API 12。

## 构建与签名

1. 安装 Node.js 22.11 以上、支持 SDK 26.0.0 的 DevEco Studio，并在 SDK Manager 安装 HarmonyOS SDK 和原生 C++ 工具。
2. 在本目录执行 npm ci，然后 npm run bundle。源码包已附带业务字节码，但修改源码后必须重新生成。
3. 用 DevEco Studio 打开本目录的 harmony 子目录，等待 OHPM 同步。原生依赖引用上一级 node_modules 内的官方 HAR。
4. 在 Project Structure / Signing Configs 登录华为开发者账号，使用自动签名并授权测试设备。证书、密码和设备授权只在本机配置，不应加入源码包。
5. 用 Studio 的 Build HAP 或连接设备运行。也可在设置 DEVECO_HOME 后执行 npm run build:hap。命令脚本会安装原生依赖并调用 Hvigor。
6. HAP 产物通常位于 harmony/entry/build/default/outputs/default。未签名包不能直接安装；开发调试签名只能安装到签名授权的设备。面向其他用户分发需要相应的发布签名/上架流程。

npm run doctor 检查业务字节码及本机工具入口，不能替代原生编译。构建后的证书、签名文件和 build 目录已加入忽略规则。

## 验收步骤

- 分别在鸿蒙 5、6 手机上冷启动、登录、重启应用验证会话，退出后验证旧会话失效。
- 盘中点击筛选，对照后端时间戳和筛选模式，检查条件详情横向显示及返回行为。
- 查看 A 股、港股、美股等行情；切换标签和前后台后验证刷新与网络错误提示。
- 模拟买卖后强制关闭再打开，验证现金、资产、持仓、交易记录不丢失；切换用户应使用独立账户。
- 验证刘海/挖孔、手势导航、横竖屏、键盘弹出、系统返回手势和大字体。
- 记录冷启动耗时、连续切换页面帧率、行情接口耗时；目前不宣称达到特定延迟指标。

本机缺少 DevEco Studio / HarmonyOS SDK，不能完成 ArkTS/C++ 编译、签名、安装与真机测试。业务构建成功不等于 HAP 已验证。
