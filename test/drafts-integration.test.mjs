import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ensureProfiles } from '../src/profiles.mjs';
import { writeJson } from '../src/storage.mjs';

test('synthetic development API integration: official MCP preview, confirmation and idempotent create', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-integration-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const self = randomUUID(), draft = randomUUID(), other = randomUUID(), calls = [];
  const repair = randomUUID();
  const agent = { id: randomUUID(), name: 'Reviewer', description: 'Review changes' };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    calls.push({ method: req.method, url: req.url, body });
    assert.equal(req.headers.authorization, 'Bearer fixture-token');
    const routes = {
      '/api/agents': [{ ...agent, description: 'Review changes owner@example.invalid password=FAKE_EXAMPLE_ONLY', instructions: 'private', runtime_config: { model: 'private' }, status: 'idle' }],
      '/api/me': { id: self, name: 'Self' },
      '/api/issue-statuses': [{ id: randomUUID(), key: 'backlog', name: 'Backlog' }],
      '/api/labels?resource_type=issue': [{ id: draft, name: 'Draft' }, { id: other, name: 'Product-未分类' }, { id: repair, name: 'BugFix' }],
      '/api/projects': [], '/api/workspaces/fixture/members': [{ user_id: self, name: 'Self' }]
    };
    let result;
    if (req.method === 'GET' && req.url in routes) result = routes[req.url];
    else if (req.method === 'POST' && req.url === '/api/issues') result = { id: randomUUID(), identifier: 'TEST-1', ...body, labels: body.label_ids.map(id => ({ id })) };
    else { res.writeHead(404); res.end('{}'); return; }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const c = { serverUrl: `http://127.0.0.1:${server.address().port}`, workspaceId: 'fixture', workspaceSlug: 'fixture',
    stateDir: path.join(dir, 'state'), profilePath: path.join(dir, 'profile.json'), codexHome: path.join(dir, 'codex'), draftTask: { labelNames: ['Draft', 'Product-未分类'] }, environment: 'development', clientPresence: { enabled: false } };
  writeJson(c.profilePath, { token: 'fixture-token' }); ensureProfiles(c);
  const config = path.join(dir, 'config.json'); writeJson(config, c);
  const transport = new StdioClientTransport({ command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/mcp.mjs', import.meta.url))],
    env: { ...process.env, MULTICA_BRIDGE_CONFIG: config }, stderr: 'pipe' });
  const client = new Client({ name: 'draft-integration', version: '1' });
  t.after(() => client.close()); await client.connect(transport);
  const statusResult = await client.callTool({ name: 'get_status', arguments: {} });
  assert.equal(statusResult.isError, undefined);
  assert.deepEqual(JSON.parse(statusResult.content[0].text).draftTask, { status: 'backlog', priority: 'low', labelNames: ['Draft', 'Product-未分类'] });
  assert.ok(JSON.parse(statusResult.content[0].text).taskTemplates.detailedLabels.includes('BugFix'));
  const labels = await client.callTool({ name: 'get_task_options', arguments: { kind: 'labels' } });
  assert.deepEqual(JSON.parse(labels.content[0].text).detailedLabelIds, [repair]);
  const previewResult = await client.callTool({ name: 'preview_draft_task', arguments: { key: 'research', title: 'Research', summary: 'Investigate the request.', notes: '暂无' } });
  assert.equal(previewResult.isError, undefined);
  const preview = JSON.parse(previewResult.content[0].text);
  assert.equal(calls.every(call => call.method === 'GET'), true);
  assert.equal(preview.issue.assignee_id, self);
  assert.equal(preview.issue.status, 'backlog'); assert.equal(preview.issue.priority, 'low');
  assert.deepEqual(preview.issue.label_ids, [draft, other]);
  const args = { key: 'research', preview_id: preview.preview_id, confirmed: true };
  for (let n = 0; n < 2; n++) {
    const result = await client.callTool({ name: 'create_draft_task', arguments: args });
    assert.equal(result.isError, undefined);
    assert.equal(JSON.parse(result.content[0].text).initialization.status, 'confirmed');
  }
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(calls.at(-1).url, '/api/issues');
  assert.equal(calls.at(-1).body.assignee_type, 'member');
  assert.equal(calls.at(-1).body.pr_auto_complete_disabled, true);
  assert.deepEqual(fs.readdirSync(path.join(c.stateDir, 'bindings')), []);
  assert.equal(fs.existsSync(path.join(c.stateDir, 'daemon.lock')), false);

  assert.ok(!calls.some(call => call.url === '/api/agents'));
  const beforeDiscovery = calls.length;
  const result = await client.callTool({ name: 'get_task_options', arguments: { kind: 'agents' } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(JSON.parse(result.content[0].text), { kind: 'agents', items: [{ ...agent, description: 'Review changes [邮箱] password=[REDACTED]' }], has_more: false });
  assert.deepEqual(calls.slice(beforeDiscovery), [{ method: 'GET', url: '/api/agents', body: undefined }]);
});
