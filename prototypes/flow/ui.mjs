// The whole redesign as one function: render(state) returns the HTML for that moment of the app.
// build.mjs calls it for each static Frame, and inlines this file into the clickable Frame.

const PATHS = {
  plus: '<path d="M8 3v10M3 8h10"/>',
  down: '<path d="m4.500 6.500 3.500 3.500 3.500-3.500"/>',
  left: '<path d="M9.500 4 5.500 8l4 4"/>',
  up: '<path d="M8 13V3M3.500 7.500 8 3l4.500 4.500"/>',
  x: '<path d="m4 4 8 8M12 4l-8 8"/>',
  check: '<path d="m3.500 8.500 3 3 6-7"/>',
  search: '<circle cx="7" cy="7" r="4"/><path d="m10 10 3.500 3.500"/>',
  sliders: '<path d="M2 5h6.500M12.500 5H14M2 11h1.500M7.500 11H14"/><circle cx="10.500" cy="5" r="2"/><circle cx="5.500" cy="11" r="2"/>',
  shield: '<path d="M8 1.800 13 3.600v4c0 3.200-2 5.400-5 6.600-3-1.200-5-3.400-5-6.600v-4z"/>',
  folder: '<path d="M2 12.500v-9h4l1.500 2H14v7z"/>',
  reload: '<path d="M13 8a5 5 0 1 1-1.500-3.500L13 6M13 3v3h-3"/>',
  note: '<path d="M2.500 3h11v8H8l-3 2.500V11H2.500z"/>',
  more: '<path d="M3.500 8h.01M8 8h.01M12.500 8h.01" stroke-width="2.200"/>',
  stop: '<rect x="4.500" y="4.500" width="7" height="7" rx="1.500" fill="currentColor"/>',
  minus: '<path d="M3 8h10"/>',
  play: '<path d="M5 3.500v9l7-4.500z"/>',
}
const i = (name) => `<svg viewBox="0 0 16 16" aria-hidden="true">${PATHS[name]}</svg>`
/** A button. `go` is the action the clickable Frame runs. */
const b = (html, cls = '', go = '', attrs = '') =>
  `<button type="button"${cls ? ` class="${cls}"` : ''}${go ? ` data-go="${go}"` : ''}${attrs ? ` ${attrs}` : ''}>${html}</button>`
const ib = (icon, label, go = '', cls = '') => b(i(icon), `ib${cls ? ` ${cls}` : ''}`, go, `aria-label="${label}" title="${label}"`)
const spin = '<span class="spin" role="img" aria-label="Working"></span>'
const dot = '<span class="dot" role="img" aria-label="Needs you"></span>'

/* ------------------------------------------------- content ------------------------------------------------- */

const REQUEST = 'Sold-out sailings still look bookable. Dim the row and turn off the button.'
const CHATS = {
  sold: { name: 'Sold-out sailings', project: 'ferrywell', agent: 'Claude Code', model: 'Opus 5.6 Medium' },
  nav: { name: 'Nav overlap on mobile', project: 'ferrywell', agent: 'Antigravity', model: 'Gemini Pro High', needs: 'Approve edit' },
  export: { name: 'Export notes to PDF', project: 'harbour-notes', agent: 'Claude Code', model: 'Opus 5.6 Medium', needs: 'Sign in' },
  weekly: { name: 'Weekly table view', project: 'tide-tables', agent: 'Claude Code', model: 'Opus 5.6 Medium', busy: true, ask: 'Show the whole week as one table, with high and low water for each day.', steps: ['Group the tides by day', 'Build the week table', 'Check the clock change in March'], at: 1 },
  fare: { name: 'Fare calculator tests', project: 'ferrywell', agent: 'Codex', model: 'GPT Codex High', ask: 'Add tests for child and vehicle fares.', reply: 'I added 11 tests covering child, infant and vehicle fares. They all pass.' },
  oban: { name: 'Oban low tide is an hour off', project: 'tide-tables', agent: 'Codex', model: 'GPT Codex High', ask: 'Low tide at Oban is an hour out.', reply: 'The times were read as summer time all year. They now follow the date, and Oban matches the printed table.' },
  crane: { name: 'Crane check photos', project: 'harbour-notes', agent: 'Codex', model: 'GPT Codex High', ask: 'Let me add photos to a crane check.', reply: 'Each crane check now takes up to six photos.' },
}
const needsYou = (s) => Object.keys(CHATS).filter((id) => CHATS[id].needs && !s.settled.includes(id))
const isBusy = (s, id) => (id === 'sold' ? s.turn === 'working' : id === 'nav' ? s.settled.includes('nav') : !!CHATS[id].busy)
const mark = (s, id) => (needsYou(s).includes(id) ? dot : isBusy(s, id) ? spin : '')
const HOST = { ferrywell: 'localhost:5173', 'tide-tables': 'localhost:4321', 'harbour-notes': 'localhost:3000' }

