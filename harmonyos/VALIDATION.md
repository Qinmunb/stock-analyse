# 本次验证记录

## 已验证

- 在手机工程运行 npm test -- --runInBand：11 个测试套件全部通过，41 个测试全部通过。覆盖模拟账户金额/存储提交、筛选页面、全球行情、渐进加载、请求缓存，并新增鸿蒙安全区和 Cookie 选项回归检查。
- 在鸿蒙工程运行 npm run bundle：成功生成发布 Hermes 字节码（2050766 字节）。此步骤完成业务 JavaScript/TypeScript/JSX 转换和字节码编译，不编译 ArkTS/C++。
- react-native codegen-harmony：成功生成 5 个桥接辅助文件。
- react-native link-harmony：成功更新 C++/ArkTS 包工厂和 CMake 链接配置，无额外第三方 RN 库。
- 26 个业务源文件与 mobile/src 对应文件逐字节一致，校验摘要见 SOURCE-MANIFEST.json。
- 11 个原生 JSON/JSON5 配置文件解析通过；PowerShell 打包脚本语法检查通过。
- npm run doctor 确认固定版本依赖和 Hermes 文件头正确，并如实报告 OHPM/Hvigor 缺失。

## 未完成

- 本机没有 DevEco Studio / HarmonyOS SDK：未进行 ArkTS/C++ 完整编译，没有 HAP 产物。
- 未配置华为签名与授权设备：未安装、未运行鸿蒙 5/6 真机或模拟器。
- 网络 Cookie 持久化、文件系统原子替换、安全区实际像素效果以及后续系统版本兼容性仍需按 README 验收。
- 未测量鸿蒙设备冷启动时间、帧率或接口延迟，因此不提供未经测量的性能提升比例。

Hermes 编译中存在 RN 运行时全局变量的未声明警告，编译器退出码为 0。它不表示原生运行已经通过。

源码包只包含工程、业务源码、锁文件及业务字节码；不包含 node_modules、华为 SDK、私钥、签名证书或可安装包。构建方法见 README.md。
