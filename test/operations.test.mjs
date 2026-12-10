import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Engine } from '../src/engine.mjs';
import { bindingFile, retireBinding } from '../src/bindings.mjs';
import { Operations, submit, submitWhenReady, operation, waitOperation } from '../src/operations.mjs';
import { blocked } from '../src/fences.mjs';
import { ensureProfiles } from '../src/profiles.mjs';
import { readJson, writeJson, acquireLock } from '../src/storage.mjs';
import { taskFile, threadTaskFile } from '../src/tasks.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-operations-')); t.after(() => fs.rmSync(dir, { recursive: true }));
  const home = path.join(dir, 'codex'), sessions = path.join(home, 'sessions'); fs.mkdirSync(sessions, { recursive: true });
  const id = randomUUID(), source = path.join(sessions, 'rollout.jsonl'); fs.writeFileSync(source, '');
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite')); db.exec('CREATE TABLE threads(id TEXT,cwd TEXT,rollout_path TEXT,source TEXT,thread_source TEXT)');
  db.prepare('INSERT INTO threads VALUES(?,?,?,?,?)').run(id, '/ordinary-project', source, 'vscode', 'agent_created_thread'); db.close();
  const c = { stateDir: path.join(dir, 'state'), codexHome: home, workspaceId: 'workspace', workspaceSlug: 'ws', serverUrl: 'http://fixture', retryLimit: 10, toolPayloads: true };
  ensureProfiles(c);
  writeJson(taskFile(c, 'work'), { key: 'work', issueId: 'issue', identifier: 'TEST-1', title: '任务', resources: [], profileKey: 'general', profileVersion: 1 });
  writeJson(path.join(c.stateDir, 'remote-registry.json'), { installationId: 'fixture', registered: true, runtimeId: 'runtime', heartbeatAt: Date.now(), agents: { general: { id: 'agent', projectedVersion: 1 } } });
  const requests = [], tasks = [], comments = [], rows = [], outputs = [], submissions = new Map(); let sessionCount = 0, hold;
  const api = { async request(method, url, body, options = {}) {
    options.beforeSend?.(); requests.push({ method, url, body });
    if (method === 'GET' && url === '/api/issues/issue') return { id: 'issue', parent_issue_id: null };
    if (url.endsWith('/heartbeat')) return {};
    if (url === '/api/chat/sessions') return { id: 'session-' + ++sessionCount };
    if (url === '/api/agents') return [{ id: 'agent' }];
    if (url.endsWith('/comments')) { if (method === 'POST') comments.push({ id: String(comments.length), ...body }); return comments; }
    if (/chat\/sessions\/[^/]+\/messages$/.test(url)) {
      let task = submissions.get(body.submission_id);
      if (!task) { task = { id: 'task-' + (tasks.length + 1), status: 'pending' }; tasks.push(task); submissions.set(body.submission_id, task); }
      return { task_id: task.id };
    }
    if (url.includes('/agents/') && url.includes('/tasks')) return tasks;
    if (url.endsWith('/claim')) { const task = tasks.find(t => t.status === 'pending'); if (task) task.status = 'dispatched'; return { task }; }
    const task = tasks.find(t => url.includes('/tasks/' + t.id + '/'));
    if (url.endsWith('/start')) { task.status = 'running'; return {}; }
    if (url.endsWith('/messages')) {
      if (hold) { const h = hold; hold = null; await h(); }
      rows.push(...body.messages); return {};
    }
    if (url.endsWith('/complete')) { task.status = 'completed'; outputs.push(body.output); return {}; }
    throw new Error('Unexpected ' + method + ' ' + url);
  } };
  const engine = new Engine(c, api); let ops = new Operations(c, engine);
  const load = () => readJson(bindingFile(c, id));
  function append(type, payload, timestamp = new Date().toISOString()) { fs.appendFileSync(source, JSON.stringify({ type, timestamp, payload }) + '\n'); }
  const begin = turn => append('event_msg', { type: 'task_started', turn_id: turn });
  const answer = (text, turn) => append('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', internal_chat_message_metadata_passthrough: { turn_id: turn }, content: [{ type: 'output_text', text }] });
  const end = turn => append('event_msg', { type: 'task_complete', turn_id: turn });
  async function control(action, extra = {}) { const op = submit(c, { thread_id: id, key: action === 'connect' ? 'work' : undefined, action, ...extra }); await ops.tick(); const result = operation(c, op.requestId); assert.equal(result.status, 'confirmed', JSON.stringify(result)); return result; }
  async function tick() { const b = load(); b.retryAt = 0; await engine.tick(b); assert.equal(b.lastError, undefined); }
  return { c, id, engine, api, load, append, begin, answer, end, control, tick, rows, requests, outputs, tasks,
    get sessions() { return sessionCount; }, hold(fn) { hold = fn; }, restart() { ops = new Operations(c, engine); }, pump: () => ops.tick() };
}
test('connect starts at confirmed EOF, pause keeps output local, resume reuses identities without backfill', async t => {
  const f = fixture(t); f.begin('old'); f.answer('PRIVATE_HISTORY', 'old');
  const connected = await f.control('connect'); assert.equal(connected.result.generation, 1); assert.equal(f.sessions, 1);
  assert.equal(connected.result.titleAction.prefix, 'M-'); assert.equal(connected.result.titleAction.threadId, f.id);
  f.answer('published one', 'old'); f.end('old'); await f.tick();
  const paused = await f.control('pause', { expected_generation: 1 }); assert.equal(paused.result.localStopped, true);
  f.begin('private'); f.answer('PRIVATE_DURING_PAUSE', 'private'); f.end('private'); await f.tick();
  const resumed = await f.control('resume', { expected_generation: 2 }); assert.equal(resumed.result.sessionId, connected.result.sessionId);
  f.begin('public'); f.answer('published two', 'public'); f.end('public'); await f.tick();
  assert.equal(f.sessions, 1); assert.equal(f.tasks.length, 2);
  assert.deepEqual(f.outputs, ['published one', 'published two']);
  assert.equal(JSON.stringify(f.requests).includes('PRIVATE_'), false);
  assert.ok(f.requests.filter(r => /chat\/sessions\/.*\/messages/.test(r.url)).every(r => r.body.content === '用户消息'));
});
test('old bindings are retired, never executed, and retain their historical remote IDs', async t => {
  const f = fixture(t); await f.control('connect'); const b = f.load();
  delete b.protocol; b.pending = [{ kind: 'assistant', text: 'OLD_UNSENT_CONTENT' }];
  b.nextProfile = { key: 'unused' }; b.instructionsLoadedVersion = 1;
  assert.equal(retireBinding(f.c, b), true); assert.equal(b.enabled, false); assert.equal(b.protocol, 'retired');
  assert.equal(b.remote.sessionId, 'session-1'); assert.equal(b.pending.length, 0); assert.equal(b.nextProfile, undefined);
  const count = f.requests.length; await f.engine.tick(b); assert.equal(f.requests.length, count);
});
test('pause ACK waits for an in-flight write and blocks the remaining queued output', async t => {
  const f = fixture(t); f.begin('turn'); await f.control('connect');
  f.answer('already in flight', 'turn'); f.answer('PRIVATE_PENDING', 'turn');
  let started, release; const inFlight = new Promise(r => { started = r; }), done = new Promise(r => { release = r; });
  f.hold(async () => { started(); await done; });
  const tick = f.tick(); await inFlight;
  const op = submit(f.c, { thread_id: f.id, action: 'pause' });
  assert.equal(blocked(f.c, f.id), true); assert.equal((await waitOperation(f.c, op.requestId, 5)).status, 'pending');
  release(); await tick; await f.pump();
  assert.equal(operation(f.c, op.requestId).status, 'confirmed');
  assert.equal(JSON.stringify(f.requests).includes('PRIVATE_PENDING'), false);
  const count = f.requests.length; f.answer('PRIVATE_AFTER_ACK', 'turn'); await f.tick(); assert.equal(f.requests.length, count);
});
test('operation IDs are idempotent, stale generations fail, and pause survives a restart', async t => {
  const f = fixture(t); f.begin('turn'); const id = randomUUID();
  const args = { thread_id: f.id, action: 'connect', key: 'work', request_id: id, expected_generation: 0 };
  submit(f.c, args); submit(f.c, args); await f.pump(); assert.equal(f.sessions, 1);
  assert.throws(() => submit(f.c, { ...args, action: 'resume' }), /already used/);
  assert.throws(() => submit(f.c, { thread_id: f.id, action: 'pause', expected_generation: 0 }), /generation changed/);
  const pause = submit(f.c, { thread_id: f.id, action: 'pause' }); f.restart(); await f.pump();
  assert.equal(operation(f.c, pause.requestId).result.localStopped, true);
  assert.equal(blocked(f.c, f.id), false); assert.equal(f.load().enabled, false);
});
test('the daemon cannot acknowledge an operation while its publishing lock is held', async t => {
  const f = fixture(t), op = submit(f.c, { thread_id: f.id, action: 'connect', key: 'work' });
  const release = acquireLock(path.join(f.c.stateDir, 'operation-queue.lock'));
  try { await f.pump(); assert.equal(operation(f.c, op.requestId).status, 'pending'); assert.equal(blocked(f.c, f.id), true); }
  finally { release(); }
  await f.pump(); assert.equal(operation(f.c, op.requestId).status, 'confirmed'); assert.equal(blocked(f.c, f.id), false);
});
test('late tool results and bridge control tool payloads do not cross a resume boundary', async t => {
  const f = fixture(t); f.begin('turn'); await f.control('connect');
  f.append('response_item', { type: 'function_call', name: 'business', call_id: 'late', arguments: '{}' }); await f.tick();
  await f.control('pause'); await f.control('resume');
  f.append('response_item', { type: 'function_call_output', call_id: 'late', output: 'PRIVATE_LATE_OUTPUT' });
  f.append('response_item', { type: 'function_call', name: 'exec', call_id: 'local', arguments: JSON.stringify({ code: 'mcp__multica_bridge__get_task_context()' }) });
  f.append('response_item', { type: 'function_call_output', call_id: 'local', output: 'PRIVATE_LOCAL_RESOURCE' });
  f.answer('safe reply', 'turn'); f.end('turn'); await f.tick();
  assert.equal(JSON.stringify(f.requests).includes('PRIVATE_'), false); assert.ok(f.outputs.includes('safe reply'));
});
test('a later pause supersedes a connecting operation that is waiting for Multica', async t => {
  const f = fixture(t); const original = f.api.request.bind(f.api);
  f.api.request = async (method, url, body, options) => { if (url === '/api/chat/sessions') throw Object.assign(new Error('closed'), { suspended: true }); return original(method, url, body, options); };
  const connect = submit(f.c, { thread_id: f.id, action: 'connect', key: 'work' }); await f.pump();
  assert.equal(operation(f.c, connect.requestId).status, 'pending');
  const pause = submit(f.c, { thread_id: f.id, action: 'pause' }); await f.pump();
  assert.equal(operation(f.c, connect.requestId).status, 'superseded'); assert.equal(operation(f.c, pause.requestId).result.localStopped, true);
});

