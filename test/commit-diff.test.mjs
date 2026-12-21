import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishCommitDiff } from '../src/commit-diff.mjs';
import { publicText } from '../src/privacy.mjs';
import { writeJson } from '../src/storage.mjs';

function fixture(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-diff-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const repository = path.join(stateDir, 'repo');
  fs.mkdirSync(repository);
  const c = { stateDir, workspaceId: 'ws' };
  const task = { issueId: 'issue', identifier: 'TEST-1', issueUrl: 'https://example.org/issues/TEST-1' };
  writeJson(path.join(stateDir, 'tasks', 'test.json'), task);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=disabled', ...args], { cwd: repository, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(repository, '代码 1.txt'), 'old\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  fs.writeFileSync(path.join(repository, '代码 1.txt'), '</template><script>bad()</script>\n```\n');
  fs.writeFileSync(path.join(repository, 'a.txt'), 'hello\n');
  git('add', '.');
  git('commit', '-qm', 'update');
  const args = { key: 'test', repository, commit: git('rev-parse', 'HEAD').trim() };
  fs.writeFileSync(path.join(repository, 'a.txt'), 'uncommitted\n');
  const comments = [], calls = [];
  const api = { async request(method, endpoint, body, options) {
    calls.push(method + ' ' + endpoint);
    if (endpoint === '/api/issues/issue') return { id: 'issue', identifier: 'TEST-1', workspace_id: c.workspaceId };
    if (endpoint === '/api/agents') return [{ id: 'agent' }];
    if (method === 'GET' && endpoint === '/api/issues/issue/comments?roots_only=true&summary=true') {
      return comments.map(({ id, content }) => ({ id, content: content.slice(0, 200), content_truncated: true }));
    }
    if (method === 'GET' && endpoint === '/api/issues/issue/comments?thread=id&tail=0') return comments;
    assert.equal(endpoint, '/api/issues/issue/comments');
    assert.equal(method, 'POST');
    assert.equal(options.requireUnchanged, true);
    assert.deepEqual(body.suppress_agent_ids, ['agent']);
    assert.equal(publicText(body.content, c), body.content);
    comments.push({ id: 'id', content: body.content });
    return comments.at(-1);
  } };
  return { args, c, api, comments, calls, git };
}

test('preview is local and publishing verifies and reuses the interactive comment', async t => {
  const { args, c, api, comments, calls } = fixture(t);
  const preview = await publishCommitDiff(c, args, {});
  assert.equal(preview.status, 'preview');
  assert.deepEqual(preview.files.find(f => f.path === '代码 1.txt'), { path: '代码 1.txt', added: '2', deleted: '1' });
  args.publish = true;
  const result = await publishCommitDiff(c, args, api);
  assert.equal(result.status, 'published');
  assert.equal(result.url, 'https://example.org/issues/TEST-1#comment-id');
  assert.deepEqual(calls.splice(0), [
    'GET /api/issues/issue', 'GET /api/issues/issue/comments?roots_only=true&summary=true',
    'GET /api/agents', 'POST /api/issues/issue/comments'
  ]);
  assert.equal((await publishCommitDiff(c, args, api)).status, 'existing');
  assert.deepEqual(calls.splice(0), [
    'GET /api/issues/issue', 'GET /api/issues/issue/comments?roots_only=true&summary=true',
    'GET /api/issues/issue/comments?thread=id&tail=0'
  ]);
  assert.equal(comments.length, 1);
  const { content } = comments[0];
  assert.match(content, /15% minmax/);
  assert.match(content, /100dvh/);
  assert.match(content, /&lt;script&gt;bad/);
  assert.doesNotMatch(content, /uncommitted|<script>bad/);
  assert.equal(content.match(/```/g).length, 2);
  comments[0].content = 'edited ' + content;
  await assert.rejects(publishCommitDiff(c, args, api), /未核实/);
  assert.equal(comments.length, 1);
});

test('invalid revisions, privacy changes and workspace mismatches prevent publication', async t => {
  const { args, c, api, comments } = fixture(t);
  args.publish = true;
  await assert.rejects(publishCommitDiff(c, { ...args, commit: '--all' }, api), /SHA/);
  await assert.rejects(publishCommitDiff({ ...c, knownSecrets: ['bad()<\/script>'] }, args, api), /隐私/);
  await assert.rejects(publishCommitDiff({ ...c, workspaceId: 'other' }, args, api), /工作区/);
  assert.equal(comments.length, 0);
});

test('oversized patches still support local preview without contacting the server', async t => {
  const { args, c, api, calls, git } = fixture(t);
  for (const size of [70000, 600000]) {
    fs.writeFileSync(path.join(args.repository, 'large.txt'), 'x'.repeat(size));
    git('add', 'large.txt');
    git('commit', '-qm', 'large patch');
    args.commit = git('rev-parse', 'HEAD').trim();
    const preview = await publishCommitDiff(c, args, api);
    assert.equal(preview.status, 'preview');
    assert.equal(preview.files[0].path, 'large.txt');
    assert.equal(preview.files[0].added, '1');
    if (size === 70000) {
      await assert.rejects(publishCommitDiff(c, { ...args, publish: true }, api), /评论长度/);
    }
  }
  assert.deepEqual(calls, []);
});

test('an ID-only publish response fetches only the saved root', async t => {
  const { args, c, api, calls } = fixture(t);
  const request = api.request;
  api.request = async (...params) => {
    const result = await request(...params);
    return params[0] === 'POST' ? { id: result.id } : result;
  };
  const saved = await publishCommitDiff(c, { ...args, publish: true }, api);
  assert.equal(saved.status, 'published');
  assert.equal(calls.at(-1), 'GET /api/issues/issue/comments?thread=id&tail=0');
});
