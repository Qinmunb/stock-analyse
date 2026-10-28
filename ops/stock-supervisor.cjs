#!/usr/bin/env node
'use strict';

/**
 * Frontend + backend supervisor.
 *
 * It intentionally treats “process exists” and “service is healthy” as two
 * different states. Port-open alone can be a half-started Next.js process,
 * so HTTP endpoints are checked before killing anything.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { config } = require('./lib/config.cjs');
const { acquirePortLock, portOpen } = require('./lib/ports.cjs');
const { probeBackend, probeFrontend } = require('./lib/health.cjs');
const { createLogger } = require('./lib/log.cjs');

const note = createLogger('stock-sup', path.join(config.stateDir, 'supervisor.log'));
const LOCK_PORT = 9350;
const PROBE_EVERY = 30_000;
const FAILS_BEFORE_RESTART = 3;
const GRACE_MS = 45_000;
const RESTART_DELAY = 3_000;
const MAX_BACKOFF = 60_000;
const MAX_LOG = 4 * 1024 * 1024;

function rotate(file) {
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG) {
      fs.renameSync(file, `${file}.1`);
    }
  } catch {
    /* missing file is fine */
  }
}

class Service {
  constructor({ name, port, probe, cmd, args, cwd, logName }) {
    this.name = name;
    this.port = port;
    this.probe = probe;
    this.cmd = cmd;
    this.args = args;
    this.cwd = cwd;
    this.outLog = path.join(config.stateDir, `${logName}.out.log`);
    this.errLog = path.join(config.stateDir, `${logName}.err.log`);
    this.child = null;
    this.fails = 0;
    this.backoff = RESTART_DELAY;
    this.startedAt = 0;
    this.stopping = false;
    this.restartTimer = null;
  }

  async healthy() {
    const portUp = await portOpen(this.port);
    if (!portUp) return { ok: false, detail: 'port closed' };
    const result = await this.probe();
    return { ok: result.kind === 'ok', detail: `${result.kind}: ${result.detail}` };
  }

  spawnIt() {
    if (this.stopping) return;
    rotate(this.outLog);
    rotate(this.errLog);
    const out = fs.openSync(this.outLog, 'a');
    const err = fs.openSync(this.errLog, 'a');
    this.child = spawn(this.cmd, this.args, {
      cwd: this.cwd,
      detached: false,
      windowsHide: true,
      stdio: ['ignore', out, err],
    });

    this.child.on('exit', (code, signal) => {
      if (this.stopping) return;
      note(`${this.name} exited code=${code} signal=${signal}; scheduling restart`);
      this.child = null;
      this.scheduleRestart();
    });

    this.startedAt = Date.now();
    this.fails = 0;
    note(`${this.name} started pid=${this.child.pid}`);
  }

  scheduleRestart() {
    if (this.stopping || this.restartTimer) return;
    const wait = this.backoff;
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF);
    note(`${this.name} restart in ${Math.round(wait / 1000)}s`);
    this.restartTimer = setTimeout(async () => {
      this.restartTimer = null;
      if (this.stopping) return;
      if (await portOpen(this.port)) {
        note(`${this.name} port ${this.port} is owned by another instance; monitoring only`);
        return;
      }
      this.spawnIt();
    }, wait);
  }

  async ensure() {
    const healthy = await this.healthy();
    if (healthy.ok) {
      this.fails = 0;
      this.backoff = RESTART_DELAY;
      return;
    }

    if (Date.now() - this.startedAt < GRACE_MS) {
      note(`${this.name} still warming up (${healthy.detail})`);
      return;
    }

    this.fails += 1;
    note(`${this.name} unhealthy (${this.fails}/${FAILS_BEFORE_RESTART}): ${healthy.detail}`);
    if (this.fails < FAILS_BEFORE_RESTART) return;

    this.fails = 0;
    if (!this.child) {
      if (await portOpen(this.port)) {
        note(`${this.name} external instance is unhealthy; not killing it`);
        return;
      }
      this.spawnIt();
      return;
    }

    note(`${this.name} failed health checks; restarting`);
    this.kill();
    this.scheduleRestart();
  }

  kill() {
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }
}

async function main() {
  if (!config.enabled) {
    note('supervisor disabled via STOCK_WATCHDOG_ENABLED');
    return;
  }

  const lock = await acquirePortLock(LOCK_PORT);
  if (!lock.ok) {
    note('lock port busy; another supervisor is running, exiting');
    return;
  }

  const nextBin = path.join(
    config.frontendDir,
    'node_modules',
    'next',
    'dist',
    'bin',
    'next'
  );

  const backend = new Service({
    name: 'backend(8000)',
    port: 8000,
    probe: () => probeBackend(config.backendUrl),
    cmd: config.pythonBin,
    args: ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', '8000'],
    cwd: config.backendDir,
    logName: 'backend',
  });

  const frontend = new Service({
    name: 'frontend(3000)',
    port: 3000,
    probe: () => probeFrontend(config.frontendUrl),
    cmd: config.nodeBin,
    args: [nextBin, 'start', '-p', '3000'],
    cwd: config.frontendDir,
    logName: 'frontend',
  });

  note(`supervisor start; project=${config.projectRoot}`);
  await backend.ensure();
  await frontend.ensure();

  setInterval(() => {
    backend.ensure().catch((error) => note(`backend ensure error: ${error.message}`));
    frontend.ensure().catch((error) => note(`frontend ensure error: ${error.message}`));
  }, PROBE_EVERY);

  const shutdown = () => {
    note('shutdown signal; stopping children');
    backend.stopping = true;
    frontend.stopping = true;
    if (backend.restartTimer) clearTimeout(backend.restartTimer);
    if (frontend.restartTimer) clearTimeout(frontend.restartTimer);
    backend.kill();
    frontend.kill();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((error) => {
  note(`fatal: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
