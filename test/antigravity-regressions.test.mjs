import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { captureAntigravity, captureAntigravityWhenReady, antigravityBoundary } from '../src/antigravity.mjs';
import { ClientLifecycle } from '../src/client-lifecycle.mjs';
import { acquireLock, readJson, writeJson } from '../src/storage.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-regression-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = randomUUID(), c = { sourceClient: 'antigravity', stateDir: path.join(dir, 'state'), antigravityHome: path.join(dir, 'home'),
    serverUrl: 'http://fixture', workspaceId: 'fixture', workspaceSlug: 'fixture', profilePath: path.join(dir, 'unused-profile'), toolPayloads: true };
  const logs = path.join(c.antigravityHome, 'brain', id, '.system_generated', 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const transcriptPath = path.join(logs, 'transcript.jsonl'); fs.writeFileSync(transcriptPath, '');
  const input = { conversationId: id, cwd: dir, transcriptPath };
  const hook = (hookEventName, extra = {}) => captureAntigravity(c, { ...input, hookEventName, ...extra });
  hook('SessionStart');
  writeJson(path.join(c.stateDir, 'bindings', id + '.json'), { id, client: 'antigravity', enabled: true, paused: false, source: path.join(c.stateDir, 'antigravity', id + '.jsonl'), inode: fs.statSync(path.join(c.stateDir, 'antigravity', id + '.jsonl')).ino, offset: 0, pending: [], windowStartedAt: new Date(0).toISOString() });
  antigravityBoundary(c, { id, client: 'antigravity' });
  const events = () => fs.readFileSync(path.join(c.stateDir, 'antigravity', id + '.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line).payload);
  const row = value => fs.appendFileSync(transcriptPath, JSON.stringify({ created_at: new Date().toISOString(), source: 'MODEL', ...value }) + '\n');
  return { c, id, dir, input, hook, events, row };
}

test('command hook waits for another process holding the capture lock and retains the tool call', async t => {
  const f = fixture(t), config = path.join(f.dir, 'config.json'); writeJson(config, f.c);
  const lock = path.join(f.c.stateDir, 'antigravity', f.id + '.lock');
  const release = acquireLock(lock); t.after(release);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/antigravity-hook.mjs', import.meta.url)), config], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  child.stdin.end(JSON.stringify({ ...f.input, hookEventName: 'PreToolUse', stepIdx: 4, toolCall: { id: 'contended', name: 'run_command', args: { CommandLine: 'pwd' } } }));
  const timer = setTimeout(release, 300); t.after(() => clearTimeout(timer));
  assert.equal(await closed, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), { decision: 'allow' });
  assert.ok(f.events().some(event => event.kind === 'tool_use' && event.callId === 'contended'));
});

test('non-idle Stop keeps the turn and late background result until the final idle Stop', t => {
  const f = fixture(t);
  f.hook('PreInvocation', { invocationNum: 0 });
  f.hook('PreToolUse', { stepIdx: 2, toolCall: { id: 'background', name: 'run_command', args: {} } });
  f.hook('PostToolUse', { stepIdx: 2, toolCall: { id: 'background' } });
  const turnId = f.events()[0].turnId;
  f.hook('Stop', { fullyIdle: false });
  assert.equal(f.events().filter(event => event.kind === 'end').length, 0);
  assert.equal(f.events().filter(event => event.kind === 'tool_result').length, 0);
  assert.equal(readJson(path.join(f.c.stateDir, 'antigravity', f.id + '.json')).turnId, turnId);
  f.row({ type: 'GENERIC', status: 'DONE', step_index: 2, content: 'late background result' });
  f.hook('PostInvocation', { invocationNum: 1 });
  f.row({ type: 'PLANNER_RESPONSE', status: 'DONE', content: 'All work ready.' });
  f.hook('Stop', { fullyIdle: true }); f.hook('Stop', { fullyIdle: true });
  const results = f.events().filter(event => event.kind === 'tool_result');
  assert.equal(results.length, 1); assert.equal(results[0].output, 'late background result');
  assert.equal(results[0].turnId, turnId);
  assert.equal(f.events().filter(event => event.kind === 'end').length, 1);
});

test('capture retry is bounded and does not swallow invalid hook input', async t => {
  const f = fixture(t);
  const release = acquireLock(path.join(f.c.stateDir, 'antigravity', f.id + '.lock'));
  try {
    await assert.rejects(captureAntigravityWhenReady(f.c, { ...f.input, hookEventName: 'PostInvocation' }, 25), error => error.code === 'BRIDGE_LOCK_BUSY');
    await assert.rejects(captureAntigravityWhenReady(f.c, { ...f.input, hookEventName: 'Unknown' }), /Unsupported/);
  } finally { release(); }
});

test('application reopen defers a busy boundary and resumes without a permanent pause', t => {
  const f = fixture(t), file = path.join(f.c.stateDir, 'bindings', f.id + '.json');
  const engine = { registry: { data: {}, save() {} }, save(b) { writeJson(file, b); } };
  const lifecycle = new ClientLifecycle(f.c, engine);
  lifecycle.state = { closed: true }; writeJson(lifecycle.file, lifecycle.state);
  const release = acquireLock(path.join(f.c.stateDir, 'antigravity', f.id + '.lock'));
  try {
    assert.equal(lifecycle.resume(), false);
    assert.equal(readJson(file).paused, false);
    assert.equal(readJson(lifecycle.file).closed, true);
  } finally { release(); }
  assert.equal(lifecycle.resume(), true);
  assert.equal(readJson(file).paused, false);
  assert.equal(readJson(lifecycle.file).closed, false);
});

test('capture failure reports diagnostics but leaves the host tool policy unchanged', async t => {
  const f = fixture(t);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/antigravity-hook.mjs', import.meta.url)), path.join(f.dir, 'missing-config.json')], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  child.stdin.end(JSON.stringify({ ...f.input, hookEventName: 'PreToolUse', stepIdx: 4, toolCall: { id: 'safe', name: 'run_command', args: {} } }));
  assert.equal(await closed, 0); assert.deepEqual(JSON.parse(stdout), { decision: 'allow' });
  assert.match(stderr, /capture skipped/);
});