/* ------------------------------------------- the user's own apps ------------------------------------------- */

const TRIPS = [
  ['07:15', 'Isle of Lewis', '4 h 45', '62 left'],
  ['09:40', 'Clansman', '4 h 50', 'None left'],
  ['13:30', 'Isle of Lewis', '4 h 45', '118 left'],
  ['16:10', 'Lord of the Isles', '5 h 05', '34 left'],
  ['18:55', 'Clansman', '4 h 50', '141 left'],
]
function ferry({ fixed = true, small = false, pin = 0, pinned = false, writing = false, next = false } = {}) {
  const rows = TRIPS.map(([time, ship, length, seats], n) => {
    const out = n === 1 && fixed
    const marked = n === pin && (pinned || writing)
    return `<div class="trip${out ? ' out' : ''}${n === pin && writing ? ' picked' : ''}" data-row="${n}"><span>${time}</span><span>${ship}${small ? `<br>${seats}` : ''}</span>${small ? '' : `<span>${length}</span><span>${seats}</span>`}<span class="bk">${out ? (next ? 'Next 13:30' : 'Sold out') : 'Book'}</span>${marked ? '<span class="pin">1</span>' : ''}</div>`
  }).join('')
  return `<div class="fw${small ? ' small' : ''}"><div class="top"><b>Ferrywell</b><span>Sailings</span><span>Fares</span><span>Ports</span></div><div class="hero"><strong>Every crossing to the Outer Isles</strong><div class="pick"><span>Oban</span><span>Barra</span><span>Fri 9 January</span><span class="bk">Find sailings</span></div></div>${rows}</div>`
}
const tides = () => `<div class="tt"><h3>Oban, this week</h3><div class="tr th"><span>Day</span><span>High</span><span>Low</span><span>High</span><span>Low</span></div>${[
  ['Mon 5', '05:52', '11:48', '18:10', '00:21'], ['Tue 6', '06:31', '12:30', '18:49', '00:59'], ['Wed 7', '07:09', '13:12', '19:28', '01:37'],
  ['Thu 8', '07:48', '13:55', '20:09', '02:16'], ['Fri 9', '08:29', '14:41', '20:53', '02:57'], ['Sat 10', '09:14', '15:31', '21:43', '03:41'], ['Sun 11', '10:06', '16:28', '22:44', '04:31'],
].map((r) => `<div class="tr">${r.map((c) => `<span>${c}</span>`).join('')}</div>`).join('')}</div>`
const notes = () => `<div class="tt hn"><h3>Harbour notes</h3>${[['Crane check, east quay', 'Hook latch replaced. Load test booked for Friday.'], ['Fuel berth', 'Hose reel sticks in the cold. Spare on order.'], ['Night watch', 'Two late arrivals, both moored by 23:40.'], ['Slipway', 'Weed cleared on the lower third.']].map(([t, d]) => `<div class="nt"><b>${t}</b><p>${d}</p></div>`).join('')}</div>`

/* -------------------------------------------------- header ------------------------------------------------- */