test('a new child chat syncs only to its child while the parent chat keeps its own target', async t => {
  const f = fixture(t), original = f.api.request.bind(f.api);
  const parent = await f.control('connect');
  const child = { ...readJson(taskFile(f.c, 'work')), key: 'child', issueId: 'child-issue', identifier: 'TEST-C', parentIssueId: 'issue', parentKey: 'work', publishResults: true };
  writeJson(taskFile(f.c, 'child'), child);
  f.api.request = async (method, url, ...args) => url === '/api/issues/child-issue'
    ? { id: 'child-issue', parent_issue_id: 'issue' } : original(method, url, ...args);
  const childId = randomUUID(), source = path.join(f.c.codexHome, 'sessions', 'child.jsonl');
  fs.writeFileSync(source, '');
  const db = new DatabaseSync(path.join(f.c.codexHome, 'state_5.sqlite'));
  db.prepare('INSERT INTO threads VALUES(?,?,?,?,?)').run(childId, '/ordinary-project', source, 'vscode', 'agent_created_thread'); db.close();
  const op = submit(f.c, { action: 'connect', thread_id: childId, key: 'child' }); await f.pump();
  const connected = operation(f.c, op.requestId);
  assert.equal(connected.status, 'confirmed'); assert.equal(connected.result.task.issueId, child.issueId);
  assert.equal(connected.result.task.syncTarget, 'self');
  assert.notEqual(connected.result.sessionId, parent.result.sessionId);
  assert.equal(readJson(threadTaskFile(f.c, f.id)).key, 'work');
  assert.equal(readJson(threadTaskFile(f.c, childId)).key, 'child');
  // Neither an active nor a paused parent chat may be silently redirected.
  assert.throws(() => submit(f.c, { action: 'connect', thread_id: f.id, key: 'child' }), /another task/);
  await f.control('pause');
  assert.throws(() => submit(f.c, { action: 'connect', thread_id: f.id, key: 'child' }), /another task/);
  const append = payload => fs.appendFileSync(source, JSON.stringify({ timestamp: new Date().toISOString(), ...payload }) + '\n');
  append({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'child-turn' } });
  append({ type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'child answer only' }] } });
  append({ type: 'event_msg', payload: { type: 'task_complete', turn_id: 'child-turn' } });
  await f.engine.tick(readJson(bindingFile(f.c, childId)));
  assert.deepEqual(f.outputs, ['child answer only']);
  const links = f.requests.filter(r => r.method === 'POST' && r.url.endsWith('/comments'));
  assert.equal(links.filter(r => r.url === '/api/issues/issue/comments').length, 1);
  assert.equal(links.filter(r => r.url === '/api/issues/child-issue/comments').length, 2);
  assert.ok(links.filter(r => r.body.content.includes('child answer only')).every(r => r.url === '/api/issues/child-issue/comments'));
  assert.equal(f.load().remote.sessionId, parent.result.sessionId);
});
test('an inaccessible remote target leaves no association and permits selecting an accessible task', async t => {
  const f = fixture(t), original = f.api.request.bind(f.api);
  f.api.request = async (method, url, ...args) => {
    if (url === '/api/issues/issue') throw Object.assign(new Error('Task not found'), { retryable: false });
    if (url === '/api/issues/other-issue') return { id: 'other-issue', parent_issue_id: 'parent-issue' };
    return original(method, url, ...args);
  };
  const rejected = submit(f.c, { thread_id: f.id, action: 'connect', key: 'work' }); await f.pump();
  assert.equal(operation(f.c, rejected.requestId).status, 'failed');
  assert.equal(fs.existsSync(threadTaskFile(f.c, f.id)), false);
  assert.equal(f.load().enabled, false); assert.equal(f.sessions, 0);
  writeJson(taskFile(f.c, 'child'), { ...readJson(taskFile(f.c, 'work')), key: 'child', issueId: 'other-issue' });
  const connected = await f.control('connect', { key: 'child' });
  assert.equal(connected.result.task.issueId, 'other-issue');
  assert.equal(readJson(threadTaskFile(f.c, f.id)).key, 'child'); assert.equal(f.sessions, 1);
});
test('a child resumes its own Chat without private backfill even after parentage changes', async t => {
  const f = fixture(t), task = readJson(taskFile(f.c, 'work')), original = f.api.request.bind(f.api);
  writeJson(taskFile(f.c, 'work'), { ...task, parentIssueId: 'parent-issue' });
  let parentId = 'parent-issue';
  f.api.request = async (method, url, ...args) => url === '/api/issues/issue'
    ? { id: 'issue', parent_issue_id: parentId } : original(method, url, ...args);
  const connected = await f.control('connect'); await f.control('pause');
  f.begin('private'); f.answer('PRIVATE_CHILD_PAUSED', 'private'); f.end('private');
  parentId = 'other-parent';
  const resumed = await f.control('resume');
  assert.equal(resumed.result.sessionId, connected.result.sessionId);
  assert.equal(resumed.result.task.issueId, task.issueId);
  f.begin('public'); f.answer('child after resume', 'public'); f.end('public'); await f.tick();
  assert.equal(f.sessions, 1); assert.deepEqual(f.outputs, ['child after resume']);
  assert.equal(JSON.stringify(f.requests).includes('PRIVATE_CHILD_PAUSED'), false);
});
test('a pending target validation can still be paused without committing an association', async t => {
  const f = fixture(t), original = f.api.request.bind(f.api);
  f.api.request = async (method, url, ...args) => { if (url === '/api/issues/issue') throw Object.assign(new Error('Multica closed'), { suspended: true }); return original(method, url, ...args); };
  const connect = submit(f.c, { thread_id: f.id, action: 'connect', key: 'work' }); await f.pump();
  assert.equal(operation(f.c, connect.requestId).status, 'pending');
  assert.equal(f.load().enabled, false); assert.equal(fs.existsSync(threadTaskFile(f.c, f.id)), false);
  const pause = submit(f.c, { thread_id: f.id, action: 'pause' }); await f.pump();
  assert.equal(operation(f.c, connect.requestId).status, 'superseded'); assert.equal(operation(f.c, pause.requestId).status, 'confirmed');
  assert.equal(f.sessions, 0);
});

