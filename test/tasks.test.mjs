import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareTask, updateTask, taskContext, postTaskComment, getTask, taskOptions } from '../src/tasks.mjs';
import { ensureProfiles } from '../src/profiles.mjs';
import { publicText, publicValue } from '../src/privacy.mjs';

const reviewed = '## 摘要\n验证任务绑定\n\n```mermaid\nflowchart LR\n聊天 --> 任务\n```\n\n## 备注\n暂无';
function fixture(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multica-task-')); t.after(() => fs.rmSync(stateDir, { recursive: true }));
  const c = { stateDir, serverUrl: 'http://fixture', workspaceSlug: 'fixture', localWorkspaceRoot: '/Users/local/workspace' }; ensureProfiles(c); return c;
}
test('retired handoff fields are rejected rather than generating another execution prompt', async t => {
  const c = fixture(t);
  await assert.rejects(prepareTask(c, { key: 'retired', issue: { title: '诊断' }, brief: { goal: 'long handoff' } }), /Retired task handoff/);
});
test('task preparation is separate from execution input and does not dispatch an agent', async t => {
  const c = fixture(t), calls = [];
  const api = { async request(method, url, body) { if (url === '/api/me') return { id: 'owner' }; calls.push({ method, url, body }); return { id: 'issue', identifier: 'TEST-1', description: reviewed, ...body, labels: (body?.label_ids ?? []).map(id => ({ id })) }; } };
  const args = { key: 'diagnostic', issue: { title: '诊断', description: '验收：测试通过' }, resources: [{ alias: '源码', path: '/Users/local/workspace/repo' }] };
  const first = await prepareTask(c, args, api); await prepareTask(c, args, api);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, '/api/issues');
  assert.equal(calls[0].body.priority, 'low'); assert.equal(first.attributes.priority, 'low');
  assert.equal(calls[0].body.status, 'todo'); assert.equal(calls[0].body.assignee_id, 'owner'); assert.equal(first.initialization.status, 'confirmed');
  assert.equal(calls[0].body.description, args.issue.description); assert.equal(first.firstMessage, undefined);
  assert.equal(JSON.stringify(first).includes('/Users/'), false);
  assert.equal(taskContext(c, args.key).resources[0].path, args.resources[0].path);
  assert.equal(getTask(c, args.key).execution, undefined);
  await updateTask(c, args.key, { status: 'in_review' }, api);
  assert.equal(calls.at(-1).body.suppress_run, true);
  assert.equal(calls.at(-1).body.description, undefined);
});
test('unknown task creation acknowledgement does not create duplicates on retry', async t => {
  const c = fixture(t); let attempts = 0;
  const api = { async request(method, url) { if (url === '/api/me') return { id: 'owner' }; attempts++; throw new Error('lost acknowledgement'); } };
  const args = { key: 'uncertain', issue: { title: 'test' } };
  await assert.rejects(prepareTask(c, args, api), /lost acknowledgement/);
  await assert.rejects(prepareTask(c, args, api), /outcome is unknown/);
  assert.equal(attempts, 1);
});
test('issue association suppresses agent triggers and recovers a committed comment after a lost response', async t => {
  const c = fixture(t), comments = []; let posts = 0;
  const api = { async request(method, url, body) {
    if (url === '/api/agents') return [{ id: 'one' }, { id: 'two' }];
    if (method === 'GET') return comments;
    posts++; assert.deepEqual(body.suppress_agent_ids, ['one', 'two']);
    comments.push({ id: 'comment', ...body }); throw new Error('lost comment response');
  } };
  const task = { issueId: 'issue', resources: [] };
  await assert.rejects(postTaskComment(c, api, task, 'result', 'stable-key'));
  const result = await postTaskComment(c, api, task, 'result', 'stable-key');
  assert.equal(result.id, 'comment'); assert.equal(posts, 1);
});
test('presentation filter hides local paths recursively while retaining URLs and useful relative filenames', () => {
  const c = { localWorkspaceRoot: '/Users/local/workspace' }, resources = [{ alias: '源码', path: '/Users/local/workspace/repo' }];
  const value = publicValue({ cmd: 'cat /Users/local/workspace/repo/src/file.go', out: '/Users/other/private.txt', url: 'https://example.com/docs/test', win: 'C:\\Users\\user\\repo\\main.go' }, c, resources);
  assert.equal(value.cmd, 'cat [源码]/src/file.go'); assert.equal(value.out, '[本地路径]'); assert.equal(value.url, 'https://example.com/docs/test');
  assert.equal(value.win, '[本地路径]');
  assert.equal(publicText('/Users/local/workspace/repository', c, resources), '[本地工作区]/repository');
});

