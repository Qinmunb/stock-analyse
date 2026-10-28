#!/usr/bin/env node
'use strict';

/**
 * Cloudflare tunnel watchdog.
 *
 * A tunnel process may stay alive while the public hostname does not work.
 * This watchdog therefore checks both:
 *   1. cloudflared process liveness;
 *   2. the public URL is actually serving the login page (not CF 1033).
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const { config } = require('./lib/config.cjs');
const { acquirePortLock } = require('./lib/ports.cjs');
const { probePublic } = require('./lib/health.cjs');
const { createLogger } = require('./lib/log.cjs');

const LOG = path.join(config.stateDir, 'tunnel-watchdog.log');
const note = createLogger('cf-watch', LOG);
const LOCK_PORT = 9351;

const CHECK_EVERY = 30000;
const BACKOFF_MIN = 5000;
const BACKOFF_MAX = 45000;
const REPAIR_COOLDOWN_MS = 5 * 60 * 1000;

let backoff = BACKOFF_MIN;
let launching = false;
let lastAlive = false;
let lastRepairAt = 0;

function tunnelAlive() {
  return new Promise((resolve) => {
    const ps = spawn('C:\\Windows\\System32\\tasklist.exe', ['/FI', 'IMAGENAME eq cloudflared.exe', '/NH'], {
      windowsHide: true,
    });
    let out = '';
    ps.stdout.on('data', (chunk) => {
      out += chunk.toString();
    });
    ps.stderr.on('data', (chunk) => {
      out += chunk.toString();
    });
    ps.on('close', () => resolve(/cloudflared\.exe/i.test(out)));
    ps.on('error', () => resolve(false));
  });
}

function startTunnel() {
  if (launching) return;
  const now = Date.now();
  if (now - lastRepairAt < REPAIR_COOLDOWN_MS) {
    note(`start skipped: cooldown ${Math.ceil((REPAIR_COOLDOWN_MS - (now - lastRepairAt)) / 1000)}s remaining`);
    return;
  }

  launching = true;
  lastRepairAt = now;
  note('starting cloudflared (http2)');

  const cloudflared = process.env.STOCK_CLOUDFLARED_BIN || 'cloudflared';
  const args = ['tunnel', '--config', path.join(config.cloudflaredConfigDir, 'config.yml'), 'run', 'relay'];
  const ps = spawn(cloudflared, args, {
    cwd: config.cloudflaredConfigDir,
    windowsHide: true,
    detached: true,
    stdio: 'ignore',
  });
  ps.on('error', (error) => {
    note(`launch failed: ${error.message}`);
  });
  ps.on('exit', () => {
    launching = false;
  });
  ps.unref();
}

async function tick() {
  const alive = await tunnelAlive();
  if (alive) {
    if (!lastAlive) note('tunnel is back UP');
    lastAlive = true;
    backoff = BACKOFF_MIN;
    return;
  }

  if (lastAlive) note('tunnel process went DOWN');
  lastAlive = false;
  note(`restarting cloudflared in ${backoff}ms`);
  setTimeout(startTunnel, backoff);
  backoff = Math.min(backoff * 2, BACKOFF_MAX);
}

async function publicTick() {
  const result = await probePublic(config.publicUrl, 20000);
  if (result.kind === 'ok') return;
  note(`public check failed kind=${result.kind} detail=${result.detail}`);
  if (result.kind === 'tunnel') {
    startTunnel();
  }
}

async function main() {
  if (!config.enabled) {
    note('watchdog disabled via STOCK_WATCHDOG_ENABLED');
    return;
  }

  const lock = await acquirePortLock(LOCK_PORT);
  if (!lock.ok) {
    note('another watchdog holds the lock, exiting');
    return;
  }

  note('watchdog start');
  lastAlive = await tunnelAlive();
  if (lastAlive) note('tunnel already running');
  else startTunnel();

  setInterval(() => {
    tick().catch((error) => note(`tick error: ${error && error.message ? error.message : error}`));
  }, CHECK_EVERY);

  setInterval(() => {
    publicTick().catch((error) => note(`public tick error: ${error && error.message ? error.message : error}`));
  }, 60000);
}

main().catch((error) => {
  note(`fatal: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
