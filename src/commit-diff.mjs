import { execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { API, list } from './api.mjs';
import { getTask } from './tasks.mjs';
import { acquireLock } from './storage.mjs';
import { publicText } from './privacy.mjs';
import { diffComment, diffHeading } from './diff-view.mjs';

function readCommit(repository, commit, withPatch) {
  if (!path.isAbsolute(repository) || !fs.existsSync(path.join(repository, '.git')) ||
      !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
    throw new Error('请提供本地 Git 工作树根目录和完整提交 SHA。');
  }
  let raw;
  try {
    const bytes = execFileSync('git', [
      '--no-replace-objects', 'show', '--format=', '--no-color', '--no-notes', '--no-show-signature',
      '--no-ext-diff', '--no-textconv', '--no-renames', '--diff-merges=first-parent',
      '--numstat', '-z', ...(withPatch ? ['--patch'] : []), '--submodule=short', commit + '^{commit}', '--'
    ], { cwd: repository, timeout: 10000, maxBuffer: 512000, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' } });
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('无法读取提交，请核对仓库、SHA、补丁大小和 UTF-8 编码。');
  }
  // NUL-delimited numstat keeps paths containing spaces and non-ASCII characters intact.
  const [stats, patch] = raw.split('\0\0');
  if (!stats || (withPatch && !patch)) throw new Error('没有可展示的提交差异。');
  const patches = patch?.replace(/\n$/, '').split(/\n(?=diff --git )/);
  // A stats-only stream ends with one NUL, without the patch separator.
  const rows = stats.replace(/\0$/, '').split('\0');
  if (withPatch && patches.length !== rows.length) throw new Error('补丁与文件列表不一致。');
  return rows.map((row, i) => {
    const match = /^(\d+|-)\t(\d+|-)\t([^\r\n]+)$/.exec(row);
    if (!match) throw new Error('无法解析文件统计。');
    const [, added, deleted, file] = match;
    return { path: file, added, deleted, patch: patches?.[i] };
  });
}

export async function publishCommitDiff(c, args, api = new API(c)) {
  const task = getTask(c, args.key);
  const { commit, repository } = args;
  const publish = args.publish === true;
  const files = readCommit(repository, commit, publish);
  for (const file of files) {
    const raw = publish ? file.path + '\n' + file.patch : file.path;
    if (publicText(raw, c, task.resources) !== raw) {
      throw new Error('补丁触发隐私过滤，未发送。请先核查改动。');
    }
  }
  const summary = { identifier: task.identifier, commit, files: files.map(({ path, added, deleted }) => ({ path, added, deleted })) };
  if (!publish) return { ...summary, status: 'preview' };

  const content = diffComment(commit, files);
  if ([...content].length > 65536) throw new Error('Diff 超出评论长度上限，未发送。');

  const release = acquireLock(path.join(c.stateDir, 'tasks', task.issueId + '.diff.lock'));
  try {
    const endpoint = '/api/issues/' + task.issueId;
    const issue = await api.request('GET', endpoint);
    if (issue.workspace_id !== c.workspaceId || issue.id !== task.issueId || issue.identifier !== task.identifier) {
      throw new Error('任务与当前工作区或本地映射不一致，未发送。');
    }
    const endpointComments = endpoint + '/comments';
    const comments = async query => list(await api.request('GET', endpointComments + query), 'comments');
    // Summary clips the body at 200 characters. The full SHA and card title are at the front.
    const roots = await comments('?roots_only=true&summary=true');
    const existing = roots.find(row => row.content?.includes(diffHeading(commit)));
    let saved = existing;
    if (!existing) {
      const agents = list(await api.request('GET', '/api/agents'), 'agents');
      saved = await api.request('POST', endpointComments, {
        type: 'comment', content, suppress_agent_ids: agents.map(agent => agent.id)
      }, { requireUnchanged: true });
    }
    // POST normally returns the saved body. Fetch only this root for a summary or ID-only response.
    if (saved?.id && (saved.content == null || saved.content_truncated)) {
      const id = saved.id;
      saved = (await comments('?thread=' + encodeURIComponent(id) + '&tail=0')).find(row => row.id === id);
    }
    if (!saved?.id || saved.content !== content) throw new Error('评论内容未核实，请先检查任务评论，勿重复提交。');
    return { ...summary, status: existing ? 'existing' : 'published', comment_id: saved.id,
      url: task.issueUrl + '#comment-' + saved.id };
  } finally { release(); }
}