test('creation initializes requested attributes and reports server mismatches without recreating', async t => {
  const c = fixture(t), calls = [];
  const api = { async request(method, url, body) { calls.push(body); return { id: 'issue-2', identifier: 'TEST-2', ...body, labels: body.label_ids.map(id => ({ id })) }; } };
  const issue = { title: '修复', status: 'in_progress', assignee_type: 'member', assignee_id: 'owner', project_id: 'project', priority: 'high', label_ids: ['label'] };
  const result = await prepareTask(c, { key: 'attributes', issue }, api);
  assert.deepEqual(result.attributes, { status: 'in_progress', priority: 'high', assignee_type: 'member', assignee_id: 'owner', project_id: 'project', label_ids: ['label'] });
  const mismatch = { async request(method, url, body) { calls.push(body); return { id: 'issue-3', identifier: 'TEST-3', ...body, status: 'todo' }; } };
  await assert.rejects(prepareTask(c, { key: 'mismatch', issue }, mismatch), /was created.*status/);
  const again = await prepareTask(c, { key: 'mismatch', issue }, mismatch);
  assert.equal(again.issueId, 'issue-3'); assert.equal(again.initialization.status, 'mismatch'); assert.equal(calls.length, 2);
});
test('definite validation rejection can be corrected while uncertain creation remains fenced', async t => {
  const c = fixture(t); let calls = 0;
  const api = { async request(method, url, body) { calls++; if (calls === 1) throw Object.assign(new Error('invalid label_ids'), { status: 400 }); return { id: 'fixed', identifier: 'TEST-4', ...body, labels: [] }; } };
  const args = { key: 'corrected', issue: { title: 'test', assignee_id: 'owner' } };
  await assert.rejects(prepareTask(c, args, api), /invalid label_ids/);
  assert.equal((await prepareTask(c, args, api)).initialization.status, 'confirmed');
  await assert.rejects(prepareTask(c, { key: 'agent', issue: { title: 'test', assignee_type: 'agent' } }, api), /Only human/);
});
test('member options expose user ids without email or other private profile data', async t => {
  const result = await taskOptions(fixture(t), 'members', { async request() { return [{ id: 'membership', user_id: 'user', name: 'Name', email: 'private@example.com', role: 'member' }]; } });
  assert.deepEqual(result.items, [{ user_id: 'user', name: 'Name', role: 'member' }]);
});

test('automatic state choices stop at review; done and other states require a user instruction', async t => {
  const c = fixture(t), calls = [];
  const api = { async request(method, url, body) { calls.push({ method, body }); return { id: 'issue', identifier: 'TEST-5', description: reviewed, ...body, labels: [] }; } };
  await prepareTask(c, { key: 'state', issue: { title: 'test', assignee_id: 'owner' } }, api);
  for (const status of ['in_progress', 'in_review']) await updateTask(c, 'state', { status }, api);
  const count = calls.length;
  for (const status of ['done', 'cancelled', 'blocked', 'todo']) await assert.rejects(updateTask(c, 'state', { status }, api), /explicit user instruction/);
  assert.equal(calls.length, count);
  await updateTask(c, 'state', { status: 'done' }, api, { statusSource: 'user_requested' });
  assert.equal(calls.at(-1).body.status, 'done'); assert.equal(calls.at(-1).body.suppress_run, true);
  await assert.rejects(prepareTask(c, { key: 'auto-done', issue: { title: 'test', status: 'done', assignee_id: 'owner' } }, api), /explicit user instruction/);
});

