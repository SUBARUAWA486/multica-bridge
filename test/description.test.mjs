import test from 'node:test';
import assert from 'node:assert/strict';
import { checkIssueDescription, hasTaskSections } from '../src/description.mjs';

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
