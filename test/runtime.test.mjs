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

async function recoveryFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-recovery-'));
  const c = { stateDir: path.join(dir, 'state'), codexHome: path.join(dir, 'codex'),
    serverUrl: 'http://127.0.0.1:1', workspaceId: 'fixture', workspaceSlug: 'fixture',
    profilePath: path.join(dir, 'profile.json'), pollMs: 20,
    clientPresence: { enabled: true, executables: [path.join(dir, 'Multica-not-running')] } };
  const config = path.join(dir, 'config.json'), clients = [];
  writeJson(config, c);
  const { randomUUID } = await import('node:crypto');
  const { DatabaseSync } = await import('node:sqlite');
  const id = randomUUID(), source = path.join(c.codexHome, 'sessions', 'rollout.jsonl');
  fs.mkdirSync(path.dirname(source), { recursive: true }); fs.writeFileSync(source, '');
  const db = new DatabaseSync(path.join(c.codexHome, 'state_5.sqlite'));
  db.exec('CREATE TABLE threads(id TEXT,cwd TEXT,rollout_path TEXT)');
  db.prepare('INSERT INTO threads VALUES(?,?,?)').run(id, dir, source); db.close();
  writeJson(path.join(c.stateDir, 'bindings', id + '.json'), { id, threadId: id, source, cwd: dir,
    protocol: 'windows-v1', enabled: true, offset: 0, inode: fs.statSync(source).ino,
    generation: 1, pending: [], remote: {}, active: null, errors: 0, rows: 0, turns: 0 });
  t.after(async () => {
    for (const client of clients) await client.close();
    fs.writeFileSync(path.join(c.stateDir, 'release-fixture'), 'release');
    fs.writeFileSync(path.join(c.stateDir, 'stop'), 'stop');
    for (let n = 0; n < 150 && fs.existsSync(path.join(c.stateDir, 'daemon.lock')); n++) await sleep();
    assert.equal(fs.existsSync(path.join(c.stateDir, 'daemon.lock')), false, 'Fixture daemon must stop');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function oldDaemon(waitForRelease) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
      import fs from 'node:fs';
      const [dir, id, wait] = process.argv.slice(1);
      fs.writeFileSync(dir + '/daemon.lock', String(process.pid));
      fs.writeFileSync(dir + '/health.json', JSON.stringify({ running: true, pid: process.pid, control: { version: 'older-fixture' } }));
      console.log('ready');
      const timer = setInterval(() => {
        if (!fs.existsSync(dir + '/stop')) return;
        if (!fs.existsSync(dir + '/fence-observed.json')) fs.writeFileSync(dir + '/fence-observed.json', JSON.stringify({ blocked: fs.existsSync(dir + '/fences/' + id + '.json') }));
        if (wait === 'true' && !fs.existsSync(dir + '/release-fixture')) return;
        clearInterval(timer); fs.unlinkSync(dir + '/daemon.lock'); process.exit(0);
      }, 10);
    `, c.stateDir, id, String(waitForRelease)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const exited = once(child, 'exit'); await once(child.stdout, 'data'); return exited;
  }
  async function connect() {
    const client = new Client({ name: 'recovery-test', version: '1' }); clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/mcp.mjs')],
      env: { ...process.env, MULTICA_BRIDGE_CONFIG: config }, stderr: 'pipe' }));
    return client;
  }
  return { c, config, id, oldDaemon, connect };
}

test('a timed-out restart retains pause fence and recovers through the next MCP startup', { timeout: 15000 }, async t => {
  const f = await recoveryFixture(t);
  // Return the exit promise without awaiting it while the fixture waits for release.
  const exiting = f.oldDaemon(true);
  while (!fs.existsSync(path.join(f.c.stateDir, 'health.json'))) await sleep();
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { loadConfig } from ${JSON.stringify(new URL('../src/config.mjs', import.meta.url).href)};
    import { syncControl } from ${JSON.stringify(new URL('../src/control.mjs', import.meta.url).href)};
    const original = Date.now; let clock = original(); Date.now = () => clock += 20000;
    try { console.log(JSON.stringify(await syncControl(loadConfig(), { action: 'pause', thread_id: process.argv[1] }))); }
    finally { Date.now = original; }
  `, f.id], { env: { ...process.env, MULTICA_BRIDGE_CONFIG: f.config } });
  const pending = JSON.parse(stdout);
  assert.equal(pending.status, 'pending'); assert.match(pending.daemonError, /did not stop/);
  assert.ok(pending.requestId);
  assert.equal(readJson(path.join(f.c.stateDir, 'fences', f.id + '.json')).blocked, true);
  assert.equal(readJson(path.join(f.c.stateDir, 'runtime-restart.json')).version, runtimeVersion);
  fs.writeFileSync(path.join(f.c.stateDir, 'release-fixture'), 'release'); await exiting;
  const client = await f.connect();
  const result = await client.callTool({ name: 'get_status', arguments: {} });
  const status = JSON.parse(result.content[0].text);
  assert.equal(result.isError, undefined); assert.equal(status.daemon.control.version, runtimeVersion);
  assert.equal(fs.existsSync(path.join(f.c.stateDir, 'runtime-restart.json')), false);
  let operation;
  for (let n = 0; n < 100; n++) {
    operation = readJson(path.join(f.c.stateDir, 'operations', pending.requestId + '.json'));
    if (operation.status === 'confirmed') break;
    await sleep();
  }
  assert.equal(operation.status, 'confirmed');
  assert.equal(readJson(path.join(f.c.stateDir, 'bindings', f.id + '.json')).enabled, false);
});

test('MCP pause publishes its fence before version preflight asks the old daemon to stop', { timeout: 15000 }, async t => {
  const f = await recoveryFixture(t), client = await f.connect();
  const exiting = f.oldDaemon(false);
  while (!fs.existsSync(path.join(f.c.stateDir, 'health.json'))) await sleep();
  const response = await client.callTool({ name: 'pause_sync', arguments: { thread_id: f.id } });
  await exiting;
  assert.equal(response.isError, undefined, JSON.stringify(response));
  assert.equal(JSON.parse(response.content[0].text).status, 'confirmed');
  assert.equal(readJson(path.join(f.c.stateDir, 'fence-observed.json')).blocked, true);
});

test('explicit shutdown cancels a pending upgrade restart instead of reviving the daemon', async t => {
  const f = await recoveryFixture(t);
  const { shutdown, ensureDaemon } = await import('../src/runtime.mjs');
  writeJson(path.join(f.c.stateDir, 'runtime-restart.json'), { version: runtimeVersion });
  await shutdown(f.c);
  assert.equal(fs.existsSync(path.join(f.c.stateDir, 'runtime-restart.json')), false);
  assert.equal((await ensureDaemon(f.c)).running, false);
});
