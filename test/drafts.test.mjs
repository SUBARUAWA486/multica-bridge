import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { previewDraft, createDraft, draftPolicy } from '../src/drafts.mjs';
import { prepareTask, taskOptions } from '../src/tasks.mjs';
import { ensureProfiles } from '../src/profiles.mjs';

function fixture(t) {
  const c = { stateDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-draft-')), serverUrl: 'http://fixture', workspaceSlug: 'fixture', workspaceId: 'ws', draftTask: { labelNames: ['Draft', 'Product-未分类'] } };
  t.after(() => fs.rmSync(c.stateDir, { recursive: true, force: true })); ensureProfiles(c);
  const calls = [], data = {
    '/api/me': { id: 'self', name: 'Self' }, '/api/issue-statuses': [{ key: 'backlog', name: 'Backlog' }, { key: 'todo', name: 'Todo' }],
    '/api/labels?resource_type=issue': [{ id: 'draft', name: 'Draft' }, { id: 'other', name: 'Product-未分类' }, { id: 'feature', name: 'Feature' }],
    '/api/projects': [{ id: 'project', title: 'Project' }], '/api/projects/project': { id: 'project', title: 'Project' }, '/api/workspaces/ws/members': [{ user_id: 'self', name: 'Self' }, { user_id: 'specified', name: 'Specified' }]
  };
  const api = { async request(method, url, body) {
    calls.push({ method, url, body });
    if (method === 'GET' && url in data) return data[url];
    if (method === 'POST' && url === '/api/issues') return { id: 'created', identifier: 'TEST-1', ...body, labels: body.label_ids.map(id => ({ id })) };
    throw new Error(`Unexpected ${method} ${url}`);
  } };
  return { c, api, calls, data };
}
const input = { key: 'draft-example', title: 'Research request', summary: 'Understand the requirement.', notes: '暂无' };
test('preview is local; confirmed creation submits precisely the preview once without sessions or agents', async t => {
  const { c, api, calls } = fixture(t);
  const preview = await previewDraft(c, input, api);
  assert.equal(calls.some(call => call.method !== 'GET'), false);
  assert.deepEqual(preview.issue, { title: input.title, description: '## 摘要\nUnderstand the requirement.\n\n## 备注\n暂无', status: 'backlog', priority: 'low', assignee_type: 'member', assignee_id: 'self', label_ids: ['draft', 'other'] });
  assert.equal(preview.display.project, null);
  await assert.rejects(createDraft(c, { key: input.key, preview_id: preview.preview_id }, api), /confirmation/);
  const args = { key: input.key, preview_id: preview.preview_id, confirmed: true };
  const result = await createDraft(c, args, api);
  await createDraft(c, args, api);
  assert.equal(result.initialization.status, 'confirmed');
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(calls.at(-1).url, '/api/issues');
  assert.equal(calls.at(-1).body.project_id, null);
  await assert.rejects(previewDraft(c, input, api), /already used/);
});
test('explicit choices and configurable defaults resolve real options; old previews cannot create changed content', async t => {
  const { c, api } = fixture(t);
  c.draftTask = { status: 'todo', priority: 'low', labelNames: ['Feature'] };
  const first = await previewDraft(c, input, api);
  assert.equal(first.issue.status, 'todo'); assert.deepEqual(first.issue.label_ids, ['feature']);
  const second = await previewDraft(c, { ...input, assignee_id: 'specified', project_id: 'project', priority: 'high', label_ids: [], status: 'backlog', notes: 'Reference supplied by user.' }, api);
  assert.equal(second.issue.assignee_id, 'specified'); assert.equal(second.issue.project_id, 'project');
  assert.equal(second.issue.priority, 'high'); assert.equal(second.issue.status, 'backlog'); assert.deepEqual(second.issue.label_ids, []);
  await assert.rejects(createDraft(c, { key: input.key, preview_id: first.preview_id, confirmed: true }, api), /Preview changed/);
  assert.equal((await createDraft(c, { key: input.key, preview_id: second.preview_id, confirmed: true }, api)).attributes.assignee_id, 'specified');
});
test('missing, ambiguous and incomplete options fail before saving or sending a task', async t => {
  const { c, api, data, calls } = fixture(t);
  data['/api/labels?resource_type=issue'] = [];
  const missing = await previewDraft(c, input, api);
  assert.equal(missing.status, 'needs_labels'); assert.deepEqual(missing.missing_labels, ['Draft', 'Product-未分类']);
  assert.equal(missing.preview_id, undefined);
  data['/api/labels?resource_type=issue'] = [{ id: 'a', name: 'Draft' }, { id: 'b', name: 'Draft' }, { id: 'other', name: 'Product-未分类' }];
  await assert.rejects(previewDraft(c, input, api), /resolve uniquely/);
  data['/api/labels?resource_type=issue'] = { labels: [], has_more: true };
  await assert.rejects(previewDraft(c, input, api), /Incomplete labels/);
  assert.equal(calls.some(call => call.method === 'POST'), false);
  assert.throws(() => draftPolicy({ draftTask: { priority: 'invalid' } }), /priority/);
});
test('uncertain create remains fenced on retry', async t => {
  const { c, api } = fixture(t);
  const preview = await previewDraft(c, input, api);
  let posts = 0;
  const lost = { async request(method, url, body) { if (method === 'POST') { posts++; throw new Error('lost response'); } return api.request(method, url, body); } };
  const args = { key: input.key, preview_id: preview.preview_id, confirmed: true };
  await assert.rejects(createDraft(c, args, lost), /lost response/);
  await assert.rejects(createDraft(c, args, lost), /outcome is unknown/);
  assert.equal(posts, 1);
});

test('failed revision invalidates an old preview and suggests all missing labels without remote writes', async t => {
  const { c, api, calls, data } = fixture(t);
  const old = await previewDraft(c, input, api);
  data['/api/labels?resource_type=issue'] = [];
  assert.equal((await previewDraft(c, { ...input, summary: 'Changed request.' }, api)).status, 'needs_labels');
  await assert.rejects(createDraft(c, { key: input.key, preview_id: old.preview_id, confirmed: true }, api), /preview is missing/);
  assert.equal(calls.some(call => call.method === 'POST'), false);
});
test('draft confirmation cannot reuse a regular task key or silently change workspace/creator', async t => {
  const { c, api, data, calls } = fixture(t);
  const preview = await previewDraft(c, input, api), args = { key: input.key, preview_id: preview.preview_id, confirmed: true };
  await assert.rejects(createDraft({ ...c, workspaceId: 'other' }, args, api), /workspace changed/);
  data['/api/me'] = { id: 'specified' };
  await assert.rejects(createDraft(c, args, api), /creator changed/);
  await prepareTask(c, { key: input.key, issue: { title: 'Regular task' } }, api);
  await assert.rejects(createDraft(c, args, api), /another creation request/);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.throws(() => draftPolicy({ draftTask: [] }), /must be an object/);
  assert.throws(() => draftPolicy({ draftTask: { labelName: 'typo' } }), /Unknown/);
});

test('default draft skips project enumeration; explicit project resolves directly despite pagination', async t => {
  const { c, api, calls, data } = fixture(t);
  data['/api/projects'] = { projects: [], total: 50, has_more: true };
  data['/api/projects/project'] = { id: 'project', title: 'Chosen project' };
  const plain = await previewDraft(c, input, api);
  assert.equal(plain.display.project, null);
  assert.equal(calls.some(call => call.url.startsWith('/api/projects')), false);
  const selected = await previewDraft(c, { ...input, project_id: 'project' }, api);
  assert.equal(selected.issue.project_id, 'project'); assert.equal(selected.display.project, 'Chosen project');
  assert.ok(calls.some(call => call.url === '/api/projects/project'));
  assert.equal(calls.some(call => call.url === '/api/projects'), false);
  data['/api/projects/project'].archived_at = '2026-01-01T00:00:00Z';
  await assert.rejects(previewDraft(c, { ...input, project_id: 'project' }, api), /resolve uniquely/);
});

test('fresh draft creation initializes local metadata only and has no implicit team labels', async t => {
  const { c, api, calls } = fixture(t);
  delete c.draftTask;
  fs.rmSync(path.join(c.stateDir, 'profiles'), { recursive: true });
  const preview = await previewDraft(c, input, api);
  assert.deepEqual(preview.issue.label_ids, []);
  await createDraft(c, { key: input.key, preview_id: preview.preview_id, confirmed: true }, api);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  assert.equal(calls.filter(call => call.method === 'POST')[0].url, '/api/issues');
  assert.equal(fs.existsSync(path.join(c.stateDir, 'daemon.lock')), false);
  assert.equal(fs.existsSync(path.join(c.stateDir, 'bindings')), false);
});

test('draft notes must be explicit and nonempty; failed edit invalidates old confirmation', async t => {
  const { c, api, calls } = fixture(t);
  const old = await previewDraft(c, input, api);
  for (const notes of [undefined, '', '   ']) await assert.rejects(previewDraft(c, { ...input, notes }, api), /notes are required/);
  await assert.rejects(createDraft(c, { key: input.key, preview_id: old.preview_id, confirmed: true }, api), /preview is missing/);
  assert.equal(calls.some(call => call.method === 'POST'), false);
});

test('a clear draft retains its marker and replaces the fallback with multiple products in one confirmed preview', async t => {
  const { c, api, data, calls } = fixture(t);
  data['/api/labels?resource_type=issue'] = [
    { id: 'draft', name: 'Draft' }, { id: 'alpha', name: 'Product-Alpha' }, { id: 'beta', name: 'Product-Beta' }
  ];
  // A missing other fallback must not block an explicit, supported product selection.
  const preview = await previewDraft(c, { ...input, project_id: 'project', label_ids: ['draft', 'alpha', 'beta'] }, api);
  assert.equal(preview.issue.priority, 'low');
  assert.equal(preview.display.project, 'Project');
  assert.deepEqual(preview.display.labels, ['Draft', 'Product-Alpha', 'Product-Beta']);
  assert.equal(calls.every(call => call.method === 'GET'), true);
  await createDraft(c, { key: input.key, preview_id: preview.preview_id, confirmed: true }, api);
  const posts = calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].body.project_id, 'project');
  assert.deepEqual(posts[0].body.label_ids, ['draft', 'alpha', 'beta']);
});