function header(s) {
  const tabs = s.open.map((id) => {
    const on = s.screen === 'work' && s.active === id
    const c = CHATS[id]
    return `<div class="tab${on ? ' on' : ''}">${b(`${mark(s, id)}<span>${c.name}</span>`, '', `tab:${id}`, `role="tab" aria-selected="${on}" title="${c.name}, ${c.project}, ${c.agent}"`)}${ib('x', `Close ${c.name}`, `close:${id}`)}</div>`
  })
  const fresh = s.screen === 'home' && s.open.length > 0
  if (fresh) tabs.push(`<div class="tab on">${b('<span>New chat</span>', '', '', 'role="tab" aria-selected="true"')}</div>`)
  const count = needsYou(s).length
  return `<header class="bar">${s.open.length ? `<div class="tabs" role="tablist" aria-label="Open chats">${tabs.join('')}</div>${fresh ? '' : ib('plus', 'New chat (Ctrl+T)', 'home')}` : '<b class="brand">Harness</b>'}<span class="grow"></span>${count ? b(`${dot}${count} ${count === 1 ? 'needs' : 'need'} you`, '', 'search') : ''}${b(`${i('search')}Search chats<span>Ctrl+K</span>`, 'kbd', 'search')}${ib('sliders', 'Settings', 'settings')}</header>`
}

/* --------------------------------------------------- home -------------------------------------------------- */

function home(s) {
  const tiles = ['nav', 'export', 'weekly', 'fare'].map((id) => {
    const c = CHATS[id]
    const state = needsYou(s).includes(id) ? `<span class="blue">${c.needs}</span>` : isBusy(s, id) ? spin : ''
    return `<li>${b(`<span class="grow">${c.name}<span class="m">${c.project}, ${c.agent}</span></span>${state}`, 'tile', `tab:${id}`)}</li>`
  }).join('')
  return `<div class="sheet"><main class="home"><h1>What should we build in ${b(`ferrywell${i('down')}`)}?</h1><div class="box"><div class="say">Describe a change, or paste a screenshot</div><div class="row">${ib('plus', 'Add photos and files')}${b(`${i('shield')}Ask first${i('down')}`, 'm')}<span class="grow"></span>${b(`Opus 5.6 Medium${i('down')}`, 'm')}${b(i('up'), 'go', 'start', 'aria-label="Send"')}</div></div><div class="foot">${b(`Claude Code${i('down')}`)}${b(`${i('folder')}Open folder`)}</div><ul class="tiles">${tiles}</ul></main></div>`
}

/* --------------------------------------------------- chat -------------------------------------------------- */

const steps = (list, at) => `<div class="art"><header><b>Plan</b>${b('Open')}</header><ul>${list.map((t, n) => `<li class="${n > at ? 'm' : ''}">${n < at ? i('check') : n === at ? spin : '<span class="todo"></span>'}${t}</li>`).join('')}</ul></div>`
const PLAN = ['Mark a sailing as sold out at zero seats', 'Dim the row and turn off its button', 'Run the table tests']
const me = (text) => `<div class="me">${text}</div>`

function log(s) {
  const c = CHATS[s.active]
  if (s.active === 'sold') {
    if (s.turn === 'working') return `${me(REQUEST)}${steps(PLAN, 1)}<div class="now">Editing SailingRow.tsx</div>`
    return `${me(REQUEST)}${steps(PLAN, 3)}<div class="art"><header><b>Result</b>${b('2 files <span class="add">+9</span> <span class="del">−2</span>', '', 'view:changes')}</header><div class="ba"><figure><div class="s">09:40 Clansman<i>Book</i></div><figcaption>Before</figcaption></figure><figure><div class="s after">09:40 Clansman<i>Sold out</i></div><figcaption>After</figcaption></figure></div></div><div>The 09:40 row is dimmed now, and its button says Sold out and can’t be pressed. The table tests pass.</div>${s.next ? `${me('Suggest the next sailing')}<div>The button on a sold-out sailing now offers the next one with seats. For 09:40 that is 13:30.</div>` : ''}`
  }
  if (s.active === 'nav') {
    const asked = `${me('The menu covers the search form on my phone. Fix it.')}<div>The menu is fixed to the top but the page never leaves room for it. One line in Nav.tsx puts that right.</div>`
    if (s.settled.includes('nav')) return `${asked}<div class="now">Editing Nav.tsx</div>`
    return `${asked}<div class="art ask"><header><b>Edit Nav.tsx?</b><span class="m">1 line</span></header><pre><span class="was">- &lt;nav className="fixed top-0"&gt;</span><span class="is">+ &lt;nav className="sticky top-0"&gt;</span></pre><div class="acts">${b('Approve', 'main', 'settle:nav')}${b('Approve all in this chat', 'line', 'settle:nav')}${b('Deny', '', 'settle:nav')}</div></div>`
  }
  if (s.active === 'export') {
    const asked = me('Add a button that exports a note to PDF.')
    if (s.settled.includes('export')) return `${asked}<div>You’re signed in. Send the request again to carry on.</div>`
    return `${asked}<div class="art ask"><header><b>Claude Code is signed out</b></header><p>Sign in through your browser, then send this again. Your request is kept.</p><div class="acts">${b('Sign in', 'main', 'settle:export')}</div></div>`
  }
  return `${me(c.ask)}${c.busy ? `${steps(c.steps, c.at)}<div class="now">Editing WeekTable.astro</div>` : `<div>${c.reply}</div>`}`
}

