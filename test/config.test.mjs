import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';

test('configuration reports invalid paths and polling values before starting any process', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-config-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'config.json');
  const base = { serverUrl: 'http://fixture', workspaceId: 'fixture', workspaceSlug: 'fixture', profilePath: path.join(dir, 'profile'), stateDir: path.join(dir, 'state'), codexHome: path.join(dir, 'codex') };
  const load = values => { fs.writeFileSync(file, JSON.stringify({ ...base, ...values })); return loadConfig(file); };
  const labelHints = { productPrefix: 'P-', draft: 'Pending', fallbackProduct: 'P-Unknown' };
  assert.deepEqual(load({ labelHints }).labelHints, labelHints);
  for (const value of [null, [], { draft: '' }, { productPrefix: 1 }]) {
    assert.throws(() => load({ labelHints: value }), /labelHints/);
  }
  const invalidLists = [null, 1, 'Bug', [' _- '], [false]].map(detailedLabels => ({ detailedLabels }));
  for (const value of [null, [], 'Bug', { wrong: [] }, ...invalidLists]) {
    assert.throws(() => load({ taskTemplates: value }), /taskTemplates/);
  }
  for (const detailedLabels of [[], ['Repair']]) {
    assert.deepEqual(load({ taskTemplates: { detailedLabels } }).taskTemplates.detailedLabels, detailedLabels);
  }
  assert.equal(load({}).pollMs, 500);
  for (const key of ['profilePath', 'stateDir', 'localWorkspaceRoot']) assert.throws(() => load({ [key]: 'relative/path' }), new RegExp(key));
  for (const key of ['pollMs', 'retryLimit']) for (const value of [0, -1, 1.5, '500', null]) assert.throws(() => load({ [key]: value }), new RegExp(key));
  assert.equal(load({ pollMs: 250, retryLimit: 5 }).retryLimit, 5);
});
