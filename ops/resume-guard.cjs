#!/usr/bin/env node
'use strict';

/**
 * Resume guard for the stock monitor.
 *
 * Design goals:
 *   - one instance only (port lock);
 *   - probe the public site, not just localhost;
 *   - classify failures before acting: a DNS blip must not restart healthy
 *     services, and a Cloudflare 1033 must restart the tunnel rather than
 *     the app stack;
 *   - restart at most once per cooldown window.
 */

const path = require('node:path');
const { spawn } = require('node:child_process');
const { config } = require('./lib/config.cjs');
const { acquirePortLock, portOpen } = require('./lib/ports.cjs');
const { probeBackend, probeFrontend, probePublic } = require('./lib/health.cjs');
const { createLogger } = require('./lib/log.cjs');

const LOG = path.join(config.stateDir, 'resume-guard.log');
const note = createLogger('resume-guard', LOG);
const LOCK_PORT = 9352;

const REPAIR_COOLDOWN_MS = config.probe.cooldownMs;
const FAIL_BEFORE_REPAIR = config.probe.failBeforeRepair;
const CHECK_EVERY = config.probe.intervalMs;

let consecutiveFailures = 0;
let lastRepairAt = 0;
let repairing = false;
let lastFailureKind = '';

function launch(scriptPath, args = []) {
  const child = spawn(config.nodeBin, [scriptPath, ...args], {
    cwd: config.repoRoot,
    windowsHide: true,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return child.pid;
}

async function repair(kind) {
  if (repairing) return;
  const now = Date.now();
  if (now - lastRepairAt < REPAIR_COOLDOWN_MS) {
    note(`repair skipped: cooldown ${Math.ceil((REPAIR_COOLDOWN_MS - (now - lastRepairAt)) / 1000)}s remaining`);
    return;
  }

  repairing = true;
  lastRepairAt = now;
  try {
    const [frontendUp, backendUp] = await Promise.all([
      portOpen(3000),
      portOpen(8000),
    ]);
    note(`repair kind=${kind} frontend=${frontendUp} backend=${backendUp}`);

    if (kind === 'restart_tunnel') {
      const watchdog = path.join(config.repoRoot, 'ops', 'tunnel-watchdog.cjs');
      note(`relaunch tunnel-watchdog (${watchdog})`);
      launch(watchdog);
      return;
    }

    if (!frontendUp || !backendUp) {
      const supervisor = path.join(config.repoRoot, 'ops', 'stock-supervisor.cjs');
      note(`relaunch stock-supervisor (${supervisor})`);
      launch(supervisor);
      return;
    }

    const backend = await probeBackend(config.backendUrl);
    if (backend.kind !== 'ok') {
      const supervisor = path.join(config.repoRoot, 'ops', 'stock-supervisor.cjs');
      note(`backend unhealthy (${backend.kind}); relaunch stock-supervisor`);
      launch(supervisor);
      return;
    }

    const frontend = await probeFrontend(config.frontendUrl);
    if (frontend.kind !== 'ok') {
      const supervisor = path.join(config.repoRoot, 'ops', 'stock-supervisor.cjs');
      note(`frontend unhealthy (${frontend.kind}); relaunch stock-supervisor`);
      launch(supervisor);
      return;
    }

    note('local services healthy; treating public failure as transient and waiting');
  } catch (error) {
    note(`repair error: ${error && error.message ? error.message : error}`);
  } finally {
    setTimeout(() => {
      repairing = false;
    }, 20000);
  }
}

async function tick() {
  const result = await probePublic(config.publicUrl, 20000);
  if (result.kind === 'ok') {
    if (consecutiveFailures > 0) note('site is back UP');
    consecutiveFailures = 0;
    lastFailureKind = '';
    return;
  }

  consecutiveFailures += 1;
  lastFailureKind = result.kind;
  note(
    `site check FAILED (${consecutiveFailures}/${FAIL_BEFORE_REPAIR}) kind=${result.kind} action=${result.action} detail=${result.detail}`
  );

  if (consecutiveFailures < FAIL_BEFORE_REPAIR) return;
  if (result.action === 'wait') {
    note('failure classified as transient; no repair triggered');
    return;
  }

  consecutiveFailures = 0;
  await repair(result.action);
}

async function main() {
  if (!config.enabled) {
    note('watchdog disabled via STOCK_WATCHDOG_ENABLED');
    return;
  }

  const lock = await acquirePortLock(LOCK_PORT);
  if (!lock.ok) {
    note('another resume guard holds the lock, exiting');
    return;
  }

  note(
    `resume guard start; public=${config.publicUrl} interval=${CHECK_EVERY}ms fails=${FAIL_BEFORE_REPAIR} cooldown=${REPAIR_COOLDOWN_MS}ms`
  );

  await tick();
  setInterval(() => {
    tick().catch((error) => note(`tick error: ${error && error.message ? error.message : error}`));
  }, CHECK_EVERY);
}

main().catch((error) => {
  note(`fatal: ${error && error.stack ? error.stack : error}`);
  process.exit(1);
});