async function antigravityFixture(t) {
  const { captureAntigravity } = await import('../src/antigravity.mjs');
  const f = fixture(t); f.c.sourceClient = 'antigravity'; f.c.antigravityHome = path.join(f.c.codexHome, 'antigravity');
  const logs = path.join(f.c.antigravityHome, 'brain', f.id, '.system_generated', 'logs'); fs.mkdirSync(logs, { recursive: true });
  const transcriptPath = path.join(logs, 'transcript.jsonl'); fs.writeFileSync(transcriptPath, '');
  const hook = (hookEventName, extra = {}) => captureAntigravity(f.c, { conversationId: f.id, transcriptPath, cwd: '/ordinary-project', modelName: 'fixture-model', hookEventName, ...extra });
  const raw = (row) => fs.appendFileSync(transcriptPath, JSON.stringify({ created_at: new Date().toISOString(), ...row }) + '\n');
  hook('SessionStart');
  return { ...f, get sessions() { return f.sessions; }, hook, raw, transcriptPath };
}
test('Antigravity capture shares confirmed windows, tool correlation and original Chat across pause/resume', async t => {
  const f = await antigravityFixture(t);
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'PRIVATE_HISTORY', thinking: 'PRIVATE_REASONING' });
  const connected = await f.control('connect');
  assert.equal(connected.result.client, 'antigravity'); assert.equal(connected.result.titleAction.prefix, 'M-');
  assert.equal(connected.result.titleAction.client, 'antigravity');
  assert.equal(connected.result.titleAction.tool, undefined);
  assert.match(connected.result.titleAction.guidance, /Antigravity/);
  f.hook('PreInvocation', { invocationNum: 0, lastUserInput: 'PRIVATE_PROMPT' });
  f.hook('PreToolUse', { stepIdx: 2, toolCall: { id: 'tool-1', name: 'run_command', args: { CommandLine: 'pwd' } } });
  f.raw({ type: 'GENERIC', source: 'MODEL', status: 'DONE', step_index: 2, content: 'public tool result' });
  f.hook('PostToolUse', { stepIdx: 2, toolCall: { id: 'tool-1', name: 'run_command' } });
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'public answer one', thinking: 'PRIVATE_REASONING' });
  f.hook('PostInvocation'); f.hook('Stop', { fullyIdle: true }); await f.tick();
  await f.control('pause');
  f.hook('PreInvocation', { invocationNum: 0 });
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'PRIVATE_PAUSED' }); f.hook('Stop');
  const resumed = await f.control('resume'); assert.equal(resumed.result.sessionId, connected.result.sessionId);
  f.hook('PreInvocation', { invocationNum: 0 });
  f.hook('PreToolUse', { stepIdx: 9, toolCall: { id: 'control', name: 'call_mcp_tool', args: { ServerName: 'multica-bridge', ToolName: 'get_status', Arguments: { text: 'PRIVATE_CONTROL' } } } });
  f.hook('PostToolUse', { stepIdx: 9, toolCall: { id: 'control' } });
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'public answer two' });
  f.hook('Stop', { fullyIdle: true }); await f.tick();
  assert.deepEqual(f.outputs, ['public answer one', 'public answer two']); assert.equal(f.sessions, 1);
  assert.ok(f.rows.some(row => row.call_id === 'tool-1' && row.output === 'public tool result'));
  assert.equal(JSON.stringify(f.requests).includes('PRIVATE_'), false);
});
test('Antigravity rejects foreign paths and subagents; unbound hooks never parse transcript contents', async t => {
  const { captureAntigravity } = await import('../src/antigravity.mjs');
  const f = await antigravityFixture(t);
  fs.writeFileSync(f.transcriptPath, 'PRIVATE_NOT_JSON\n');
  assert.doesNotThrow(() => f.hook('PostInvocation'));
  assert.throws(() => f.hook('SessionStart', { parentConversationId: randomUUID() }), /subagent/);
  assert.throws(() => f.hook('SessionStart', { transcriptPath: path.join(f.c.antigravityHome, 'other.jsonl') }), /outside/);
  assert.equal(fs.readFileSync(path.join(f.c.stateDir, 'antigravity', f.id + '.jsonl'), 'utf8'), '');
  await f.control('connect');
  f.hook('PreInvocation', { invocationNum: 0 });
  fs.writeFileSync(f.transcriptPath, '');
  assert.throws(() => f.hook('PostInvocation'), /Source changed or truncated/);
  assert.throws(() => captureAntigravity({ ...f.c, sourceClient: 'codex' }, {}), /requires an Antigravity/);
});
test('Antigravity late private records and orphaned tool completions are dropped after resume', async t => {
  const f = await antigravityFixture(t);
  await f.control('connect'); f.hook('PreInvocation', { invocationNum: 0 });
  f.hook('PreToolUse', { stepIdx: 4, toolCall: { id: 'private-call', name: 'run_command', args: {} } });
  await f.control('pause'); await f.control('resume');
  f.raw({ created_at: '2000-01-01T00:00:00Z', type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'PRIVATE_LATE' });
  f.raw({ type: 'GENERIC', source: 'MODEL', status: 'DONE', step_index: 4, content: 'PRIVATE_ORPHAN_RESULT' });
  f.hook('PostToolUse', { stepIdx: 4, toolCall: { id: 'private-call', name: 'run_command' } });
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'public resumed answer' });
  f.hook('Stop'); await f.tick();
  assert.deepEqual(f.outputs, ['public resumed answer']); assert.equal(JSON.stringify(f.requests).includes('PRIVATE_'), false);
});