function chat(s) {
  const c = CHATS[s.active]
  const busy = isBusy(s, s.active)
  const chips = s.active !== 'sold' ? '' : `${s.pinned ? `<div class="chip"><span class="n">1</span>${TRIPS[s.pin][0]} ${TRIPS[s.pin][1]}: suggest the next sailing${ib('x', 'Remove note', 'unpin')}</div>` : ''}${s.clip ? `<div class="chip"><span class="film">${i('play')}</span>Recording, 42 seconds with voice${ib('x', 'Remove recording', 'unclip')}</div>` : ''}`
  return `<section class="chat" aria-label="Chat"><header><b>${c.agent}</b><span class="m">${c.project}</span><span class="grow"></span>${ib('more', 'Chat options')}</header><div class="log">${log(s)}</div><div class="box">${chips}<div class="say">${busy ? 'Type the next change. It sends when this one is done.' : 'Ask for a change'}</div><div class="row">${ib('plus', 'Add photos and files')}${b(`${c.model}${i('down')}`, 'm')}${ib('shield', 'Permissions: Ask first', '', 'm')}<span class="grow"></span>${busy ? b(i('stop'), 'go', 'finish', 'aria-label="Stop" title="Stop"') : b(i('up'), 'go', 'send', 'aria-label="Send"')}</div></div></section>`
}

/* -------------------------------------------------- stage -------------------------------------------------- */

function toolbar(s) {
  const seg = ['app', 'canvas', 'changes'].map((v) => b(v[0].toUpperCase() + v.slice(1), s.view === v ? 'on' : '', `view:${v}`, `aria-pressed="${s.view === v}"`)).join('')
  const annotate = b(`${i('note')}${s.annotate ? 'Annotating' : 'Annotate'}`, s.annotate ? 'tone live' : 'tone', 'annotate', `aria-pressed="${!!s.annotate}"`)
  let mid = ''
  let end = ''
  if (s.view === 'app') {
    mid = `${b(`${s.active === 'nav' ? 'Pixel 9' : s.stopped ? 'Not running' : HOST[CHATS[s.active].project]}${i('down')}`, 'addr', 'menu:target', `aria-expanded="${s.menu === 'target'}"`)}${s.stopped ? '' : ib('reload', 'Reload', 'noop')}`
    end = s.stopped ? '' : s.recording ? `<span class="m">Microphone on</span>${b(`${i('stop')}Stop 0:42`, 'stoprec', 'record')}` : `${annotate}${b('Record', 'rec', 'record')}${ib('more', 'More', 'menu:more')}`
  } else if (s.view === 'canvas') {
    mid = `<span class="zoom">${ib('minus', 'Zoom out')}<span>42%</span>${ib('plus', 'Zoom in')}</span>`
    end = `${annotate}${b('New frame', 'line')}`
  } else {
    mid = '<span class="m pad">Changes from the last request</span>'
    end = '<span class="pad"><span class="add">+9</span> <span class="del">−2</span></span>'
  }
  return `<header><div class="seg row">${seg}</div>${mid}<span class="grow"></span>${end}</header>`
}

