import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && arguments.length > 1) return fallback; throw e; }
}
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const lockBusy = () => Object.assign(new Error('Bridge lock is busy; retry shortly.'), { code: 'BRIDGE_LOCK_BUSY' });
export function acquireLock(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  for (let n = 0; n < 2; n++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      try { fs.writeSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
      let released = false;
      return () => { if (!released) { released = true; fs.rmSync(file, { force: true }); } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let text;
      try { text = fs.readFileSync(file, 'utf8'); }
      catch (read) { if (read.code === 'ENOENT') continue; throw read; }
      // The owner may not have written its PID yet. Do not delete an unknown lock.
      if (!text.trim()) throw lockBusy();
      const pid = Number(text);
      if (!Number.isInteger(pid) || pid < 1) throw new Error('Invalid daemon lock; inspect it before removing it.');
      try { process.kill(pid, 0); throw lockBusy(); }
      catch (check) { if (check.code !== 'ESRCH') throw check; fs.rmSync(file, { force: true }); }
    }
  }
  throw lockBusy();
}
// Shared bounded wait for local lock contention, never retries API or validation errors.
export async function retryLockBusy(action, timeoutMs = 2000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    try { return await action(); }
    catch (error) {
      if (error.code !== 'BRIDGE_LOCK_BUSY' || Date.now() >= until) throw error;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
}