test('child tasks retain an explicit parent, inherit project only, and remain independently editable', async t => {
  const c = fixture(t), calls = [];
  const parent = { id: 'parent-id', identifier: 'TEST-P', project_id: 'project', parent_issue_id: null };
  const api = { async request(method, url, body) {
    calls.push({method,url,body});
    if (url === '/api/me') return { id: 'owner' };
    if (url === '/api/issues/parent-id') return parent;
    if (method === 'POST') return { id: 'child-id', identifier: 'TEST-C', ...body, labels: body.label_ids.map(id => ({ id })) };
    return { id: 'child-id', parent_issue_id: parent.id, description: reviewed };
  } };
  await prepareTask(c, { key: 'parent', issue_id: parent.id }, api);
  const child = await prepareTask(c, { key: 'child', parent_key: 'parent', issue: { title: '子任务', description: '## 摘要\n处理一个部分', label_ids: ['chosen-label'] } }, api);
  assert.equal(child.parentKey, 'parent'); assert.equal(child.parentIssueId, parent.id); assert.equal(child.syncTarget, 'self');
  assert.equal(child.attributes.project_id, parent.project_id); assert.equal(child.initialization.status, 'confirmed');
  const post = calls.find(c => c.method === 'POST');
  assert.equal(post.body.parent_issue_id, parent.id); assert.equal(post.body.assignee_type, 'member');
  assert.deepEqual(post.body.label_ids, ['chosen-label']); assert.equal(post.body.priority, 'low');
  await updateTask(c, 'child', { status: 'in_review' }, api);
  assert.equal(calls.at(-1).url, '/api/issues/child-id'); assert.equal(calls.at(-1).body.suppress_run, true);
  const count = calls.length; await prepareTask(c, { key: 'child', parent_key: 'parent', issue: { title: 'retry' } }, api); assert.equal(calls.length, count);
  await assert.rejects(prepareTask(c, { key: 'child', parent_key: 'other', issue: { title: 'bad' } }, api), /different parent/);
  await assert.rejects(prepareTask(c, { key: 'parent', parent_key: 'parent', issue: { title: 'bad' } }, api), /different parent/);
});
test('wrong remote parent is reported as a committed mismatch and never recreated', async t => {
  const c = fixture(t);
  const api = { async request(method, url, body) {
    if (method === 'GET') return { id: 'parent', project_id: null };
    return { id: 'child', identifier: 'TEST-C', ...body, parent_issue_id: 'wrong', labels: [] };
  } };
  await prepareTask(c, { key: 'parent', issue_id: 'parent' }, api);
  await assert.rejects(prepareTask(c, { key: 'bad-child', parent_key: 'parent', issue: { title: 'child', assignee_id: 'owner' } }, api), /was created.*parent_issue_id/);
  assert.equal(getTask(c,'bad-child').issueId, 'child');
});

test('project label hints use deployment configuration rather than a hard-coded naming convention', async t => {
  const c = { ...fixture(t), projectLabelPrefix: 'Project-' };
  const result = await taskOptions(c, 'labels', { async request() { return { labels: [{id:'one',name:'Project-Example',description:'project',resource_type:'issue'}, {id:'two',name:'BugFix',resource_type:'issue'}] }; } });
  assert.deepEqual(result.suggestedProductLabels, result.suggestedProjectLabels);
  assert.deepEqual(result.suggestedProjectLabels, [{ id: 'one', name: 'Project-Example' }]);
  assert.deepEqual(result.detailedLabelIds, ['two']);
  assert.equal(result.items.length, 2);
});

test('API discovery points to bundled modules and a readable reference', async t => {
  const { status } = await import('../src/control.mjs');
  const { apiAccess } = status(fixture(t));
  for (const field of ['clientModule', 'configModule', 'referenceFile']) {
    assert.ok(path.isAbsolute(apiAccess[field]));
    assert.ok(fs.statSync(apiAccess[field]).isFile());
  }
});

test('project options preserve available business context without assuming a lead or exposing resources', async t => {
  const project = { id: 'p', title: 'Platform', description: 'Platform code only', status: 'planned',
    lead_type: 'member', lead_id: 'u', workflow_id: null, archived_at: null };
  const result = await taskOptions(fixture(t), 'projects', { async request() {
    return { projects: [{ ...project, resources: ['private'] }, { id: 'legacy' }] };
  } });
  assert.deepEqual(result.items, [project, { id: 'legacy' }]);
});

test('missing local keys do not imply missing remote tasks or expose local paths', t => {
  const c = fixture(t);
  assert.throws(() => getTask(c, 'TEST-65'), e => e.code === 'LOCAL_TASK_NOT_FOUND'
    && e.key === 'TEST-65' && !e.message.includes(c.stateDir));
});

