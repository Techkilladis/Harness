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
export const ag = (a, l = '') => `<span class="ag a-${a} ${l}" title="${NAMES[a]}">${a}</span>`
// The line. Colour says which agent, shape says what is happening. Same shapes everywhere, drawn small here and at full length by line.js.
const SHAPE = {
  work: ['M2 8H34', 'Working'],
  need: ['M2 8q2-5 4 0t4 0 4 0 4 0 4 0 4 0 4 0 4 0', 'Waiting for you'],
  done: ['M2 8H32M32 3V13', 'Finished'],
  idle: ['M2 8h1M9 8h1M16 8h1M23 8h1M30 8h1', 'Not running'],
  fail: ['M2 8H13M23 8H34M15 12l6-8', 'Stopped by a problem'],
}
export const ln = (a, s = 'work', cls = '') => `<svg class="ln a-${a} ${cls}" viewBox="0 0 36 16" role="img" aria-label="${NAMES[a]}: ${SHAPE[s][1]}"><path d="${SHAPE[s][0]}"/></svg>`
// Three lines pulling together. The middle one is waiting for you.
export const mark = (size = 24, cls = 'mark', c = ['currentColor', 'currentColor', 'currentColor']) =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="2.7" stroke-linecap="round" aria-hidden="true"><path stroke="${c[0]}" d="M3 3v18"/><path stroke="${c[1]}" d="M12 3c5 3 5 6 0 9s-5 6 0 9"/><path stroke="${c[2]}" d="M21 3v18"/></svg>`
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
<script src="${depth}assets/line.js" defer></script>
</head>
<body class="${cls}">
${body}
</body>
</html>
`
}
const wbtn = `<div class="wbtn" aria-hidden="true"><span>${i('minus')}</span><span>${i('square')}</span><span>${i('x')}</span></div>`
export const bar = (project = 'ferrywell', tabs = '', tools = '') => `<header class="topbar">${project ? `<a class="proj" href="launch.html" title="Switch project">${mark(20)}<b>${project}</b>${i('chevron-down', 's')}</a>` : `<span class="proj">${mark(20)}<b>Drawbar</b></span>`}${tabs}<span class="sp"></span>${tools}${wbtn}</header>`

/* ---- sessions: one tab each, in the top bar ---- */
export const ses = (a, name, st, kind = 'idle', { on, href = 'workspace.html', act = '' } = {}) =>
  `<div class="tab a-${a} s-${kind} ${on ? 'on' : ''}" data-s="${kind}"><a class="tb" href="${href}" title="${name}. ${NAMES[a]}: ${st}">${ln(a, kind)}<span class="nm ell">${name}</span><span class="st ell">${st}</span></a>${act}</div>`
export const need = (a, name, st, o) => ses(a, name, st, 'need', { href: 'approval.html', act: `<span class="act"><button class="btn ink sm" data-do="approve">Approve</button><button class="btn q sm" data-do="deny">Deny</button></span>`, ...o })
export const dockTools = (o = {}) => `<div class="tools-r">${o.hidden ? ic('panel-right-open', 'Show Dock (Ctrl+B)', { href: 'workspace.html', on: 1 }) : ic('arrow-left-right', 'Move Dock to the other side', { href: o.left ? 'workspace.html' : 'dock-left.html' }) + ic('panel-right-close', 'Hide Dock (Ctrl+B)', { href: 'dock-hidden.html' })}<button class="ic" data-theme title="Switch theme" aria-label="Switch theme">${i('sun-moon')}</button>${ic('settings', 'Settings', { href: 'settings-agents.html' })}</div>`
export function rail({ need: n = need('Ag', 'Nav overlap on mobile', 'Edit Nav.tsx?'), work = '', done = '', active = 'cl', more = '' } = {}) {
  work ||= ses('Cl', 'Sold-out sailings', 'Editing SailingRow.tsx', 'work', { on: active === 'cl' })
  done ||= ses('Cx', 'Fare calculator tests', '2 files to review', 'done', { on: active === 'cx' })
  return `<nav class="tabs" aria-label="Sessions">${n}${work}${done}${more}${ic('plus', 'New session', { href: 'new-session.html' })}</nav>`
}