test('explicit deployment priority survives the lower generic default and user choice can override it', async t => {
  const { c, api } = fixture(t);
  c.draftTask.priority = 'medium';
  assert.equal((await previewDraft(c, input, api)).issue.priority, 'medium');
  assert.equal((await previewDraft(c, { ...input, priority: 'low' }, api)).issue.priority, 'low');
});

test('Fix and Feature drafts initialize four sections from resolved labels without another lookup', async t => {
  const { c, api, data, calls } = fixture(t);
  const route = '/api/labels?resource_type=issue';
  data[route].push({ id: 'fix', name: 'fix' });
  const first = await previewDraft(c, { ...input, label_ids: ['feature'] }, api);
  assert.match(first.issue.description, /## 背景\n暂无\n\n## 方案\n暂无\n\n## 备注\n暂无$/);
  assert.equal(calls.filter(x => x.url === route).length, 1);
  const next = await previewDraft(c, { ...input, label_ids: ['fix'], background: '数据丢失', plan: '增加重试' }, api);
  assert.match(next.issue.description, /## 背景\n数据丢失\n\n## 方案\n增加重试/);
  await createDraft(c, { key: input.key, preview_id: next.preview_id, confirmed: true }, api);
  assert.equal(calls.at(-1).body.description, next.issue.description);
});

test('label discovery and preview agree across default, replacement and disabled templates', async t => {
  const { c, api, data } = fixture(t);
  const route = '/api/labels?resource_type=issue';
  data[route].push({ id: 'fix', name: 'BugFix' }, { id: 'repair', name: 'Repair-Work' });
  for (const [taskTemplates, expected] of [[undefined, ['feature', 'fix']], [{ detailedLabels: ['Repair work'] }, ['repair']], [{ detailedLabels: [] }, []]]) {
    c.taskTemplates = taskTemplates;
    const options = await taskOptions(c, 'labels', api);
    assert.deepEqual(options.detailedLabelIds, expected);
    for (const id of ['feature', 'fix', 'repair']) {
      const preview = await previewDraft(c, { ...input, label_ids: ['other', id] }, api);
      assert.equal(preview.issue.description.includes('## 背景\n暂无\n\n## 方案\n暂无'), expected.includes(id));
    }
  }
  await assert.rejects(previewDraft(c, { ...input, label_ids: ['feature'], plan: 'Keep me' }, api), /detailedLabels/);
});
