import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { readJson, writeJson, acquireLock, retryLockBusy } from './storage.mjs';
import { publicText, publicValue } from './privacy.mjs';
import { blocked } from './fences.mjs';

// Antigravity transcript layout/event names are an adapter contract, not user policy.
const LOG_PARTS = ['.system_generated', 'logs'];
const TRANSCRIPTS = new Set(['transcript.jsonl', 'transcript_full.jsonl']);
const HOOK_EVENTS = new Set(['SessionStart', 'PreInvocation', 'PostInvocation', 'PreToolUse', 'PostToolUse', 'Stop']);
const MAX_RECORD_BYTES = 2 * 1024 * 1024;

const uuid = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
function files(c, id) {
  if (!uuid(id)) throw new Error('Invalid Antigravity conversation ID.');
  const dir = path.join(c.stateDir, 'antigravity');
  return { state: path.join(dir, id + '.json'), source: path.join(dir, id + '.jsonl'), lock: path.join(dir, id + '.lock') };
}
function transcript(c, id, input) {
  if (!path.isAbsolute(input)) throw new Error('Antigravity transcriptPath must be absolute.');
  const root = fs.realpathSync(c.antigravityHome), name = path.basename(input);
  const relative = path.join('brain', id, ...LOG_PARTS);
  const canonical = path.join(root, relative, name);
  const allowedParents = [path.join(path.resolve(c.antigravityHome), relative), path.join(root, relative)];
  if (!allowedParents.includes(path.dirname(input)) || !TRANSCRIPTS.has(name)) throw new Error('Antigravity transcript is outside the selected conversation.');
  if (fs.existsSync(input) && fs.realpathSync(input) !== canonical) throw new Error('Antigravity transcript symlinks are not supported.');
  return canonical;
}
function statTranscript(c, s) {
  transcript(c, s.id, s.transcriptPath);
  try { return fs.statSync(s.transcriptPath); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function cursor(c, s) {
  const stat = statTranscript(c, s);
  s.offset = stat?.size ?? 0; s.inode = stat?.ino ?? null;
  s.discardPartial = false;
  if (stat?.size) {
    const fd = fs.openSync(s.transcriptPath, 'r');
    try { const b = Buffer.alloc(1); fs.readSync(fd, b, 0, 1, stat.size - 1); s.discardPartial = b[0] !== 10; } finally { fs.closeSync(fd); }
  }
}
// A recoverable local append: retries finish the saved batch rather than appending it twice.
function flush(file, s, source) {
  if (!s.append) return;
  const { offset, data } = s.append, stat = fs.statSync(source);
  const expected = Buffer.from(data), written = stat.size - offset;
  if (written < 0 || written > expected.length) throw new Error('Antigravity event journal changed; explicit recovery required.');
  const fd = fs.openSync(source, 'r'), actual = Buffer.alloc(written);
  try { fs.readSync(fd, actual, 0, actual.length, offset); } finally { fs.closeSync(fd); }
  if (!actual.equals(expected.subarray(0, written))) throw new Error('Antigravity event journal changed; explicit recovery required.');
  if (written < expected.length) fs.appendFileSync(source, expected.subarray(written));
  delete s.append; writeJson(file, s);
}
export function antigravityMetadata(c, id) {
  const f = files(c, id), s = readJson(f.state, null);
  if (!s) throw new Error('Antigravity session is not registered. Install the hook and trigger it in the current chat first.');
  transcript(c, id, s.transcriptPath);
  return { threadId: id, cwd: s.cwd, source: f.source, client: 'antigravity' };
}
// Called at confirmed connect/resume and Multica reopen, under the same lock as capture.
export function antigravityBoundary(c, b) {
  if (b.client !== 'antigravity') return;
  const f = files(c, b.id), release = acquireLock(f.lock);
  try {
    const s = readJson(f.state); flush(f.state, s, f.source); cursor(c, s);
    s.windowAt = new Date().toISOString(); s.calls = {}; s.turnId = null;
    writeJson(f.state, s);
  } finally { release(); }
}
function readResponses(c, s, emit) {
  const stat = statTranscript(c, s);
  if (!stat) return;
  if ((s.inode !== null && s.inode !== stat.ino) || stat.size < s.offset) throw new Error('Source changed or truncated; explicit Antigravity recovery required.');
  s.inode = stat.ino;
  const length = Math.min(stat.size - s.offset, MAX_RECORD_BYTES);
  if (!length) return;
  const fd = fs.openSync(s.transcriptPath, 'r'), data = Buffer.alloc(length);
  try { fs.readSync(fd, data, 0, length, s.offset); } finally { fs.closeSync(fd); }
  const last = data.lastIndexOf(10);
  if (last < 0) { if (length === MAX_RECORD_BYTES) throw new Error('Antigravity record exceeds 2 MiB.'); return; }
  const start = s.discardPartial ? data.indexOf(10) + 1 : 0;
  for (const line of data.subarray(start, last).toString('utf8').split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    // Creation times are conservative: never admit a late flush from a private window.
    if (!Number.isFinite(Date.parse(row.created_at)) || Date.parse(row.created_at) < Date.parse(s.windowAt)) continue;
    if (row.type === 'PLANNER_RESPONSE' && row.source === 'MODEL' && row.status === 'DONE' && typeof row.content === 'string' && row.content.trim()) {
      emit('assistant', { text: publicText(row.content, c), final: !row.tool_calls?.length });
    }
    if (row.type === 'GENERIC' && row.source === 'MODEL' && ['DONE', 'ERROR'].includes(row.status)) {
      const call = s.calls[String(row.step_index)];
      if (call && !call.result && !call.local) {
        emit('tool_result', { callId: call.id, output: c.toolPayloads ? publicText(String(row.content ?? row.error ?? ''), c).slice(0, 60000) : '工具执行完成；输出原文未启用同步', truncated: !c.toolPayloads || String(row.content ?? '').length > 60000 });
        call.result = true;
      }
    }
  }
  s.offset += last + 1; s.discardPartial = false;
  return stat.size > s.offset;
}
export function captureAntigravity(c, input) {
  if (c.sourceClient !== 'antigravity') throw new Error('The hook requires an Antigravity bridge configuration and isolated stateDir.');
  if (!HOOK_EVENTS.has(input.hookEventName)) throw new Error('Unsupported Antigravity hook event.');
  const id = input.conversationId, f = files(c, id), release = acquireLock(f.lock);
  try {
    if (input.parentConversationId || input.rootConversationId && input.rootConversationId !== id) throw new Error('Antigravity subagent conversations cannot be mirrored.');
    const sourcePath = transcript(c, id, input.transcriptPath);
    const s = readJson(f.state, { id, cwd: input.cwd ?? '', transcriptPath: sourcePath, offset: 0, inode: null, calls: {} });
    if (s.transcriptPath !== sourcePath || s.cwd !== (input.cwd ?? '')) throw new Error('Antigravity session metadata changed; explicit recovery required.');
    fs.closeSync(fs.openSync(f.source, 'a', 0o600)); flush(f.state, s, f.source);
    const binding = readJson(path.join(c.stateDir, 'bindings', id + '.json'), null);
    const lifecycle = readJson(path.join(c.stateDir, 'client-lifecycle.json'), {});
    const admitted = binding?.client === 'antigravity' && binding.enabled && !binding.paused && !blocked(c, id) && !lifecycle.closed;
    if (!admitted) { cursor(c, s); s.turnId = null; s.calls = {}; writeJson(f.state, s); return {}; }
    const events = [], at = new Date().toISOString();
    s.windowAt ??= binding.windowStartedAt;
    const event = (kind, fields = {}) => {
      if (!s.turnId && !['begin', 'end'].includes(kind)) begin();
      events.push({ type: 'antigravity_event', timestamp: at, payload: { kind, turnId: s.turnId, ...fields } });
    };
    const begin = () => { s.turnId = randomUUID(); event('begin'); event('configuration', { model: input.modelName ?? '' }); event('user', { text: '用户消息' }); };
    if (input.hookEventName === 'PreInvocation' && input.invocationNum === 0) {
      if (s.turnId) event('end'); s.calls = {}; begin();
    }
    if (input.hookEventName === 'PreToolUse' && input.toolCall?.id && input.toolCall?.name) {
      if (!Number.isInteger(input.stepIdx) || input.stepIdx < 0) throw new Error('Antigravity tool hooks require a valid stepIdx.');
      const call = input.toolCall;
      const local = /multica[-_]bridge|src\/cli\.mjs|antigravity-hook\.mjs/.test(call.name + JSON.stringify(call.args));
      s.calls[String(input.stepIdx)] = { id: call.id, local };
      event('tool_use', { callId: call.id, tool: call.name, localOnly: local, input: c.toolPayloads ? publicValue(call.args ?? {}, c) : { note: '工具参数未启用同步' } });
    }
    while (readResponses(c, s, event)) { /* Drain complete batches before Stop closes the turn. */ }
    if (input.hookEventName === 'PostToolUse' && input.toolCall?.id) {
      const call = s.calls[String(input.stepIdx)];
      if (call && call.id === input.toolCall.id) { call.completed = true; call.error = input.error ? publicText(input.error, c) : undefined; }
    }
    // Stop can fire while asynchronous tools are still running. Keep their
    // correlation and the current turn until a fully idle stop arrives.
    if (input.hookEventName === 'Stop' && input.fullyIdle !== false) {
      for (const call of Object.values(s.calls)) if (call.completed && !call.result && !call.local) event('tool_result', { callId: call.id, output: call.error ? `工具执行失败：${call.error}` : '工具执行完成；当前记录未提供可关联的输出', truncated: true });
      if (s.turnId) event('end', { interrupted: input.terminationReason === 'USER_CANCELED', error: input.error ? publicText(input.error, c) : undefined });
      s.turnId = null; s.calls = {};
    }
    if (events.length) s.append = { offset: fs.statSync(f.source).size, data: events.map(e => JSON.stringify(e)).join('\n') + '\n' };
    writeJson(f.state, s); flush(f.state, s, f.source);
    return {};
  } finally { release(); }
}
// Hooks execute in independent processes and share this lock with the daemon.
// Wait without blocking the event loop; invalid inputs and other errors fail immediately.
export function captureAntigravityWhenReady(c, input, timeoutMs = 2000) {
  return retryLockBusy(() => captureAntigravity(c, input), timeoutMs);
}

export function convertAntigravityEvent(j, options) {
  if (j.type !== 'antigravity_event' || !j.payload) return null;
  const p = j.payload;
  const allowed = { begin: [], end: ['interrupted', 'error'], configuration: ['model'], user: ['text'], assistant: ['text', 'final'], tool_use: ['callId', 'tool', 'localOnly', 'input'], tool_result: ['callId', 'output', 'truncated'] };
  if (!allowed[p.kind]) return null;
  return { key: createHash('sha256').update(JSON.stringify(j)).digest('hex'), at: j.timestamp, kind: p.kind, turnId: p.turnId,
    ...publicValue(Object.fromEntries(allowed[p.kind].filter(k => p[k] !== undefined).map(k => [k, p[k]])), options, options.resources) };
}
