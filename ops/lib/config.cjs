'use strict';

const path = require('node:path');

function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function boolEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return !['0', 'false', 'off', 'no'].includes(String(raw).trim().toLowerCase());
}

const repoRoot = path.resolve(__dirname, '..', '..');
const projectRoot = path.resolve(env('STOCK_PROJECT_ROOT', repoRoot));
const stateDir = path.resolve(
  env('STOCK_STATE_DIR', path.join(process.env.LOCALAPPDATA || path.join(projectRoot, '.local'), 'StockMonitor'))
);

const config = {
  repoRoot,
  projectRoot,
  stateDir,
  frontendDir: path.join(projectRoot, 'frontend'),
  backendDir: path.join(projectRoot, 'backend'),
  nodeBin: env('STOCK_NODE_BIN', process.execPath),
  pythonBin: env('STOCK_PYTHON_BIN', 'python'),
  publicUrl: env('STOCK_PUBLIC_URL', 'https://stock.qmapi.xyz/login'),
  frontendUrl: env('STOCK_FRONTEND_URL', 'http://127.0.0.1:3000/login'),
  backendUrl: env('STOCK_BACKEND_URL', 'http://127.0.0.1:8000/api/health'),
  cloudflaredConfigDir: env('STOCK_CLOUDFLARED_DIR', path.join(process.env.USERPROFILE || '', '.cloudflared')),
  // Absolute path matters: cloudflared is NOT on PATH on this machine, and
  // spawn() with a bare name fails silently (no 'error' event, no exit).
  cloudflaredBin: env('STOCK_CLOUDFLARED_BIN', 'C:\\Users\\dell\\AppData\\Local\\AiRelayStation\\cloudflared.exe'),
  enabled: boolEnv('STOCK_WATCHDOG_ENABLED', true),
  probe: {
    intervalMs: Number(env('STOCK_PROBE_INTERVAL_MS', '60000')),
    failBeforeRepair: Number(env('STOCK_FAILS_BEFORE_REPAIR', '3')),
    cooldownMs: Number(env('STOCK_REPAIR_COOLDOWN_MS', '300000')),
  },
};

module.exports = { config, env, boolEnv };
