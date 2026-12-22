import { normalizeLabelName, templatePolicy } from './config.mjs';

// Enforce structure only. The user controls the wording and may supply links.
export const notesHint = '按任务提示 1–2 项有用信息，如复现条件、兼容范围或关联链接。建议精简，也可以默认填写“暂无”。';
export const descriptionHint = '必填 ## 摘要 和 ## 备注。命中四段式标签时在中间加 ## 背景 和 ## 方案，未知填暂无。' + notesHint;

export function detailedLabelMatcher(config) {
  const names = new Set(templatePolicy(config).detailedLabels.map(normalizeLabelName));
  return label => typeof label?.name === 'string' && names.has(normalizeLabelName(label.name));
}

// Ignore headings and nested diagram examples inside fenced code.
function inspect(text) {
  const sections = new Map();
  let lines, fence, diagram = false;
  for (const line of (typeof text === 'string' ? text : '').split(/\r?\n/)) {
    if (fence) {
      const end = line.trimEnd().replace(/^ {0,3}/, '');
      if (end.startsWith(fence.marker) && !end.replaceAll(fence.marker[0], '')) {
        if (fence.mermaid && fence.content) diagram = true;
        fence = undefined;
      } else if (line.trim()) {
        if (!fence.mermaid) lines?.push(line.trim());
        else if (!line.trimStart().startsWith('%%') && meaningful([line])) fence.content = true;
      }
      continue;
    }
    const start = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (start) {
      fence = { marker: start[1], mermaid: /^mermaid$/i.test(start[2].trim()) };
      continue;
    }
    const heading = /^##[ \t]+(.+)$/.exec(line);
    if (heading) {
      const name = heading[1].trim();
      lines = sections.get(name) ?? [];
      sections.set(name, lines);
    } else if (line.trim()) lines?.push(line.trim());
  }
  return { sections, diagram };
}

function meaningful(lines) {
  return lines?.some(line => {
    const content = line.replace(/[\s*_~`>。.!！-]/g, '');
    return content && content !== '暂无';
  });
}

export function hasTaskSections(text) {
  const { sections } = inspect(text);
  return Boolean(meaningful(sections.get('摘要')) && sections.get('备注')?.length);
}

export function checkReview(text, labels, config) {
  const { sections, diagram } = inspect(text);
  const required = (labels ?? []).some(detailedLabelMatcher(config)) ? ['摘要', '背景', '方案'] : ['摘要'];
  const missing = required.filter(name => !meaningful(sections.get(name)));
  if (!sections.get('备注')?.length) missing.push('备注（可填暂无）');
  if (!diagram) missing.push('Mermaid');
  if (missing.length) throw new Error('提交待审核前请补齐' + missing.join('、') + '。可将正文和状态一起提交，信息不足时一次询问。');
}

// Limit the guard to known issue writes. Comments, project descriptions,
// status-only changes and other API resources keep their own contracts.
export function checkIssueDescription(method, pathname, body) {
  const create = method === 'POST' && /^\/api\/issues\/?$/.test(pathname);
  const edit = ['PUT', 'PATCH'].includes(method) && /^\/api\/issues\/[^/]+\/?$/.test(pathname)
    && Object.hasOwn(body ?? {}, 'description');
  if ((create || edit) && !hasTaskSections(body?.description)) throw new Error(descriptionHint);
}
