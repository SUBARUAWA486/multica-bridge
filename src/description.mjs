// Enforce structure only. The user controls the wording and may supply links.
export const notesHint = '按任务提示 1–2 项有用信息，如复现条件、兼容范围或关联链接。建议精简，也可以默认填写“暂无”。';
export const descriptionHint = '必须包含非空的 ## 摘要 和 ## 备注。' + notesHint;

export function hasTaskSections(text) {
  if (typeof text !== 'string') return false;
  const sections = new Set();
  let section, fence;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      const end = line.trim();
      if (end.startsWith(fence) && !end.replaceAll(fence[0], '')) fence = undefined;
      continue;
    }
    const heading = /^##[ \t]+(.+)$/.exec(line);
    if (heading) {
      section = heading[1].trim();
      continue;
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (section && line.trim()) sections.add(section);
  }
  return sections.has('摘要') && sections.has('备注');
}

// Limit the guard to known issue writes. Comments, project descriptions,
// status-only changes and other API resources keep their own contracts.
export function checkIssueDescription(method, pathname, body) {
  const create = method === 'POST' && /^\/api\/issues\/?$/.test(pathname);
  const edit = ['PUT', 'PATCH'].includes(method) && /^\/api\/issues\/[^/]+\/?$/.test(pathname)
    && Object.hasOwn(body ?? {}, 'description');
  if ((create || edit) && !hasTaskSections(body?.description)) throw new Error(descriptionHint);
}
