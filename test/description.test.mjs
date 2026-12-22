import test from 'node:test';
import assert from 'node:assert/strict';
import { checkIssueDescription, hasTaskSections, checkReview } from '../src/description.mjs';

test('both sections must carry content, including in direct API writes', () => {
  const valid = '## 摘要\r\n用户原文\r\n## 备注\r\n暂无';
  assert.ok(hasTaskSections(valid));
  assert.ok(hasTaskSections('## 摘要\n[链接](https://example.org)\n## 备注\n自定义'));
  for (const description of [undefined, '', '## 摘要\n \n## 备注\n暂无', '## 摘要\n正文\n~~~\n## 备注\n伪标题\n~~~']) {
    assert.throws(() => checkIssueDescription('POST', '/api/issues', { description }), /暂无/);
    assert.throws(() => checkIssueDescription('PUT', '/api/issues/TEST-3', { description }), /摘要/);
  }
  checkIssueDescription('POST', '/api/issues', { description: valid });
  checkIssueDescription('PUT', '/api/issues/TEST-3', { status: 'in_review' });
  checkIssueDescription('POST', '/api/issues/TEST-3/comments', { content: 'ok' });
  checkIssueDescription('PUT', '/api/projects/id', { description: 'scope' });
});

test('review requires meaningful sections and a closed nonempty Mermaid fence, including on ordinary tasks', () => {
  const summary = '## 摘要\n核对数据\n## 备注\n暂无\n';
  const diagram = '~~~mermaid\r\nflowchart LR\r\nA --> B\r\n~~~';
  assert.equal(hasTaskSections('## 摘要\n暂无\n## 备注\n暂无'), false);
  checkReview(summary + diagram, [{ name: 'Product-Feature' }]);
  for (const bad of ['', '~~~mermaid\n~~~', '~~~mermaid\n暂无\n~~~', '~~~mermaid\n%% 注释\n~~~',
    '~~~mermaid\nflowchart LR', '````md\n' + diagram + '\n````', '~~~mermaid\nx\n~~']) {
    assert.throws(() => checkReview(summary + bad, []), /Mermaid/);
  }
  for (const name of ['Fix', 'FEATURE']) {
    assert.throws(() => checkReview(summary + '## 背景\n**暂无**。\n## 方案\n暂无\n' + diagram, [{ name }]), /背景、方案/);
    checkReview(summary + '## 背景\n数据缺失\n## 方案\n重试\n' + diagram, [{ name }]);
  }
  assert.throws(() => checkReview('', [{ name: 'Fix' }]), /摘要、背景、方案、备注.*Mermaid/);
});

test('review matches whole normalized aliases and honors replacement and opt-out', () => {
  const body = '## 摘要\n验证失败路径\n~~~mermaid\nflowchart LR\nA --> B\n~~~\n## 备注\n暂无';
  const review = (name, config) => checkReview(body, [{ name: 'Docs' }, { name }], config);
  for (const name of ['BugFix', 'bug fix', 'BUG-FIX', 'bug_fix', 'Bug', 'Hotfix', '修复', '缺陷修复', 'Enhancement', '新功能', '功能开发']) {
    assert.throws(() => review(name), /背景、方案/, name);
  }
  for (const name of ['Product-Fix', 'Fixes', 'bugfix docs', 'Other', '']) review(name);
  const custom = { taskTemplates: { detailedLabels: ['Repair Work'] } };
  review('Feature', custom);
  assert.throws(() => review('repair_work', custom), /背景、方案/);
  review('BugFix', { taskTemplates: { detailedLabels: [] } });
});
