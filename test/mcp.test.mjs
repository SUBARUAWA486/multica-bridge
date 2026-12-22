import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { workflow, mcpInstructions } from '../src/workflow.mjs';
import { fileURLToPath } from 'node:url';

test('official MCP client discovers scoped control tools without exposing credentials', async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--disable-warning=ExperimentalWarning', fileURLToPath(new URL('../src/mcp.mjs', import.meta.url))], env: { ...process.env, MULTICA_BRIDGE_CONFIG: '/nonexistent/bridge-mcp-test/config.json' }, stderr: 'pipe' });
  const client = new Client({ name: 'bridge-test', version: '1' });
  try {
    await client.connect(transport);
    assert.equal(client.getInstructions(), mcpInstructions);
    const rules = await client.callTool({ name: 'get_workflow', arguments: {} });
    assert.deepEqual(JSON.parse(rules.content[0].text), workflow);
    assert.ok(mcpInstructions.length < 1000);
    assert.ok(mcpInstructions.includes('pause_sync'));
    assert.match(mcpInstructions, /默认不扫描历史任务/);
    for (const topic of ['task_creation', 'task_update', 'draft', 'sync', 'api_access', 'bulk_operations', 'commit_diff']) {
      const part = await client.callTool({ name: 'get_workflow', arguments: { topic } });
      const view = JSON.parse(part.content[0].text);
      assert.ok(Object.keys(view).length && Object.keys(view).length < Object.keys(workflow).length);
      if (topic === 'task_creation' || topic === 'draft') {
        assert.match(view.task_title, /默认不.*扫描.*历史任务/);
        assert.match(view.task_title, /定向查询.*按指定范围查询/);
      }
      if (['task_creation', 'draft', 'api_access'].includes(topic)) assert.match(view.description, /detailedLabelIds.*## 背景.*## 方案.*taskTemplates/);
      if (['task_update', 'api_access'].includes(topic)) assert.match(view.review, /主动转 in_review.*Mermaid/);
      for (const [key, value] of Object.entries(view)) assert.equal(value, workflow[key]);
    }
    assert.equal((await client.callTool({ name: 'get_workflow', arguments: { topic: 'unknown' } })).isError, true);
    const result = await client.listTools();
    assert.deepEqual(result.tools.map(t => t.name).sort(), ['connect_current', 'create_draft_task', 'get_operation', 'get_profile', 'get_status', 'get_sync_status', 'get_task', 'get_task_context', 'get_task_options', 'get_workflow', 'pause_sync', 'prepare_task', 'preview_draft_task', 'publish_commit_diff', 'resume_sync', 'save_profile', 'start_bridge', 'update_task']);
    assert.ok(result.tools.find(t => t.name === 'connect_current').inputSchema.required.includes('thread_id'));
    const prepare = result.tools.find(t => t.name === 'prepare_task').inputSchema;
    assert.equal(prepare.properties.brief, undefined); assert.equal(prepare.properties.first_message, undefined);
    assert.ok(prepare.properties.parent_key);
    assert.ok(prepare.properties.issue.properties.status);
    assert.ok(prepare.properties.issue.properties.assignee_id);
    assert.equal(prepare.properties.issue.additionalProperties, false);
    assert.ok(prepare.properties.issue.required.includes('description'));
    const draft = result.tools.find(t => t.name === 'preview_draft_task').inputSchema;
    assert.ok(draft.required.includes('notes'));
    assert.ok(workflow.task_title.includes('[功能域]'));
    const connect = result.tools.find(t => t.name === 'connect_current').inputSchema;
    for (const schema of [prepare.properties.issue, connect.properties.issue, draft]) {
      assert.match(schema.properties.title.description, /task_title/);
      assert.equal(schema.properties.title.pattern, undefined);
    }
    const rejected = await client.callTool({ name: 'preview_draft_task', arguments: { key: 'missing-notes', title: 'Draft', summary: 'Summary' } });
    assert.equal(rejected.isError, true);
    const invalidDescription = await client.callTool({ name: 'prepare_task', arguments: { key: 'missing-notes', issue: { title: 'Task', description: '## 摘要\nSummary only' } } });
    assert.equal(invalidDescription.isError, true);
    assert.equal(JSON.stringify(result).includes('Bearer'), false);
  } finally { await client.close(); }
});