/* ---- agent panel ---- */
export const composer = ({ agent = 'Cl', top = '', text = '', model = 'Opus 5.5, High', mode = 'Ask', stop, menu = '', modeOn, modelOn, ph, off } = {}) => `<div class="comp">${top ? `<div class="chips">${top}</div>` : ''}${menu}
<textarea aria-label="Prompt" placeholder="${ph || `Ask ${NAMES[agent]}`}">${text}</textarea>
<div class="bar">${ic('at-sign', 'Mention a file (@)')}<span class="sp"></span><button class="txt ${modelOn ? 'on' : ''}" title="Model and effort">${model}</button><button class="txt ${modeOn ? 'on' : ''}" title="Permission mode">${i(mode === 'Full auto' ? 'shield-alert' : 'shield', 's')}${mode}</button>${stop ? `<button class="send stop" title="Stop (Esc)" aria-label="Stop">${i('square', 's')}</button>` : ''}<button class="send" title="Send (Enter)" aria-label="Send" ${off ? 'disabled' : ''}>${i('arrow-up')}</button></div></div>`
export const AGENT = { 'Nav overlap on mobile': 'Ag', 'Fare calculator tests': 'Cx' }
export const head = (name, badges = '') => `<header class="ph"><button class="nm" title="Switch session"><span class="ell">${name}</span>${i('chevron-down', 's')}</button>${badges}<span class="sp"></span>${ic('ellipsis', 'Session menu')}${ic('minus', 'Minimize to the list')}</header>`
export const panel = ({ name = 'Sold-out sailings', badges, chat = '', comp = composer(), over = '' } = {}) => `<section class="panel a-${AGENT[name] || 'Cl'}" aria-label="${name}">${head(name, badges)}<div class="chat">${chat}</div>${comp}${over}</section>`
export const tool = (icon, verb, arg, meta = '', out = '') => `<li><div class="row">${i(icon, 's')}<b style="font-weight:500">${verb}</b><code class="ell mid">${arg}</code><span class="sp"></span><span class="dim">${meta}</span></div>${out}</li>`
export const tools = (label, items, open) => `<details class="tools" ${open ? 'open' : ''}><summary>${label}${i('chevron-down', 's chev')}</summary><ol>${items}</ol></details>`
export const PATCH = `<pre class="patch"><div class="dim">@@ -18,7 +18,9 @@ export function SailingRow</div><div>   const soldOut = sailing.seats === 0</div><div class="d">-  return &lt;tr&gt;</div><div class="a">+  return &lt;tr data-sold-out={soldOut}&gt;</div><div class="d">-      &lt;button&gt;Book&lt;/button&gt;</div><div class="a">+      &lt;button disabled={soldOut}&gt;</div><div class="a">+        {soldOut ? 'Sold out' : 'Book'}</div><div class="a">+      &lt;/button&gt;</div></pre>`
export const diff = (open) => `<details class="diff" ${open ? 'open' : ''}><summary>${i('file-diff', 's')}<b style="font-weight:600">2 files changed</b><span class="add">+9</span><span class="del">−2</span><span class="sp"></span><span class="mid">Review</span>${i('chevron-down', 's chev')}</summary>
<details class="file" ${open ? 'open' : ''}><summary class="fh"><code class="ell">src/components/SailingRow.tsx</code><span class="sp"></span><span class="add">+4</span><span class="del">−2</span></summary>${PATCH}</details>
<details class="file"><summary class="fh"><code class="ell">src/styles/table.css</code><span class="sp"></span><span class="add">+5</span><span class="del">−0</span></summary><pre class="patch"><div class="a">+tr[data-sold-out='true'] {</div><div class="a">+  color: var(--slate-500);</div><div class="a">+}</div></pre></details></details>`
export const me = (text, notes = []) => `<div class="me">${notes.length ? `<ul>${notes.map((n, k) => `<li><span class="pin sent">${k + 1}</span>${n}</li>`).join('')}</ul>` : ''}${text}</div>`
export const ask = ({ who = 'Antigravity', q = 'Edit Nav.tsx?', why = 'Antigravity wants to change one file.', cmd = 'src/components/Nav.tsx\n+ z-index: 10;' } = {}) => `<section class="ask" data-q="${q}" aria-label="Permission request"><h2>${q}</h2><p>${why}</p><pre>${cmd}</pre><div class="row"><button class="btn ink" data-do="approve">Approve</button><button class="btn" data-do="deny">Deny</button><button class="btn q" data-do="approve">Approve for this session</button></div></section>`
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
export const win = ({ rail: r = rail(), dock = panel({ chat: CHAT, comp: composer({ stop: true }) }), stage: s, cls = '', project, extra = '' } = {}) =>
  `<div class="win">${bar(project, r, dockTools({ hidden: !dock, left: cls.includes('left') }))}<div class="work ${cls}">${s}${dock ? `<aside class="dock" aria-label="Dock">${dock}</aside>` : ''}</div></div>${extra}`
export const page = (inner, project = '') => `<div class="win">${bar(project, '', `<div class="tools-r"><button class="ic" data-theme title="Switch theme" aria-label="Switch theme">${i('sun-moon')}</button></div>`)}<main class="page">${inner}</main></div>`
export const sheet = (title, lead, items) => `<main class="sheet"><header><h1>${title}</h1><p>${lead}</p></header><div class="grid">${items.map(([t, d, h]) => `<figure><figcaption>${t}<span>${d}</span></figcaption>${h}</figure>`).join('\n')}</div></main>`
