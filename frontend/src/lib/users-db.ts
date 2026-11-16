import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";

// 多用户存储（Node runtime，走 node:sqlite，零依赖）。
//
// 为什么单独一个库而不是塞进 Python 后端：
//   认证发生在 proxy 和 API Route 里（Next 进程内），而后端 uvicorn 才是真正
//   跑数据的地方。让 uvicorn 管账号表，就等于让认证反过来依赖它在线 ——
//   后端一挂，全站人谁都登不进来。认证存储必须和认证逻辑在同一进程里。
//
// 为什么放在项目目录外（%LOCALAPPDATA%\StockMonitor\data）：
//   1. 项目在桌面中文路径下，.gitignore 规则容易漏，账号表进 git 就把
//      口令哈希一起提交了 —— 放在项目外根本不会被 git 看见；
//   2. 换机器/重装项目时账号不丢。

const DATA_DIR =
  process.env.STOCK_USERS_DIR || path.join(process.env.LOCALAPPDATA || ".", "StockMonitor", "data");
const DB_FILE = path.join(DATA_DIR, "users.db");

export type Role = "admin" | "user";
export type Status = "active" | "disabled";

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: Role;
  status: Status;
  created_at: number;
  last_login_at: number | null;
}

let _db: DatabaseSync | null = null;

export function db(): DatabaseSync {
  if (_db) return _db;
  mkdirSync(DATA_DIR, { recursive: true });
  const d = new DatabaseSync(DB_FILE);
  d.exec("PRAGMA journal_mode = WAL");
  d.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id           TEXT PRIMARY KEY,
      username     TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role         TEXT NOT NULL DEFAULT 'user',
      status       TEXT NOT NULL DEFAULT 'active',
      created_at   INTEGER NOT NULL,
      last_login_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token      TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

    -- 用户自选股。刻意不加外键：本机免登录访问时 user_id 是占位串 "local"，
    -- 库里并没有这条用户记录，加了 REFERENCES 会直接插入失败。
    -- 账号删除目前没有入口，真要做时在同一处显式清理这张表即可。
    CREATE TABLE IF NOT EXISTS user_watchlist (
      user_id    TEXT NOT NULL,
      code       TEXT NOT NULL,
      name       TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_watchlist_user ON user_watchlist(user_id, sort_order);

    -- 自选预警规则。规则跟着自选走：新增股票无需写库，读取时套用默认值；
    -- 只有用户真正改过某只票的规则，才会有这一行。
    CREATE TABLE IF NOT EXISTS user_alert_rules (
      user_id     TEXT NOT NULL,
      code        TEXT NOT NULL,
      break_ma5   INTEGER NOT NULL DEFAULT 1,
      break_ma10  INTEGER NOT NULL DEFAULT 0,
      rise_pct    REAL DEFAULT 5,
      fall_pct    REAL DEFAULT 5,
      updated_at  INTEGER NOT NULL,
      PRIMARY KEY (user_id, code)
    );

    -- 进度标记（KV）。目前只用于「AI 精选验证失败自动移出自选」：
    -- 记录每个账号处理到哪条验证（evaluated_at），保证同一条验证只删一次，
    -- 用户事后手动加回的票不会被反复删掉。
    CREATE TABLE IF NOT EXISTS app_kv (
      user_id    TEXT NOT NULL,
      key        TEXT NOT NULL,
      value      TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );
  `);
  _db = d;
  return _db;
}
