// Shared building blocks for the mockups. Everything returns an HTML string.
import { readFileSync } from 'node:fs'
const ICONS = new URL('../../../node_modules/lucide-react/dist/esm/icons/', import.meta.url)
const cache = {}
export function i(name, cls = '') {
  if (!cache[name]) {
    let src = readFileSync(new URL(name + '.mjs', ICONS), 'utf8')
    const alias = !src.includes('__iconData = ') && src.match(/from '\.\/(.+?\.mjs)'/) // renamed icons re-export the new file
    if (alias) src = readFileSync(new URL(alias[1], ICONS), 'utf8')
    const { node } = new Function('return ' + src.match(/__iconData = (\{[\s\S]*?\n\});/)[1])()
    cache[name] = node.map(([t, { key, ...a }]) => `<${t} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('')
  }
  return `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${cache[name]}</svg>`
}
export const NAMES = { Cl: 'Claude Code', Cx: 'Codex', Ag: 'Antigravity' }
export const ag = (a, l = '') => `<span class="ag ${l}" title="${NAMES[a]}">${a}</span>`
// Three pulls, one crossbar, one load. In the title bar the hitch is lit only while an agent waits for you.
export const mark = (size = 24, cls = 'mark', ink = 'currentColor', sig = '#f2c12e') =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="${ink}" d="M3 2v12h18V2h-4v8h-3V2h-4v8H7V2z"/><path fill="${sig}" d="M10 16h4v6h-4z"/></svg>`
export const btn = (label, cls = '', href) => (href ? `<a class="btn ${cls}" href="${href}">${label}</a>` : `<button class="btn ${cls}">${label}</button>`)
export const ic = (icon, label, { on, href, extra = '' } = {}) =>
  href ? `<a class="ic ${on ? 'on' : ''}" href="${href}" title="${label}" aria-label="${label}">${i(icon)}${extra}</a>`
       : `<button class="ic ${on ? 'on' : ''}" title="${label}" aria-label="${label}">${i(icon)}${extra}</button>`

export function doc(title, body, { css = 'app.css', depth = '../', cls = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} – Drawbar</title>
<link rel="icon" href="${depth}assets/logo/app-icon.svg">
<link rel="stylesheet" href="${depth}assets/${css}">
<script src="${depth}assets/theme.js"></script>
</head>
<body class="${cls}">
${body}
</body>
</html>
`
}
export const titlebar = (project = 'ferrywell', lit) => `<header class="title">${mark(18, 'mark', 'currentColor', lit ? '#f2c12e' : 'var(--ink-3)')}
${project ? `<a class="proj" href="launch.html" title="Switch project">${project}${i('chevron-down', 's')}</a><span class="dim">C:\\dev\\${project}</span>` : '<b style="color:var(--ink)">Drawbar</b>'}
<span class="sp"></span><div class="wbtn"><span>${i('minus')}</span><span>${i('square')}</span><span>${i('x')}</span></div></header>`

/* ---- rail ---- */
const status = { work: '<span class="spin" title="Working"></span>', need: '<span class="turn" title="Needs you"></span>', done: i('check', 's'), idle: '' }
export const ses = (a, name, st, kind = 'idle', { on, href = 'workspace.html' } = {}) =>
  `<a class="ses ${on ? 'on' : ''}" href="${href}">${ag(a)}<span class="nm ell">${name}</span>${status[kind]}<span class="st ell">${st}</span></a>`
export const need = (a, name, st, o) => `<div class="need">${ses(a, name, st, 'need', { href: 'approval.html', ...o })}<div class="act">${btn('Approve', 'sig sm')}${btn('Deny', 'no sm')}</div></div>`
export const foot = `<div class="foot">${ic('settings', 'Settings', { href: 'settings-agents.html' })}<button class="ic" data-theme title="Switch theme" aria-label="Switch theme">${i('sun-moon')}</button>${ic('arrow-left-right', 'Move Dock to the other side', { href: 'dock-right.html' })}${ic('panel-left-close', 'Hide Dock (Ctrl+B)', { href: 'dock-hidden.html' })}</div>`
export function rail({ need: n = need('Ag', 'Nav overlap on mobile', 'Edit src/components/Nav.tsx'), work = '', done = '', active = 'cl' } = {}) {
  work ||= ses('Cl', 'Sold-out sailings', 'Editing SailingRow.tsx', 'work', { on: active === 'cl' })
  done ||= ses('Cx', 'Fare calculator tests', '2 files changed, not reviewed', 'done', { on: active === 'cx' }) + ses('Cl', 'Timetable import', 'Finished 40 min ago', 'done')
  return `<nav class="rail" aria-label="Sessions"><a class="new" href="new-session.html">${i('plus')}New session<span class="sp"></span></a>
${n ? `<div class="grp">Needs you</div>${n}` : ''}<div class="grp">Working</div>${work}<div class="grp">Finished</div>${done}${foot}</nav>`
}
export const slimRail = (open) => `<nav class="rail slim" aria-label="Sessions">
<a class="cell" href="approval.html" title="Nav overlap on mobile: needs you">${ag('Ag')}<span class="turn badge"></span></a>
<a class="cell" href="workspace.html" title="Sold-out sailings: working">${ag('Cl')}<span class="spin badge"></span></a>
<a class="cell" href="workspace.html" title="Fare calculator tests: finished">${ag('Cx')}</a>
<a class="cell" href="workspace.html" title="Timetable import: finished">${ag('Cl')}</a>
<a class="cell" href="new-session.html" title="New session" aria-label="New session">${i('plus')}</a>
<div class="foot">${ic('settings', 'Settings', { href: 'settings-agents.html' })}${ic('panel-left-open', 'Show Dock (Ctrl+B)', { href: 'workspace.html', on: open })}</div></nav>`

/* ---- agent panel ---- */
export const composer = ({ agent = 'Cl', top = '', text = '', model = 'Opus 5.5, High', mode = 'Ask', stop, menu = '', modeOn, modelOn, ph, off } = {}) => `<div class="comp">${top ? `<div class="chips">${top}</div>` : ''}${menu}
<textarea aria-label="Prompt" placeholder="${ph || `Ask ${NAMES[agent]}`}">${text}</textarea>
<div class="bar">${ic('at-sign', 'Mention a file (@)')}<span class="sp"></span><button class="txt ${modelOn ? 'on' : ''}" title="Model and effort">${model}</button><button class="txt ${modeOn ? 'on' : ''}" title="Permission mode">${i(mode === 'Full auto' ? 'shield-alert' : 'shield', 's')}${mode}</button>${stop ? `<button class="send stop" title="Stop (Esc)" aria-label="Stop">${i('square', 's')}</button>` : ''}<button class="send" title="Send (Enter)" aria-label="Send" ${off ? 'disabled' : ''}>${i('arrow-up')}</button></div></div>`
export const head = (name, badges = '') => `<header class="ph"><button class="nm" title="Switch session"><span class="ell">${name}</span>${i('chevron-down', 's')}</button>${badges}<span class="sp"></span>${ic('ellipsis', 'Session menu')}${ic('minus', 'Minimize to the list')}</header>`
export const panel = ({ name = 'Sold-out sailings', badges, chat = '', comp = composer(), over = '' } = {}) => `<section class="panel" aria-label="${name}">${head(name, badges)}<div class="chat">${chat}</div>${comp}${over}</section>`
export const tool = (icon, verb, arg, meta = '', out = '') => `<li><div class="row">${i(icon, 's')}<b style="font-weight:500">${verb}</b><code class="ell mid">${arg}</code><span class="sp"></span><span class="dim">${meta}</span></div>${out}</li>`
export const tools = (label, items, open) => `<details class="tools" ${open ? 'open' : ''}><summary>${label}${i('chevron-down', 's chev')}</summary><ol>${items}</ol></details>`
export const PATCH = `<pre class="patch"><div class="dim">@@ -18,7 +18,9 @@ export function SailingRow</div><div>   const soldOut = sailing.seats === 0</div><div class="d">-  return &lt;tr&gt;</div><div class="a">+  return &lt;tr data-sold-out={soldOut}&gt;</div><div class="d">-      &lt;button&gt;Book&lt;/button&gt;</div><div class="a">+      &lt;button disabled={soldOut}&gt;</div><div class="a">+        {soldOut ? 'Sold out' : 'Book'}</div><div class="a">+      &lt;/button&gt;</div></pre>`
export const diff = (open) => `<details class="diff" ${open ? 'open' : ''}><summary>${i('file-diff', 's')}<b style="font-weight:600">2 files changed</b><span class="add">+9</span><span class="del">−2</span><span class="sp"></span><span class="mid">Review</span>${i('chevron-down', 's chev')}</summary>
<details class="file" ${open ? 'open' : ''}><summary class="fh"><code class="ell">src/components/SailingRow.tsx</code><span class="sp"></span><span class="add">+4</span><span class="del">−2</span></summary>${PATCH}</details>
<details class="file"><summary class="fh"><code class="ell">src/styles/table.css</code><span class="sp"></span><span class="add">+5</span><span class="del">−0</span></summary><pre class="patch"><div class="a">+tr[data-sold-out='true'] {</div><div class="a">+  color: var(--slate-500);</div><div class="a">+}</div></pre></details></details>`
export const me = (text, notes = []) => `<div class="me">${notes.length ? `<ul>${notes.map((n, k) => `<li><span class="pin sent">${k + 1}</span>${n}</li>`).join('')}</ul>` : ''}${text}</div>`
export const ask = ({ who = 'Antigravity', q = 'Edit Nav.tsx?', why = 'Antigravity wants to change one file.', cmd = 'src/components/Nav.tsx\n+ z-index: 10;' } = {}) => `<section class="ask" aria-label="Permission request"><h2>${q}</h2><p>${why}</p><pre>${cmd}</pre><div class="row">${btn('Approve', 'sig')}${btn('Deny', 'no')}${btn('Approve for this session', 'q')}</div></section>`
export const CHAT = me('Sold-out sailings still look bookable. Dim the row and turn off the button.', ['Row looks the same as the others', 'Button still says Book'])
  + '<p>The row never checks how many seats are left. I’ll read the component and its styles first.</p>'
  + tools('Read 3 files', tool('file', 'Read', 'src/components/SailingRow.tsx', '46 lines') + tool('file', 'Read', 'src/styles/table.css', '112 lines') + tool('search', 'Search', '"seats" in src/', '7 matches'))
  + '<p><span class="ref">SailingRow</span> gets <span class="ref">sailing.seats</span> but ignores it. I’ll mark the row when it reaches zero, then style that state.</p>' + diff()
  + '<div class="busy"><span class="spin"></span>Running the table tests</div>'

/* ---- stage ---- */
export const sbar = ({ mode = 'app', target = 'Web', live = '', url = 'localhost:5173', right = '', on = {}, menu = '', restart, err } = {}) => `<div class="sbar"><div class="seg" role="group" aria-label="Stage mode"><a class="${mode === 'app' ? 'on' : ''}" href="workspace.html">App</a><a class="${mode === 'canvas' ? 'on' : ''}" href="canvas.html">Canvas</a></div>
${mode === 'app' ? `<a class="tgt ${on.target ? 'on' : ''}" href="targets.html" title="Choose what the Stage shows"><span class="live ${live}"></span>${target}${i('chevron-down', 's')}</a>
<div class="url ${on.url ? 'on' : ''}"><span class="ell">${url}</span><span class="sp"></span>${url.includes('localhost') ? ic('chevron-down', 'Detected URLs', { href: 'urls.html', on: on.url }) : ''}</div>${restart ? btn(i('rotate-cw', 's') + 'Restart to see changes', 'sm') : ic('rotate-cw', 'Reload')}` : '<span class="sp"></span>'}
${right || `<a class="btn q ${on.ann ? 'on' : ''}" href="annotate.html">${i('message-square-plus')}Annotate</a>${mode === 'app' ? `<a class="btn q" href="recording.html" title="Record (Ctrl+Shift+R)">${i('circle-dot')}Record</a>` : ''}`}
${ic('terminal', 'Console', { href: 'console.html', on: on.con, extra: err ? '<span class="e"></span>' : '' })}${menu}</div>`
export const stage = ({ bar = sbar(), sub = '', view = '', after = '' } = {}) => `<main class="stage" aria-label="Stage">${bar}${sub}<div class="view">${view}</div>${after}</main>`
export const win = ({ rail: r = rail(), dock = panel({ chat: CHAT, comp: composer({ stop: true }) }), stage: s, cls = '', project } = {}) =>
  `<div class="win">${titlebar(project, (r + dock).includes('"turn'))}<div class="work ${cls}">${r}${dock ? `<aside class="dock" aria-label="Dock">${dock}</aside>` : ''}${s}</div></div>`
export const page = (inner, project = '') => `<div class="win">${titlebar(project)}<main class="page">${inner}</main></div>`
export const sheet = (title, lead, items) => `<main class="sheet"><header><h1>${title}</h1><p>${lead}</p></header><div class="grid">${items.map(([t, d, h]) => `<figure><figcaption>${t}<span>${d}</span></figcaption>${h}</figure>`).join('\n')}</div></main>`
