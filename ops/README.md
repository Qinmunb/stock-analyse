# 运维守护脚本

这些脚本原先散落在 `%LOCALAPPDATA%\StockMonitor`，现在纳入仓库，便于评审、测试和迁移。日志和锁文件仍放在 `%LOCALAPPDATA%\StockMonitor`，避免与项目目录混在一起。

## 组成

| 文件 | 作用 |
|---|---|
| `stock-supervisor.cjs` | 拉起并监控 Next.js(3000) 与 FastAPI(8000) |
| `tunnel-watchdog.cjs` | 监控 `cloudflared` 进程与公网可达性 |
| `resume-guard.cjs` | 睡眠唤醒后的兜底自愈 |
| `lib/health.cjs` | 读取完整响应体并分类故障（网络 / TLS / 隧道 / 源站） |
| `lib/config.cjs` | 路径与探针参数统一配置 |
| `StockMonitor.vbs` | 开机启动包装器（无窗口） |
| `TunnelWatchdog.vbs` | 隧道守护启动包装器 |
| `ResumeGuard.vbs` | 兜底自愈启动包装器 |

## 关键行为

- **不再只看端口**：健康检查请求 `/login` 与 `/api/health`，并校验响应内容。
- **区分故障类型**：DNS 抖动只等待；Cloudflare 1033 只重启隧道；源站 5xx 才重启应用。
- **修复冷却**：默认 5 分钟内最多修复一次，避免“检查失败 → 重启 → 再失败”的抖动。
- **完整读取响应体**：不会在读到 200 状态码后就提前销毁连接。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `STOCK_PROJECT_ROOT` | 仓库根目录 | 项目路径 |
| `STOCK_STATE_DIR` | `%LOCALAPPDATA%\StockMonitor` | 日志与锁 |
| `STOCK_PUBLIC_URL` | `https://stock.qmapi.xyz/login` | 公网探针 |
| `STOCK_FAILS_BEFORE_REPAIR` | `3` | 连续失败几次才修复 |
| `STOCK_REPAIR_COOLDOWN_MS` | `300000` | 修复冷却 |
| `STOCK_WATCHDOG_ENABLED` | `1` | 设为 `0` 可停用 |

## 测试

```powershell
node --test ops/tests/*.test.cjs
```

## 迁移说明

旧启动项仍指向 `%LOCALAPPDATA%\StockMonitor\*.vbs`。仓库内已提供 `ops/*.vbs` 包装器；把开始菜单启动项改为指向它们即可。也可以直接运行：

```powershell
node ops/stock-supervisor.cjs
node ops/tunnel-watchdog.cjs
node ops/resume-guard.cjs
```
