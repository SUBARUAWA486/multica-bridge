import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson } from '../src/storage.mjs';

test('synthetic Codex child binding through MCP and independent daemon keeps parent untouched', { timeout: 20000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'child-sync-integration-'));
  const issues = [], agents = [], sessions = [], tasks = [], comments = [], requests = [];
  const owner = randomUUID(), runtime = randomUUID();
  let childProcess;
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined, url = req.url;
      assert.equal(req.headers.authorization, 'Bearer fixture-token');
      requests.push({ method: req.method, url, body });
      let result;
      if (url === '/api/me') result = { id: owner };
      else if (url === '/api/issue-statuses') result = [{ key: 'todo', name: 'Todo' }];
      else if (url === '/api/issues' && req.method === 'POST') {
        result = { id: randomUUID(), identifier: 'TEST-' + (issues.length + 1), ...body, labels: [], revision: 1 };
        issues.push(result);
      } else if (/^\/api\/issues\/[^/]+$/.test(url)) {
        result = issues.find(issue => url === `/api/issues/${issue.id}`);
        assert.ok(result);
        if (req.method === 'PUT') { assert.equal(body.expected_revision, result.revision); Object.assign(result, body, { revision: result.revision + 1 }); }
      } else if (url.endsWith('/children')) result = issues.filter(issue => url === `/api/issues/${issue.parent_issue_id}/children`);
      else if (url.endsWith('/comments')) {
        const issueId = url.split('/')[3];
        if (req.method === 'POST') { result = { id: randomUUID(), ...body, issue_id: issueId }; comments.push(result); }
        else result = comments.filter(comment => comment.issue_id === issueId);
      } else if (url === '/api/daemon/register') result = { runtimes: [{ id: runtime }] };
      else if (['/api/daemon/heartbeat', '/api/daemon/deregister'].includes(url)) result = {};
      else if (url === '/api/agents') {
        if (req.method === 'POST') { result = { id: randomUUID(), ...body }; agents.push(result); } else result = agents;
      } else if (/^\/api\/agents\/[^/]+$/.test(url) && req.method === 'PUT') result = {};
      else if (url === '/api/chat/sessions' && req.method === 'POST') {
        result = { id: randomUUID(), ...body }; sessions.push(result);
      } else if (/^\/api\/chat\/sessions\/[^/]+$/.test(url)) result = sessions.find(session => url.endsWith(session.id));
      else if (/^\/api\/chat\/sessions\/[^/]+\/messages$/.test(url)) {
        const session = sessions.find(session => url === `/api/chat/sessions/${session.id}/messages`);
        assert.ok(session);
        if (req.method === 'POST') {
          let task = tasks.find(task => task.submission_id === body.submission_id);
          if (!task) { task = { id: randomUUID(), submission_id: body.submission_id, status: 'pending', chat_session_id: session.id, agent_id: session.agent_id, rows: [] }; tasks.push(task); }
          result = { task_id: task.id };
        } else result = tasks.filter(task => task.chat_session_id === session.id && task.status === 'completed')
          .flatMap(task => [{ role: 'user', content: '用户消息' }, { role: 'assistant', content: task.output }]);
      } else if (/^\/api\/agents\/[^/]+\/tasks\?/.test(url)) result = tasks.filter(task => url.startsWith(`/api/agents/${task.agent_id}/`));
      else if (url.endsWith('/claim')) { const task = tasks.find(task => task.status === 'pending'); if (task) task.status = 'dispatched'; result = { task }; }
      else if (/^\/api\/tasks\/[^/]+\/messages$/.test(url)) result = tasks.find(task => url === `/api/tasks/${task.id}/messages`)?.rows;
      else {
        const task = tasks.find(task => url.startsWith(`/api/daemon/tasks/${task.id}/`));
        assert.ok(task, `Unexpected ${req.method} ${url}`);
        if (url.endsWith('/start')) { task.status = 'running'; result = {}; }
        else if (url.endsWith('/messages')) { task.rows.push(...body.messages); result = {}; }
        else if (url.endsWith('/complete')) { task.status = 'completed'; task.output = body.output; result = {}; }
        else throw new Error(`Unexpected ${req.method} ${url}`);
      }
      assert.notEqual(result, undefined, `No result for ${url}`);
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
    } catch (error) { res.writeHead(500); res.end(JSON.stringify({ error: error.message })); }
  });
  t.after(async () => {
    if (childProcess && childProcess.exitCode === null) childProcess.kill('SIGTERM');
    const state = path.join(dir, 'run', 'state');
    if (fs.existsSync(state)) {
      fs.writeFileSync(path.join(state, 'stop'), 'stop\n');
      for (let n = 0; n < 100 && fs.existsSync(path.join(state, 'daemon.lock')); n++) await new Promise(resolve => setTimeout(resolve, 20));
    }
    if (server.listening) await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const serverUrl = `http://127.0.0.1:${server.address().port}`, config = path.join(dir, 'base.json');
  const profilePath = path.join(dir, 'profile.json'); writeJson(profilePath, { token: 'fixture-token' });
  writeJson(config, { serverUrl, workspaceId: randomUUID(), workspaceSlug: 'fixture', profilePath,
    stateDir: path.join(dir, 'unused-state'), codexHome: path.join(dir, 'unused-codex'),
    environment: 'development', pollMs: 20, toolPayloads: true });
  childProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../scripts/window-integration.mjs', import.meta.url)), '--development', '--server-confirm', serverUrl],
    { env: { ...process.env, MULTICA_BRIDGE_CONFIG: config, MULTICA_BRIDGE_TEST_DIR: path.join(dir, 'run') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; for (const stream of [childProcess.stdout, childProcess.stderr]) stream.on('data', data => { output += data; });
  const exitCode = await new Promise((resolve, reject) => { childProcess.once('error', reject); childProcess.once('exit', resolve); });
  assert.equal(exitCode, 0, output);
  const report = readJson(path.join(dir, 'run', 'result.json'));
  assert.equal(report.childBindingVerified, true); assert.equal(report.sameChatOnResume, true);
  assert.equal(report.privateWindowsNotSent, true); assert.equal(report.modelInvocations, 0);
  assert.equal(sessions.length, 1); assert.equal(issues.length, 2);
  assert.equal(comments.length, 1); assert.equal(comments[0].issue_id, report.childIssueId);
  assert.ok(comments[0].content.includes(report.sessionId));
  assert.equal(issues.find(issue => issue.id === report.childIssueId).parent_issue_id, report.issueId);
  assert.equal(requests.some(request => request.url === `/api/issues/${report.issueId}` && request.method === 'PUT'), false);
});