const DIFF = [
  ['SailingRow.tsx', '+6', '−2', [
    [' ', '11', 'export function SailingRow({ sailing }: Props) {'],
    ['+', '12', '  const soldOut = sailing.seatsLeft === 0'],
    [' ', '13', '  return ('],
    ['-', '13', '    <li className="sailing">'],
    ['+', '14', '    <li className={soldOut ? "sailing sold-out" : "sailing"}>'],
    [' ', '15', '      <time>{sailing.departs}</time>'],
    [' ', '16', '      <span>{sailing.ship}</span>'],
    ['-', '16', '      <button onClick={book}>Book</button>'],
    ['+', '17', '      <button onClick={book} disabled={soldOut}>'],
    ['+', '18', '        {soldOut ? "Sold out" : "Book"}'],
    ['+', '19', '      </button>'],
    ['+', '20', '      {soldOut && <SeatsNote />}'],
    [' ', '21', '    </li>'],
  ]],
  ['sailings.css', '+3', '−0', [
    [' ', '40', '.sailing { border-bottom: 1px solid var(--rule); }'],
    ['+', '41', '.sold-out {'],
    ['+', '42', '  color: var(--muted);'],
    ['+', '43', '}'],
  ]],
]
const esc = (t) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const changes = () => `<div class="changes">${DIFF.map(([file, plus, minus, lines]) => `<section class="file"><header><b>${file}</b><span class="add">${plus}</span><span class="del">${minus}</span></header><pre>${lines.map(([k, n, t]) => `<span class="${k === '+' ? 'is' : k === '-' ? 'was' : ''}"><i>${n}</i>${k} ${esc(t)}</span>`).join('')}</pre></section>`).join('')}</div>`

const board = () => `<div class="board"><figure style="left:40px;top:52px"><figcaption>Sailings</figcaption><div class="fr w">${ferry()}</div></figure><figure class="sel" style="left:40px;top:412px"><figcaption>Sailings, next one offered</figcaption><div class="fr w">${ferry({ next: true })}</div></figure><figure style="left:620px;top:52px"><figcaption>Sailings on a phone</figcaption><div class="fr p">${ferry({ small: true })}</div></figure><div class="float edit" role="toolbar" aria-label="Edit frame">${b('Text')}${b('<span class="sw"></span>Colour')}${b('Ask for a change', 'blue')}</div></div>`

const consoleDrawer = () => `<section class="console" aria-label="Console"><header><b>Console</b><span class="grow"></span>${b('Send to chat', 'line')}${ib('x', 'Close console', 'console')}</header><pre><span>10:42:07  vite v7.1.2 ready in 412 ms</span><span>10:42:09  GET /api/sailings?from=oban&amp;to=barra 200</span><span class="err">10:44:31  Warning: each sailing in a list needs a unique key (SailingRow.tsx, line 14)</span><span>10:44:52  page reloaded, SailingRow.tsx changed</span></pre></section>`

const startApp = (s) => `<div class="start"><h2>Start ${CHATS[s.active].project}</h2><p class="m">Harness found this command in package.json. It runs each time you open the project.</p><div class="cmd"><code>npm run dev</code>${b('Change')}${b('Start', 'main', 'run')}</div><p class="m">Already running?</p><div class="row">${b('Open an address', 'line')}${b('Choose a phone', 'line')}${b('Choose a window', 'line')}</div></div>`

const menus = {
  target: () => `<div class="float menu target" role="menu" aria-label="Show"><h3>Web</h3>${b(`${i('check')}localhost:5173<span class="m">Running</span>`, '', 'menu:', 'role="menuitem"')}<h3>Phones</h3>${b('<i></i>Pixel 9<span class="m">Emulator</span>', '', 'menu:', 'role="menuitem"')}<h3>Windows apps</h3>${b('<i></i>Choose an open window', '', 'menu:', 'role="menuitem"')}<hr>${b('<i></i>Stop npm run dev', '', 'stop', 'role="menuitem"')}</div>`,
  more: () => `<div class="float menu more" role="menu" aria-label="More">${b('Console', '', 'console', 'role="menuitem"')}${b('Phone width', '', 'menu:', 'role="menuitem"')}${b('Open in browser', '', 'menu:', 'role="menuitem"')}</div>`,
}