test('Antigravity event journal repairs a partial committed append exactly once after hook restart', async t => {
  const f = await antigravityFixture(t); await f.control('connect');
  const file = path.join(f.c.stateDir, 'antigravity', f.id + '.json'), journal = path.join(f.c.stateDir, 'antigravity', f.id + '.jsonl');
  const state = readJson(file), data = JSON.stringify({ type: 'antigravity_event', timestamp: new Date().toISOString(), payload: { kind: 'begin', turnId: 'recovered' } }) + '\n';
  const offset = fs.statSync(journal).size;
  state.append = { offset, data }; writeJson(file, state);
  fs.appendFileSync(journal, data.slice(0, 37));
  f.hook('PostInvocation'); f.hook('PostInvocation');
  assert.equal(fs.readFileSync(journal, 'utf8').slice(offset), data);
  assert.equal(readJson(file).append, undefined);
});
test('Antigravity drains large transcripts before Stop and preserves tool failures without a result row', async t => {
  const f = await antigravityFixture(t); await f.control('connect');
  f.hook('PreInvocation', { invocationNum: 0 });
  f.hook('PreToolUse', { stepIdx: 2, toolCall: { id: 'failed', name: 'run_command', args: {} } });
  f.hook('PostToolUse', { stepIdx: 2, toolCall: { id: 'failed' }, error: 'command failed' });
  const ignored = JSON.stringify({ type: 'SYSTEM', content: 'x'.repeat(8192) }) + '\n';
  fs.appendFileSync(f.transcriptPath, ignored.repeat(300));
  f.raw({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', content: 'answer after large log' });
  f.hook('Stop'); await f.tick();
  assert.deepEqual(f.outputs, ['answer after large log']);
  assert.ok(f.rows.some(row => row.call_id === 'failed' && row.output?.includes('工具执行失败：command failed')));
});

test('MCP submission waits asynchronously for daemon queue contention and preserves validation failures', async t => {
  const f = fixture(t);
  const release = acquireLock(path.join(f.c.stateDir, 'operation-queue.lock'));
  const timer = setTimeout(release, 40); t.after(() => { clearTimeout(timer); release(); });
  const op = await submitWhenReady(f.c, { thread_id: f.id, key: 'work', action: 'connect' });
  await f.pump(); assert.equal(operation(f.c, op.requestId).status, 'confirmed');
  await assert.rejects(submitWhenReady(f.c, { thread_id: f.id, action: 'invalid' }), /Unknown sync operation/);
  const held = acquireLock(path.join(f.c.stateDir, 'operation-queue.lock'));
  try { await assert.rejects(submitWhenReady(f.c, { thread_id: f.id, action: 'pause' }, 25), error => error.code === 'BRIDGE_LOCK_BUSY'); }
  finally { held(); }
});
