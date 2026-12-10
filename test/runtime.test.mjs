import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readJson, writeJson } from '../src/storage.mjs';
import { runtimeVersion } from '../src/runtime.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sleep = () => new Promise(resolve => setTimeout(resolve, 20));
test('MCP startup replaces an older daemon once, preserves state, and concurrent clients reuse it', { timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-version-'));
  const state = path.join(dir, 'state'), config = path.join(dir, 'config.json');
  fs.mkdirSync(state);
  const sentinel = { paused: true, remote: { issueId: 'existing-issue', sessionId: 'existing-chat' } };
  writeJson(path.join(state, 'preserved.json'), sentinel);
  writeJson(config, { serverUrl: 'http://127.0.0.1:1', workspaceId: 'fixture', workspaceSlug: 'fixture',
    stateDir: state, profilePath: path.join(dir, 'profile.json'), codexHome: dir, pollMs: 20,
    clientPresence: { enabled: true, executables: [path.join(dir, 'Multica-not-running')] } });
  const old = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    const dir = process.argv[1];
    fs.writeFileSync(dir + '/daemon.lock', String(process.pid));
    fs.writeFileSync(dir + '/health.json', JSON.stringify({ running: true, pid: process.pid, control: { version: 'older-fixture' } }));
    console.log('ready');
    const timer = setInterval(() => {
      if (fs.existsSync(dir + '/stop')) { clearInterval(timer); fs.unlinkSync(dir + '/daemon.lock'); process.exit(0); }
    }, 20);
  `, state], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(old, 'exit');
  const clients = [];
  t.after(async () => {
    for (const client of clients) await client.close();
    fs.writeFileSync(path.join(state, 'stop'), 'stop\n');
    for (let n = 0; n < 150 && fs.existsSync(path.join(state, 'daemon.lock')); n++) await sleep();
    if (fs.existsSync(path.join(state, 'daemon.lock'))) {
      const pid = Number(fs.readFileSync(path.join(state, 'daemon.lock'), 'utf8'));
      if (pid > 0) try { process.kill(pid, 'SIGTERM'); } catch {}
      throw new Error('Fixture daemon did not stop');
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await once(old.stdout, 'data');
  const connect = async () => {
    const client = new Client({ name: 'runtime-test', version: '1' }); clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/mcp.mjs')],
      env: { ...process.env, MULTICA_BRIDGE_CONFIG: config }, stderr: 'pipe' }));
    return client;
  };
  const pair = await Promise.all([connect(), connect()]);
  assert.deepEqual(await exited, [0, null]);
  const results = await Promise.all(pair.map(async client => {
    const r = await client.callTool({ name: 'start_bridge', arguments: {} });
    assert.equal(r.isError, undefined, JSON.stringify(r));
    return JSON.parse(r.content[0].text);
  }));
  assert.equal(results[0].version, runtimeVersion);
  assert.equal(results[0].pid, results[1].pid);
  assert.notEqual(results[0].pid, old.pid);
  assert.ok(results.every(r => r.alreadyRunning));
  assert.deepEqual(readJson(path.join(state, 'preserved.json')), sentinel);
  const result = await pair[0].callTool({ name: 'get_status', arguments: {} });
  const status = JSON.parse(result.content[0].text);
  assert.equal(status.version, status.daemon.control.version);
});

test('an MCP loaded before a file upgrade rejects work instead of downgrading the daemon', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-old-mcp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(root, 'src'), path.join(dir, 'src'), { recursive: true });
  writeJson(path.join(dir, 'package.json'), { version: 'previous-fixture' });
  const { assertCurrentVersion } = await import(new URL(`file://${dir}/src/runtime.mjs`));
  writeJson(path.join(dir, 'package.json'), { version: runtimeVersion });
  assert.throws(() => assertCurrentVersion(), /reconnect MCP/);
  assert.equal(fs.existsSync(path.join(dir, 'state')), false);
});
