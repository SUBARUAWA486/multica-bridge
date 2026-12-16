import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ensureProfiles } from '../src/profiles.mjs';
import { writeJson, readJson } from '../src/storage.mjs';

const pause = () => new Promise(resolve => setTimeout(resolve, 20));
test('synthetic Antigravity hooks → MCP → independent daemon → development API, including pause/resume', { timeout: 15000 }, async t => {
  const root = fileURLToPath(new URL('..', import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-integration-'));
  const id = randomUUID(), owner = randomUUID(), runtime = randomUUID(), issue = randomUUID();
  const agents = [], tasks = [], comments = [], sessions = [], requests = [], outputs = [];
  let labels = [], daemonPid, client, server;
  t.after(async () => {
    try {
      if (daemonPid) {
        try { process.kill(daemonPid, 'SIGTERM'); } catch {}
        for (let n = 0; n < 100 && readJson(path.join(dir, 'state', 'health.json'), {}).running; n++) await pause();
        if (readJson(path.join(dir, 'state', 'health.json'), {}).running) try { process.kill(daemonPid, 'SIGKILL'); } catch {}
      }
      await client?.close(); if (server?.listening) await new Promise(resolve => server.close(resolve));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined, url = req.url;
      requests.push({ method: req.method, url, body });
      assert.equal(req.headers.authorization, 'Bearer fixture-token');
      let result;
      if (url === '/api/me') result = { id: owner, name: 'Self' };
      else if (url === '/api/issue-statuses') result = [{ key: 'backlog', name: 'Backlog' }];
      else if (url === '/api/labels?resource_type=issue') result = labels;
      else if (url === '/api/projects') result = [];
      else if (/\/api\/workspaces\/[^/]+\/members$/.test(url)) result = [{ user_id: owner, name: 'Self' }];
      else if (url === '/api/issues' && req.method === 'POST') result = { id: issue, identifier: 'TEST-1', ...body, labels: body.label_ids.map(id => ({ id })) };
      else if (url === `/api/issues/${issue}`) result = { id: issue, parent_issue_id: null };
      else if (url === '/api/daemon/register') result = { runtimes: [{ id: runtime }] };
      else if (['/api/daemon/heartbeat', '/api/daemon/deregister'].includes(url)) result = {};
      else if (url === '/api/agents') {
        if (req.method === 'POST') { result = { id: randomUUID(), ...body }; agents.push(result); } else result = agents;
      }
      else if (/^\/api\/agents\/[^/?]+$/.test(url) && req.method === 'PUT') result = {};
      else if (url === '/api/chat/sessions' && req.method === 'POST') { result = { id: randomUUID(), ...body }; sessions.push(result); }
      else if (url.endsWith('/comments')) { if (req.method === 'POST') { result = { id: randomUUID(), ...body }; comments.push(result); } else result = comments; }
      else if (/\/api\/chat\/sessions\/[^/]+\/messages$/.test(url)) {
        let task = tasks.find(task => task.submission_id === body.submission_id);
        if (!task) { task = { id: randomUUID(), status: 'pending', submission_id: body.submission_id }; tasks.push(task); }
        result = { task_id: task.id };
      }
      else if (/\/api\/agents\/[^/]+\/tasks\?/.test(url)) result = tasks;
      else if (url.endsWith('/claim')) { const task = tasks.find(task => task.status === 'pending'); if (task) task.status = 'dispatched'; result = { task }; }
      else {
        const task = tasks.find(task => url.startsWith(`/api/daemon/tasks/${task.id}/`));
        if (task && url.endsWith('/start')) { task.status = 'running'; result = {}; }
        else if (task && url.endsWith('/messages')) result = {};
        else if (task && url.endsWith('/complete')) { task.status = 'completed'; outputs.push(body.output); result = {}; }
        else throw new Error(`Unexpected ${req.method} ${url}`);
      }
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
    } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const c = { serverUrl: `http://127.0.0.1:${server.address().port}`, workspaceId: randomUUID(), workspaceSlug: 'fixture',
    stateDir: path.join(dir, 'state'), profilePath: path.join(dir, 'profile.json'), sourceClient: 'antigravity', antigravityHome: path.join(dir, 'antigravity'),
    draftTask: { labelNames: ['Draft', 'Product-未分类'] }, environment: 'development', pollMs: 20, toolPayloads: true, clientPresence: { enabled: false }, retryLimit: 3 };
  const logs = path.join(c.antigravityHome, 'brain', id, '.system_generated', 'logs'); fs.mkdirSync(logs, { recursive: true });
  const transcriptPath = path.join(logs, 'transcript_full.jsonl'); fs.writeFileSync(transcriptPath, '');
  writeJson(c.profilePath, { token: 'fixture-token' }); ensureProfiles(c);
  const config = path.join(dir, 'config.json'); writeJson(config, c);
  const hook = (hookEventName, fields = {}) => JSON.parse(execFileSync(process.execPath, [path.join(root, 'scripts/antigravity-hook.mjs'), config],
    { input: JSON.stringify({ conversationId: id, cwd: dir, transcriptPath, hookEventName, modelName: 'fixture-model', ...fields }), encoding: 'utf8' }));
  assert.ok(hook('SessionStart').injectSteps[0].systemMessage.systemMessage.includes(id));
  const raw = text => fs.appendFileSync(transcriptPath, JSON.stringify({ type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: new Date().toISOString(), content: text, thinking: 'PRIVATE_REASONING' }) + '\n');
  client = new Client({ name: 'antigravity-synthetic', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/mcp.mjs')], env: { ...process.env, MULTICA_BRIDGE_CONFIG: config }, stderr: 'pipe' }));
  async function call(name, args) { const result = await client.callTool({ name, arguments: args }); assert.equal(result.isError, undefined, JSON.stringify(result)); return JSON.parse(result.content[0].text); }
  const args = { key: 'research', title: 'Research', summary: 'Understand a request.', notes: '暂无' };
  assert.deepEqual((await call('preview_draft_task', args)).missing_labels, ['Draft', 'Product-未分类']);
  assert.equal(requests.some(req => req.method === 'POST'), false);
  labels = [{ id: randomUUID(), name: 'Draft' }, { id: randomUUID(), name: 'Product-未分类' }];
  const preview = await call('preview_draft_task', args);
  await call('create_draft_task', { key: args.key, preview_id: preview.preview_id, confirmed: true });
  const connected = await call('connect_current', { thread_id: id, key: args.key });
  daemonPid = readJson(path.join(c.stateDir, 'health.json')).pid;
  assert.equal(connected.status, 'confirmed'); assert.equal(connected.result.titleAction.prefix, 'M-');
  assert.equal(connected.result.titleAction.client, 'antigravity');
  assert.equal(connected.result.titleAction.tool, undefined);
  assert.match(connected.result.titleAction.guidance, /Antigravity/);
  hook('PreInvocation', { invocationNum: 0, lastUserInput: 'PRIVATE_PROMPT' });
  hook('PreToolUse', { stepIdx: 2, toolCall: { id: 'background', name: 'run_command', args: { CommandLine: 'pwd' } } });
  hook('PostToolUse', { stepIdx: 2, toolCall: { id: 'background' } });
  raw('public one'); hook('PostInvocation'); hook('Stop', { fullyIdle: false });
  for (let n = 0; n < 5; n++) await pause();
  assert.equal(outputs.length, 0, 'non-idle Stop must not complete the mirror run');
  fs.appendFileSync(transcriptPath, JSON.stringify({ type: 'GENERIC', source: 'MODEL', status: 'DONE', step_index: 2,
    created_at: new Date().toISOString(), content: 'late background tool result' }) + '\n');
  hook('PostInvocation', { invocationNum: 1 }); hook('Stop', { fullyIdle: true });
  for (let n = 0; n < 100 && outputs.length < 1; n++) await pause(); assert.deepEqual(outputs, ['public one']);
  assert.ok(JSON.stringify(requests).includes('late background tool result'));
  assert.equal((await call('pause_sync', { thread_id: id })).status, 'confirmed');
  raw('PRIVATE_PAUSED'); hook('Stop');
  const resumed = await call('resume_sync', { thread_id: id }); assert.equal(resumed.result.sessionId, connected.result.sessionId);
  hook('PreInvocation', { invocationNum: 0 }); raw('public two'); hook('Stop', { fullyIdle: true });
  for (let n = 0; n < 100 && outputs.length < 2; n++) await pause(); assert.deepEqual(outputs, ['public one', 'public two']);
  assert.equal(sessions.length, 1); assert.equal(JSON.stringify(requests).includes('PRIVATE_'), false);
  assert.ok(agents[0].name.startsWith('Antigravity'));
  assert.equal((await call('get_sync_status', { thread_id: id })).turns, 2);
});
