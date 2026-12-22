import fs from 'node:fs';
import path from 'node:path';
import { configPaths, projectDir, configFile, draftPolicy, templatePolicy } from './config.mjs';
import { readJson, writeJson } from './storage.mjs';
import { bindingFile, getBindings, summary } from './bindings.mjs';
import { ensureProfiles, listProfiles, getProfile, saveProfile, setDefaultProfile } from './profiles.mjs';
import { getTask, taskForThread, taskSummary, prepareTask } from './tasks.mjs';
import { API, list } from './api.mjs';
import { submitWhenReady, waitOperation, operation } from './operations.mjs';
import { blocked } from './fences.mjs';
import { ensureDaemon, runtimeVersion } from './runtime.mjs';

export function status(c) {
  const health = readJson(configPaths(c).health, null);
  const registry = readJson(path.join(c.stateDir, 'remote-registry.json'), {});
  return { version: runtimeVersion, serverUrl: c.serverUrl, workspace: c.workspaceSlug,
    apiAccess: { projectDir, configFile, clientModule: path.join(projectDir, 'src/api.mjs'),
      configModule: path.join(projectDir, 'src/config.mjs'), referenceFile: path.join(projectDir, 'docs/api-reference.md'),
      guidance: '使用 loadConfig(configFile) + new API(config).request(method, endpoint, body)；凭据由 API 内部加载，勿打印。按需查 referenceFile 和 get_workflow(topic=api_access)，示例不限制接口范围。' },
    mode: 'current_chat', sourceClient: c.sourceClient ?? 'codex', strictSyncControlsAvailable: true,
    defaultProfile: readJson(path.join(c.stateDir, 'settings.json'), {}).defaultProfile ?? c.defaultProfile ?? 'general', sharedRuntimeId: registry.runtimeId, registryError: registry.lastError ?? null,
    profiles: listProfiles(c).map(p => ({ key: p.key, name: p.versions.at(-1).settings.name, version: p.versions.at(-1).version, remote: registry.agents?.[p.key] })),
    autoDiscover: c.autoDiscover, toolPayloads: c.toolPayloads, draftTask: draftPolicy(c), taskTemplates: templatePolicy(c),
    followMultica: Boolean(c.clientPresence?.enabled), closedContentPolicy: c.clientPresence?.enabled ? 'skip' : null,
    daemon: health ? { ...health, fresh: Date.now() - Date.parse(health.at) < 20000 } : { running: false },
    bindings: getBindings(c).map(b => summary(c, b)) };
}
export async function syncControl(c, args) {
  if (args.issue) await prepareTask(c, { key: args.key, issue: args.issue, status_source: args.status_source, resources: args.resources, publish_results: args.publish_results });
  let op;
  if (args.action === 'pause') {
    op = await submitWhenReady(c, args);
    try { await start(c); }
    catch (error) {
      const current = operation(c, op.requestId);
      if (current.status !== 'pending') return current;
      return { ...current, daemonError: error.message, guidance: 'Pause is pending; the send fence is saved, but do not emit private content until confirmed. Retry pause with the same request_id or poll get_operation.' };
    }
  } else {
    await start(c);
    op = await submitWhenReady(c, args);
  }
  return waitOperation(c, op.requestId);
}
export async function syncStatus(c, id, verifyRemote = false) {
  const b = readJson(bindingFile(c, id)), t = taskForThread(c, id);
  const result = { ...summary(c, b), cwd: undefined, task: t ? taskSummary(t) : null, controlPending: blocked(c, id) };
  if (verifyRemote && b.remote.sessionId) {
    const api = new API(c), session = await api.request('GET', `/api/chat/sessions/${b.remote.sessionId}`);
    const messages = list(await api.request('GET', `/api/chat/sessions/${b.remote.sessionId}/messages`), 'messages');
    result.remote = { sessionId: session.id, title: session.title, userMessages: messages.filter(m => m.role === 'user').length,
      assistantMessages: messages.filter(m => m.role === 'assistant').length, apiVerifiedAt: new Date().toISOString(), clientDisplayVerified: false };
  }
  return result;
}
export async function taskStatus(c, key, api = new API(c)) {
  const task = getTask(c, key);
  const issue = await api.request('GET', `/api/issues/${task.issueId}`);
  const children = list(await api.request('GET', `/api/issues/${task.issueId}/children`), 'issues');
  const localKeys = new Map();
  for (const name of fs.readdirSync(path.join(c.stateDir, 'tasks')).filter(n => n.endsWith('.json'))) {
    const local = readJson(path.join(c.stateDir, 'tasks', name)); if (local.issueId) localKeys.set(local.issueId, local.key);
  }
  return { ...taskSummary(task),
    sources: { title: 'local_snapshot', attributes: 'local_snapshot', issue: 'live', children: 'live' },
    children: children.map(i => ({ key: localKeys.get(i.id), id: i.id, identifier: i.identifier, title: i.title, status: i.status, priority: i.priority, labels: i.labels })), issue: { id: issue.id, parent_issue_id: issue.parent_issue_id, identifier: issue.identifier, title: issue.title, status: issue.status, priority: issue.priority, project_id: issue.project_id, assignee_type: issue.assignee_type, assignee_id: issue.assignee_id, labels: issue.labels },
    bindings: getBindings(c).filter(b => taskForThread(c, b.id)?.key === key).map(b => ({ ...summary(c, b), linked: b.linkedSession === b.remote.sessionId && Boolean(b.linkedSession) })) };
}
export function start(c) { return ensureDaemon(c, true); }
export async function manageProfile(c, key, values, expectedVersion, makeDefault = false) {
  ensureProfiles(c); const profile = saveProfile(c, key, values, expectedVersion);
  if (makeDefault) setDefaultProfile(c, key);
  fs.writeFileSync(path.join(c.stateDir, 'sync-profiles'), 'sync\n', { mode: 0o600 });
  return { profile, projection: 'pending; inspect get_status', daemon: await start(c), appliesToClientExecution: false };
}
