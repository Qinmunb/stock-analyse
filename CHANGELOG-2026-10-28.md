# 2026-10-28 修复说明

本次处理：AI 研判缓存键、行情缺失值契约、自愈脚本可靠性。

## 1. AI 研判缓存

- 键从「日期 + 新闻条数」改为「交易日 + 新闻内容 SHA-256 指纹」。
- `fetch_time`、来源成功数、条目顺序变化不再导致缓存失效。
- 同一天条数不变但内容变化时会正确换键，不再命中旧结论。

实现：`backend/services/news_identity.py`

## 2. 行情数据契约

- 展示字段缺失统一为 `null`，真实 `0` 仍保留为 `0`。
- 新增 `degraded` 与 `missing_fields`，前端显式提示缺失。
- 排序时缺失值排在最后，不伪装成平盘。
- 自选页、指数条、跑马灯、涨跌榜、AI 本地分析均已适配可空值。

实现：`backend/services/market_service.py`、`frontend/src/types/index.ts`

## 3. 自愈脚本

- 脚本从 `%LOCALAPPDATA%` 迁入 `ops/`，可评审、可测试、可版本化。
- 健康检查读取完整响应体，不再只看到 200 状态码就提前断开。
- 故障分类：DNS 抖动等待；TLS 告警；Cloudflare 1033 重启隧道；源站 5xx 重启应用。
- 连续 3 次失败才修复，默认 5 分钟冷却，避免反复拉起。

实现：`ops/`、测试：`ops/tests/`

## 验证

```powershell
# 后端
$env:PYTHONPATH="backend"
python -m unittest discover -s backend/tests -p "test_*.py" -v

# 运维脚本
node --test ops/tests/*.test.cjs

# 前端
cd frontend
npx tsc --noEmit
npm run build
```

## 上线顺序

1. 备份账号库（WAL 模式用 `sqlite3 .backup`）。
2. 重启后端，确认 `/api/market/overview` 返回 `missing_fields`。
3. 重新构建并重启前端。
4. 将启动项切到 `ops/*.vbs`，确认日志写入 `%LOCALAPPDATA%\StockMonitor`。
5. 观察 `resume-guard.log` 是否还有重复修复。

## 4. 三个功能改进

### 盘前作战简报 `/brief`

- 一页汇总指数、市场宽度、情绪、板块、新闻、AI 结论与风险。
- 明确展示数据时间、来源可用数与缺失字段。
- 支持打印 / 存 PDF；打印时自动隐藏导航和操作条。

### 自选预警 `/alerts`

- 默认规则：跌破 5 日线、涨幅 ≥5%、跌幅 ≥5%。
- 支持单票覆盖 5/10 日线、涨跌幅阈值，以及恢复默认。
- 触发结果由当日行情 + 腾讯日 K 实时计算，不保存历史价格。
- 自选上限 200 只；单次最多为前 60 只计算日 K，超出部分明确提示。

### 收盘复盘 `/review`

- 汇总自选上涨/下跌、触发预警数量、K 线缺失数量。
- 逐只列出当日涨跌、触发原因与复盘备注。
- 自动生成明日观察清单，并提示行情降级对结论可信度的影响。

新增 API：`GET/PATCH /api/watchlist/alerts`

### 数据迁移

- 预警规则表 `user_alert_rules` 采用 `CREATE TABLE IF NOT EXISTS` 惰性迁移，
  老账号库下次启动时自动创建，无需手工执行 SQL。
- 自选上限 200 只；超限的加入请求返回 `warning`，不会删除已有自选。
