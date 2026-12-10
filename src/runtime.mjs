import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { configPaths, projectDir, configFile } from './config.mjs';
import { acquireLock, readJson, writeJson, retryLockBusy } from './storage.mjs';

// Captured once: an old MCP must not restart a new daemon using stale code.
export const runtimeVersion = readJson(path.join(projectDir, 'package.json')).version;
export function assertCurrentVersion() {
  if (readJson(path.join(projectDir, 'package.json')).version !== runtimeVersion) {
    throw new Error('Bridge files were updated; reconnect MCP before continuing.');
  }
}
function daemonPid(p) {
  let text;
  try { text = fs.readFileSync(p.lock, 'utf8').trim(); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (!text) throw Object.assign(new Error('Daemon is initializing; retry shortly.'), { code: 'BRIDGE_LOCK_BUSY' });
  const pid = Number(text);
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid daemon lock; inspect it before restarting.');
  try { process.kill(pid, 0); return pid; }
  catch (e) { if (e.code === 'ESRCH') return null; throw e; }
}
const sleep = () => new Promise(resolve => setTimeout(resolve, 50));
export async function ensureDaemon(c, startIfMissing = false) {
  assertCurrentVersion();
  const p = configPaths(c), restartFile = path.join(c.stateDir, 'runtime-restart.json');
  // Serializes upgrade/start across MCP clients sharing this state directory.
  const release = await retryLockBusy(() => acquireLock(path.join(c.stateDir, 'runtime.lock')), 30000);
  try {
    assertCurrentVersion();
    let pid = await retryLockBusy(() => daemonPid(p));
    if (!pid && !startIfMissing && !fs.existsSync(restartFile)) return { running: false, version: runtimeVersion };
    let restarted = false;
    if (pid) {
      const health = readJson(p.health, {});
      if (health.running && health.pid === pid && health.control?.version === runtimeVersion) {
        fs.rmSync(restartFile, { force: true });
        return { pid, alreadyRunning: true, version: runtimeVersion };
      }
      // Graceful shutdown only: no signals to a possibly recycled PID and no state deletion.
      // Keep the restart intent until the replacement is verified, including
      // across timeouts or MCP exits. An explicit shutdown cancels it.
      writeJson(restartFile, { version: runtimeVersion });
      fs.writeFileSync(p.stop, 'stop\n', { mode: 0o600 });
      const until = Date.now() + 30000;
      while (await retryLockBusy(() => daemonPid(p))) {
        if (Date.now() >= until) throw new Error('Old Bridge did not stop within 30s; version alignment failed. Retry after it exits.');
        await sleep();
      }
      restarted = true;
    }
    assertCurrentVersion();
    fs.rmSync(p.stop, { force: true });
    const log = fs.openSync(p.log, 'a', 0o600);
    let child;
    try {
      child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(projectDir, 'src/daemon.mjs')], {
        cwd: projectDir, detached: true, stdio: ['ignore', log, log], env: { ...process.env, MULTICA_BRIDGE_CONFIG: configFile } });
    } finally { fs.closeSync(log); }
    let spawnError;
    child.on('error', error => { spawnError = error; }); child.unref();
    const until = Date.now() + 10000;
    for (;;) {
      if (spawnError) throw spawnError;
      const health = readJson(p.health, {});
      if (health.running && health.pid === child.pid && health.control?.version === runtimeVersion) {
        fs.rmSync(restartFile, { force: true });
        return { pid: child.pid, started: true, restarted, version: runtimeVersion };
      }
      if (child.exitCode !== null || child.signalCode || Date.now() >= until) throw new Error('Bridge startup/version verification failed; inspect daemon.log.');
      await sleep();
    }
  } finally { release(); }
}

export async function shutdown(c) {
  const release = await retryLockBusy(() => acquireLock(path.join(c.stateDir, 'runtime.lock')), 30000);
  try {
    fs.rmSync(path.join(c.stateDir, 'runtime-restart.json'), { force: true });
    fs.writeFileSync(configPaths(c).stop, 'stop\n', { mode: 0o600 });
    return { requested: 'shutdown' };
  } finally { release(); }
}