function stage(s) {
  const c = CHATS[s.active]
  const sold = s.active === 'sold'
  let view
  if (s.view === 'canvas') view = board()
  else if (s.view === 'changes') view = changes()
  else if (s.stopped) view = startApp(s)
  else if (s.active === 'nav') view = `<div class="phone"><div class="screen${s.settled.includes('nav') ? '' : ' overlap'}">${ferry({ small: true })}</div></div>`
  else if (c.project === 'tide-tables') view = tides()
  else if (c.project === 'harbour-notes') view = notes()
  else view = ferry({ fixed: !(sold && s.turn === 'working'), pin: s.pin, pinned: sold && s.pinned, writing: sold && s.writing, next: s.next })
  const pop = sold && s.writing && s.view === 'app' ? `<div class="float pop" style="top:${Math.min(250 + 47 * s.pin + 70, 570)}px" role="dialog" aria-label="Annotation"><div class="m">${TRIPS[s.pin][0]} ${TRIPS[s.pin][1]}, button</div><div class="typed">Suggest the next sailing</div><div class="acts"><span class="grow"></span>${b('Cancel', '', 'unwrite')}${b('Add to chat', 'main', 'pin')}</div></div>` : ''
  return `<section class="pane${s.recording ? ' recording' : ''}" aria-label="Your app">${toolbar(s)}<div class="view${s.annotate ? ' aim' : ''}">${view}${pop}</div>${s.console && s.view === 'app' ? consoleDrawer() : ''}${s.menu && menus[s.menu] ? menus[s.menu]() : ''}</section>`
}

/* ------------------------------------------- search, settings, set up -------------------------------------- */

function search(s) {
  const needs = needsYou(s)
  const open = s.open.filter((id) => !needs.includes(id))
  const rest = Object.keys(CHATS).filter((id) => !needs.includes(id) && !open.includes(id) && (id !== 'sold' || s.turn))
  let first = true
  const group = (title, ids) => ids.length ? `<div class="grp"><h2>${title}</h2><ul>${ids.map((id) => {
    const c = CHATS[id]
    const row = `<li>${b(`<span>${c.name}</span><span class="m">${c.project}, ${c.agent}</span><span class="k">${needs.includes(id) ? `<span class="blue">${c.needs}</span>` : mark(s, id)}</span>`, first ? 'on' : '', `tab:${id}`)}</li>`
    first = false
    return row
  }).join('')}</ul></div>` : ''
  return `<div class="shade" data-go="unsearch"></div><div class="float pal" role="dialog" aria-label="Search chats"><div class="find">${i('search')}<span class="q">Search chats, projects and settings</span></div>${group('Needs you', needs)}${group('Open tabs', open)}${group('Earlier', rest)}</div>`
}

const set = (title, sub, control) => `<div class="set"><span>${title}<span class="m">${sub}</span></span>${control}</div>`
const settings = () => `<header class="bar">${b(`${i('left')}Back to app`, '', 'back')}</header><div class="sheet"><main class="prefs"><h1>Settings</h1><h2>General</h2><div class="card">${set('Agent for new chats', 'You can still pick another one each time', b(`Claude Code${i('down')}`, 'line'))}${set('Chat position', 'Which side of your app the chat sits on', b(`Right${i('down')}`, 'line'))}</div><h2>Agents</h2><div class="card">${[['Claude Code', 'Max'], ['Codex', 'Plus'], ['Antigravity', 'Free']].map(([a, plan]) => set(a, `Signed in, ${plan} plan`, ib('more', `${a} options`))).join('')}</div><h2>Storage and updates</h2><div class="card">${set('12 recordings, 340 MB', 'Video and sound are deleted after 14 days unless you keep them', b('Delete video now', 'line'))}${set('Harness 0.1.1', 'Asks before installing updates', b('Check now', 'line'))}</div></main></div>`

const setup = () => `<header class="bar"><b class="brand">Harness</b></header><div class="sheet"><main class="prefs setup"><h1>Connect your agents</h1><p class="m">Harness uses the subscriptions you already have. One is enough to start.</p><div class="card">${set('Claude Code', 'Signed in, Max plan', `<span class="ok">${i('check')}Ready</span>`)}${set('Codex', 'Installed, not signed in', b('Sign in', 'line'))}${set('Antigravity', 'Not on this computer yet', b('Install', 'line'))}</div><div class="acts">${b('Continue', 'main', 'home')}</div></main></div>`

/* -------------------------------------------------- render ------------------------------------------------- */

export const START = { screen: 'home', open: [], active: null, view: 'app', turn: null, settled: [], pin: 1 }

export function render(s) {
  if (s.screen === 'settings') return settings()
  if (s.screen === 'setup') return setup()
  return `${header(s)}${s.screen === 'home' ? home(s) : `<main class="work">${stage(s)}${chat(s)}</main>`}${s.search ? search(s) : ''}`
}