test('live issue data is distinct from the local title snapshot', async t => {
  const { taskStatus } = await import('../src/control.mjs');
  const c = fixture(t);
  await prepareTask(c, { key: 'local', issue_id: 'id' }, { async request() {
    return { id: 'id', identifier: 'TEST-65', title: 'original' };
  } });
  const result = await taskStatus(c, 'local', { async request(_, path) {
    return path.endsWith('/children') ? [] : { id: 'id', title: 'renamed' };
  } });
  assert.equal(result.title, 'original');
  assert.equal(result.issue.title, 'renamed');
  assert.equal(result.sources.title, 'local_snapshot');
  assert.equal(result.sources.issue, 'live');
});

test('label hints are advisory and preserve every live option', async t => {
  const c = { ...fixture(t), projectLabelPrefix: 'Old-', labelHints: { productPrefix: 'P-', draft: 'Preview', fallbackProduct: 'P-Unknown' } };
  const labels = [{ id: 'p', name: 'P-App' }, { id: 'x', name: 'Old-App' }, { id: 'y', name: 'Preview' }];
  const result = await taskOptions(c, 'labels', { async request() { return { labels }; } });
  assert.deepEqual(result.items, labels);
  assert.deepEqual(result.suggestedProductLabels, [labels[0]]);
  assert.deepEqual(result.labelHints, c.labelHints);
});

test('automatic review uses current labels and the outgoing description in the existing guarded update', async t => {
  const c = fixture(t), calls = [];
  const current = { id: 'issue', status: 'in_progress', revision: 5, labels: [{ name: 'BugFix' }], description: '## 摘要\n修复绑定\n## 备注\n暂无' };
  const api = { async request(method, url, body) {
    calls.push({ method, url, body });
    return { ...current, ...body };
  } };
  await prepareTask(c, { key: 'review', issue_id: 'issue' }, api);
  calls.length = 0;
  const state = { status: 'in_review' };
  await assert.rejects(updateTask(c, 'review', state, api), /背景、方案、Mermaid/);
  assert.deepEqual(calls.map(x => x.method), ['GET']);
  const description = reviewed.replace('## 备注', '## 背景\n重复消息\n## 方案\n按会话去重\n## 备注');
  await updateTask(c, 'review', { ...state, description }, api);
  assert.deepEqual(calls.map(x => x.method), ['GET', 'GET', 'PUT']);
  assert.ok(calls.every(x => x.url === '/api/issues/issue'));
  assert.deepEqual(calls.at(-1).body, { ...state, description, description_base: current.description, expected_revision: 5, suppress_run: true });
  current.labels = [{ name: 'Documentation' }];
  c.taskTemplates = { detailedLabels: ['Documentation'] };
  await assert.rejects(updateTask(c, 'review', { ...state, description: reviewed }, api), /背景、方案/);
  c.taskTemplates = { detailedLabels: [] };
  current.description = reviewed;
  await updateTask(c, 'review', state, api);
  assert.equal(calls.at(-1).body.description, undefined);
  await assert.rejects(updateTask(c, 'review', { ...state, description: '## 摘要\n说明\n## 备注\n暂无' }, api), /Mermaid/);
});

test('explicit review, ordinary edits and unchanged review status do not trigger completeness checks', async t => {
  const c = fixture(t), current = { id: 'id', labels: [{ name: 'Feature' }], status: 'todo' };
  const api = { async request(method, url, body) { return Object.assign(current, body); } };
  await prepareTask(c, { key: 'manual', issue_id: 'id' }, api);
  await updateTask(c, 'manual', { description: '## 摘要\n现状\n## 备注\n暂无' }, api);
  await updateTask(c, 'manual', { status: 'in_progress' }, api);
  await updateTask(c, 'manual', { status: 'in_review' }, api, { statusSource: 'user_requested' });
  await updateTask(c, 'manual', { status: 'in_review', priority: 'low' }, api);
  assert.equal(current.status, 'in_review');
});

test('agent descriptions use privacy filters without changing identity or workspace settings', async t => {
  const c = fixture(t);
  c.privacy = { redactEmails: false, redactInternalAddresses: true };
  const rows = [
    { id: '1', name: 'Reviewer', description: 'Review changes' },
    { id: '2', name: 'Ops', description: '10.1.2.3 ops@example.invalid' },
    { id: '3', name: 'Guest' },
    { id: '4', name: 'Other', description: { password: 'private' } }
  ];
  const { items } = await taskOptions(c, 'agents', { async request() { return rows; } });
  assert.deepEqual(items, [rows[0], { id: '2', name: 'Ops', description: '[内部地址] [邮箱]' }, rows[2], { id: '4', name: 'Other' }]);
  assert.equal(c.privacy.redactEmails, false);
});
