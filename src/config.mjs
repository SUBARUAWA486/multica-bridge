import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { readJson } from './storage.mjs';

export const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const configFile = process.env.MULTICA_BRIDGE_CONFIG || path.join(projectDir, 'config.local.json');
export function loadConfig(file = configFile) {
  const c = readJson(file);
  for (const k of ['serverUrl', 'workspaceId', 'workspaceSlug', 'profilePath', 'stateDir']) {
    if (typeof c[k] !== 'string' || !c[k]) throw new Error(`Missing configuration: ${k}`);
  }
  if (!['codex', 'antigravity'].includes(c.sourceClient ?? 'codex')) throw new Error('Invalid sourceClient.');
  const sourceHome = c.sourceClient === 'antigravity' ? 'antigravityHome' : 'codexHome';
  if (typeof c[sourceHome] !== 'string' || !path.isAbsolute(c[sourceHome])) throw new Error(`${sourceHome} must be an absolute directory path.`);
  for (const key of ['profilePath', 'stateDir', 'localWorkspaceRoot']) {
    if (c[key] !== undefined && (typeof c[key] !== 'string' || !path.isAbsolute(c[key]))) throw new Error(`${key} must be an absolute path.`);
  }
  for (const key of ['pollMs', 'retryLimit']) {
    if (c[key] !== undefined && (!Number.isSafeInteger(c[key]) || c[key] <= 0)) throw new Error(`${key} must be a positive safe integer.`);
  }
  if (c.projectLabelPrefix !== undefined && (typeof c.projectLabelPrefix !== 'string' || c.projectLabelPrefix.length > 40)) throw new Error('projectLabelPrefix must be a string of at most 40 characters.');
  if (c.labelHints !== undefined) {
    const hints = c.labelHints;
    if (!hints || typeof hints !== 'object' || Array.isArray(hints)) throw new Error('labelHints must be an object.');
    for (const [key, value] of Object.entries(hints)) {
      if (!['productPrefix', 'fallbackProduct', 'draft'].includes(key) || typeof value !== 'string'
        || (key === 'productPrefix' ? value.length > 40 : !value.trim())) throw new Error('Invalid labelHints setting.');
    }
  }
  draftPolicy(c);
  templatePolicy(c);
  const u = new URL(c.serverUrl);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('Invalid serverUrl.');
  if (c.clientPresence?.enabled && (!Array.isArray(c.clientPresence.executables) || !c.clientPresence.executables.length || c.clientPresence.executables.some(p => typeof p !== 'string' || !path.isAbsolute(p)))) throw new Error('clientPresence.executables must contain absolute Multica main executable paths.');
  if (c.clientPresence?.resumePolicy && c.clientPresence.resumePolicy !== 'skip') throw new Error('Only clientPresence.resumePolicy=skip is supported.');
  // v0.5 deliberately ignores old autoDiscover=true configurations. Existing
  // explicit bindings continue, but opening a directory no longer grants sync.
  return { pollMs: 500, toolPayloads: false, retryLimit: 10, localWorkspaceRoot: homedir(), ...c, autoDiscover: false };
}
export function configPaths(c) { return { bindings: path.join(c.stateDir, 'bindings'), lock: path.join(c.stateDir, 'daemon.lock'), health: path.join(c.stateDir, 'health.json'), stop: path.join(c.stateDir, 'stop'), log: path.join(c.stateDir, 'daemon.log') }; }
export const defaultCodexHome = path.join(homedir(), '.codex');

const defaultDetailedLabels = Object.freeze([
  'Fix', 'BugFix', 'Bug', 'Hotfix', '修复', '缺陷修复',
  'Feature', 'Enhancement', '新功能', '功能开发'
]);

export function normalizeLabelName(name) {
  return name.toLowerCase().replace(/[\s_-]+/g, '');
}

export function templatePolicy({ taskTemplates = {} } = {}) {
  if (!taskTemplates || typeof taskTemplates !== 'object' || Array.isArray(taskTemplates)
    || Object.keys(taskTemplates).some(key => key !== 'detailedLabels')) {
    throw new Error('taskTemplates supports only detailedLabels.');
  }
  const { detailedLabels = defaultDetailedLabels } = taskTemplates;
  if (!Array.isArray(detailedLabels) || detailedLabels.some(name => typeof name !== 'string' || !normalizeLabelName(name))) {
    throw new Error('taskTemplates.detailedLabels must be an array of nonempty label names.');
  }
  return { detailedLabels };
}

export const draftDefaults = Object.freeze({ status: 'backlog', priority: 'low', labelNames: Object.freeze([]) });
export function draftPolicy(config) {
  if (config.draftTask !== undefined && (!config.draftTask || typeof config.draftTask !== 'object' || Array.isArray(config.draftTask))) throw new Error('draftTask must be an object.');
  if (Object.keys(config.draftTask ?? {}).some(key => !Object.hasOwn(draftDefaults, key))) throw new Error('Unknown draftTask setting.');
  const policy = { ...draftDefaults, ...config.draftTask };
  if (typeof policy.status !== 'string' || !policy.status.trim()) throw new Error('draftTask.status must be a nonempty status key.');
  if (!['urgent', 'high', 'medium', 'low', 'none'].includes(policy.priority)) throw new Error('Invalid draftTask.priority.');
  if (!Array.isArray(policy.labelNames) || policy.labelNames.some(name => typeof name !== 'string' || !name.trim()) || new Set(policy.labelNames).size !== policy.labelNames.length) throw new Error('draftTask.labelNames must contain unique nonempty label names.');
  return policy;
}
