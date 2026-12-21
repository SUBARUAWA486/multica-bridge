// Keep the patch in inert templates. Only the selected file participates in layout.
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('`', '&#96;');

const css = `
:host{display:grid;grid-template-columns:minmax(0,1fr);color:var(--foreground,#232a35);font:13px/1.5 system-ui;--line:color-mix(in srgb,currentColor 14%,transparent)}
:host([expanded]){grid-template-columns:15% minmax(0,1fr)}
*{box-sizing:border-box}
nav{min-width:0;max-height:390px;overflow:auto}
button{display:flex;align-items:center;gap:6px;width:100%;min-height:60px;text-align:left;padding:10px;border:0;color:inherit;font:inherit;background:none;cursor:pointer}
button+button{border-top:1px solid var(--line)}
button:hover{background:color-mix(in srgb,currentColor 5%,transparent)}
button[aria-pressed=true]{box-shadow:inset 3px 0 #5488df;background:#508af515}
strong,footer{overflow-wrap:anywhere}
small{margin-left:auto;white-space:nowrap}
:host([expanded]) button{display:grid;grid-template-columns:minmax(0,1fr);padding:10px 6px;font-size:12px}
:host([expanded]) small{margin:0;white-space:normal;font-size:11px}
b{color:#16834e}em{color:#c03b43;font-style:normal}
@media(prefers-color-scheme:dark){b{color:#65dba0}em{color:#ff8993}}
main:empty{display:none}
main{display:grid;grid-template-rows:auto minmax(0,1fr);min-width:0;height:390px;border-left:1px solid var(--line)}
footer{font:11px/18px monospace;opacity:.78;padding:6px 10px}
section{overflow:auto;border-top:1px solid var(--line)}
pre{font:12px/20px ui-monospace,Menlo,monospace;width:max-content;min-width:100%;margin:0}
span{display:block;padding-right:14px}
i{display:inline-block;width:90px;text-align:right;padding-right:8px;font-style:normal;opacity:.6;user-select:none;border-right:1px solid var(--line);margin-right:8px}
.add{background:#19b76220}.del{background:#f44a5820}.meta{background:#4989ff18;padding-left:10px}
@media(min-height:481px){main{height:100vh;height:100dvh}nav{max-height:100dvh}footer{padding-right:84px;min-height:42px}}
`;

// Multica caps the inline preview at 480px. A taller frame uses the available viewport.
function mount() {
  const host = document.getElementById('card');
  const root = host.attachShadow({ mode: 'open' });
  root.append(document.getElementById('layout').content.cloneNode(true));
  const pane = root.querySelector('main');
  const buttons = [...root.querySelectorAll('button')];
  function select(index) {
    pane.replaceChildren();
    host.toggleAttribute('expanded', index >= 0);
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    if (index < 0) return;
    pane.append(document.getElementById('file' + index).content.cloneNode(true));
    const pre = pane.querySelector('pre');
    const lines = pre.textContent.split('\n');
    pre.replaceChildren();
    let left, right;
    for (const line of lines) {
      const row = document.createElement('span');
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (hunk) {
        left = Number(hunk[1]);
        right = Number(hunk[2]);
      }
      if (left === undefined || !/^[+ -]/.test(line)) row.className = 'meta';
      else {
        const add = line.startsWith('+'), del = line.startsWith('-');
        row.className = add ? 'add' : del ? 'del' : '';
        const numbers = document.createElement('i');
        numbers.textContent = String(add ? '' : left++).padStart(5) + ' ' + String(del ? '' : right++).padStart(5);
        row.append(numbers);
      }
      row.append(line);
      pre.append(row);
    }
  }
  buttons.forEach((button, i) => {
    button.onclick = () => select(button.getAttribute('aria-pressed') === 'true' ? -1 : i);
  });
  root.addEventListener('keydown', event => { if (event.key === 'Escape') select(-1); });
  const enlarged = matchMedia('(min-height:481px)');
  function fit() { if (enlarged.matches && !pane.firstChild) select(0); }
  enlarged.addEventListener('change', fit);
  fit();
}

export function diffHeading(commit) {
  return [
    '提交 `' + commit + '`',
    '',
    '```html title="改动文件"',
  ].join('\n');
}

export function diffComment(commit, files) {
  const names = files.map(file => file.path.split('/').pop());
  const buttons = files.map(({ path, added, deleted }, i) => {
    const label = names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : path;
    const stats = added === '-' ? '二进制' : `<b>+${added}</b> <em>−${deleted}</em>`;
    return `<button aria-pressed="false" aria-controls="diff"><strong>${escape(label)}</strong><small>${stats}</small></button>`;
  });
  const panes = files.map(({ path, patch }, i) =>
    `<template id="file${i}"><footer>${escape(path)}</footer><section tabindex="0"><pre>${escape(patch)}</pre></section></template>`);
  return [
    diffHeading(commit),
    '<style>body{margin:0}</style><div id="card"></div>',
    `<template id="layout"><style>${css}</style><nav aria-label="改动文件">${buttons.join('')}</nav><main id="diff"></main></template>`,
    ...panes,
    `<script>(${mount.toString()})();</script>`,
    '```',
    '',
    `<!-- multica-bridge:diff:${commit} -->`
  ].join('\n');
}
