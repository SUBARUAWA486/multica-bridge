import { detailedLabelMatcher, hasTaskSections, descriptionHint } from './description.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { API } from './api.mjs';
import { taskOptions, prepareTask, taskFile } from './tasks.mjs';
import { readJson, writeJson, acquireLock } from './storage.mjs';
import { publicText } from './privacy.mjs';
import { ensureProfiles } from './profiles.mjs';

import { draftPolicy } from './config.mjs';
export { draftPolicy } from './config.mjs';

function draftFile(c, key) {
  taskFile(c, key); // Share the task key validation, but keep preview state separate.
  return path.join(c.stateDir, 'drafts', key + '.json');
}
function resolve(items, field, value, kind) {
  const matches = items.filter(item => item[field] === value && !item.archived_at);
  if (matches.length !== 1) throw new Error(`${kind} must resolve uniquely: ${value}. Refresh options or configure draftTask defaults.`);
  return matches[0];
}
export async function previewDraft(c, a, api = new API(c)) {
  const file = draftFile(c, a.key), release = acquireLock(file + '.lock');
  try {
    if (readJson(taskFile(c, a.key), null)) throw new Error('Task key already used; inspect the existing task instead of creating another preview.');
    fs.rmSync(file, { force: true }); // A failed revision must invalidate the previous confirmation.
    if (typeof a.notes !== 'string' || !a.notes.trim()) throw new Error('Draft notes are required; explicitly use 暂无 when there are no notes.');
    const policy = draftPolicy(c);
    const [statuses, labels, members, me, selectedProject] = await Promise.all([
      taskOptions(c, 'statuses', api), taskOptions(c, 'labels', api), taskOptions(c, 'members', api), api.request('GET', '/api/me'),
      // Resolve a proposed project directly for the user-confirmed preview,
      // so unrelated project-list pagination cannot block the preview.
      a.project_id ? api.request('GET', `/api/projects/${encodeURIComponent(a.project_id)}`) : null
    ]);
    for (const options of [statuses, labels, members]) if (options.has_more) throw new Error(`Incomplete ${options.kind} options; cannot safely resolve a draft.`);
    const status = resolve(statuses.items, 'key', a.status ?? policy.status, 'Status');
    const missingLabels = a.label_ids === undefined ? policy.labelNames.filter(name => !labels.items.some(label => label.name === name)) : [];
    if (missingLabels.length) return { key: a.key, status: 'needs_labels', missing_labels: missingLabels,
      guidance: '向用户指出缺少的标签并建议创建；不要自动创建。用户同意并创建后重新预览，或按用户明确指定的其他标签重新预览。尚未生成可创建的预览。' };
    const selectedLabels = a.label_ids === undefined
      ? policy.labelNames.map(name => resolve(labels.items, 'name', name, 'Label'))
      : [...new Set(a.label_ids)].map(id => resolve(labels.items, 'id', id, 'Label'));
    const project = a.project_id ? resolve([selectedProject], 'id', a.project_id, 'Project') : null;
    const assigneeId = a.assignee_id ?? me.id;
    const assignee = resolve(members.items, 'user_id', assigneeId, 'Assignee');
    if (!a.title?.trim() || !a.summary?.trim()) throw new Error('Draft title and summary are required.');
    const sections = [['摘要', a.summary]];
    if (selectedLabels.some(detailedLabelMatcher(c))) sections.push(['背景', a.background ?? '暂无'], ['方案', a.plan ?? '暂无']);
    else if (a.background !== undefined || a.plan !== undefined) throw new Error('Background and plan require a label matching taskTemplates.detailedLabels.');
    sections.push(['备注', a.notes]);
    const description = publicText(sections.map(([name, value]) => `## ${name}\n${value.trim()}`).join('\n\n'), c);
    if (!hasTaskSections(description)) throw new Error(descriptionHint);
    const issue = { title: publicText(a.title.trim(), c),
      description,
      status: status.key, priority: a.priority ?? policy.priority, assignee_type: 'member', assignee_id: assigneeId,
      label_ids: selectedLabels.map(label => label.id), ...(project ? { project_id: project.id } : {}) };
    if (!['urgent', 'high', 'medium', 'low', 'none'].includes(issue.priority)) throw new Error('Invalid draft priority.');
    const preview = { key: a.key, preview_id: randomUUID(), issue,
      target: { serverUrl: c.serverUrl, workspaceId: c.workspaceId, creatorId: me.id },
      display: { status: status.name, assignee: assignee.name, creator: me.name ?? me.id, project: project?.title ?? null, labels: selectedLabels.map(label => label.name) } };
    writeJson(file, preview);
    return { ...preview, guidance: '展示完整预览，等待用户确认后将 key 和 preview_id 原样传入 create_draft_task。建议理由与完整预览一并展示，一次确认即可；修改后必须重新预览。平台项目与产品标签分别判断，无法确定的归属可留空。' };
  } finally { release(); }
}
export async function createDraft(c, a, api = new API(c)) {
  if (a.confirmed !== true) throw new Error('Draft preview requires explicit user confirmation.');
  const file = draftFile(c, a.key), release = acquireLock(file + '.lock');
  try {
    const preview = readJson(file, null);
    if (!preview) throw new Error('Draft preview is missing; preview and confirm again.');
    if (preview.preview_id !== a.preview_id) throw new Error('Preview changed; show and confirm the latest preview before creation.');
    if (preview.target.serverUrl !== c.serverUrl || preview.target.workspaceId !== c.workspaceId) throw new Error('Draft workspace changed; preview and confirm again.');
    if (!readJson(taskFile(c, a.key), null) && (await api.request('GET', '/api/me')).id !== preview.target.creatorId) throw new Error('Draft creator changed; preview and confirm again.');
    ensureProfiles(c); // Local metadata only; no daemon or remote agent is needed.
    // Only the saved preview is submitted. Existing task fencing handles retries and unknown outcomes.
    return await prepareTask(c, { key: a.key, creation_ref: preview.preview_id, issue: preview.issue, status_source: 'user_requested' }, api);
  } finally { release(); }
}
