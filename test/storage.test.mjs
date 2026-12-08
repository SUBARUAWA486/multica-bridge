import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireLock, retryLockBusy } from '../src/storage.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'shared.lock');
}
test('lock released between exclusive open and PID read can be acquired normally', t => {
  const file = fixture(t); fs.writeFileSync(file, String(process.pid));
  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (name, ...args) {
    if (name === file) { fs.rmSync(file); t.mock.restoreAll(); }
    return read.call(this, name, ...args);
  });
  const release = acquireLock(file);
  assert.equal(Number(fs.readFileSync(file)), process.pid);
  release(); assert.equal(fs.existsSync(file), false);
});
test('initializing locks are retried, corrupt locks are retained, release is idempotent', async t => {
  const file = fixture(t); fs.writeFileSync(file, '');
  assert.throws(() => acquireLock(file), error => error.code === 'BRIDGE_LOCK_BUSY');
  const timer = setTimeout(() => fs.rmSync(file), 30); t.after(() => clearTimeout(timer));
  const first = await retryLockBusy(() => acquireLock(file)); first();
  const second = acquireLock(file); first();
  assert.equal(fs.existsSync(file), true); second();
  fs.writeFileSync(file, 'not-a-pid');
  await assert.rejects(retryLockBusy(() => acquireLock(file)), /Invalid daemon lock/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not-a-pid');
});
