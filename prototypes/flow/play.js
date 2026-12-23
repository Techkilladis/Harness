// Runs only in the clickable Frame: turns clicks and keys into state, then redraws with render().
let state = { ...START }
let timer = 0
const root = document.getElementById('app')

function draw(next = {}) {
  const focus = document.activeElement?.dataset?.go
  const drafts = [...root.querySelectorAll('textarea')].map((t) => t.value)
  const sameScreen = next.screen === undefined && next.active === undefined && next.search === undefined
  state = { ...state, ...next }
  root.innerHTML = render(state)
  root.querySelectorAll('.say').forEach((el, n) => {
    const area = document.createElement('textarea')
    area.className = 'say'
    area.rows = 2
    area.placeholder = el.textContent
    area.setAttribute('aria-label', 'Message')
    area.value = sameScreen ? drafts[n] || '' : state.screen === 'home' && !state.turn ? REQUEST : ''
    el.replaceWith(area)
  })
  const q = root.querySelector('.q')
  if (q) {
    const input = document.createElement('input')
    input.placeholder = q.textContent
    input.setAttribute('aria-label', 'Search chats')
    q.replaceWith(input)
    input.focus()
  } else if (focus) root.querySelector(`[data-go="${focus}"]`)?.focus({ preventScroll: true })
}

const openTab = (id) => draw({
  screen: 'work', active: id, open: state.open.includes(id) ? state.open : [...state.open, id],
  view: 'app', search: false, menu: '', annotate: false, writing: false, recording: false, console: false, stopped: false,
})

const actions = {
  home: () => draw({ screen: 'home', search: false }),
  start: () => {
    clearTimeout(timer)
    Object.assign(state, { turn: 'working', next: false, pinned: false, clip: false })
    openTab('sold')
    timer = setTimeout(() => draw({ turn: 'done' }), 4000)
  },
  tab: openTab,
  close: (id) => {
    const at = state.open.indexOf(id)
    const open = state.open.filter((x) => x !== id)
    if (state.active !== id || state.screen === 'home') return draw({ open })
    state.open = open
    return open.length ? openTab(open[Math.min(at, open.length - 1)]) : draw({ screen: 'home', active: null })
  },
  search: () => draw({ search: true }),
  unsearch: () => draw({ search: false }),
  settings: () => draw({ from: state.screen, screen: 'settings', search: false }),
  back: () => draw({ screen: state.from || 'home' }),
  view: (view) => draw({ view, menu: '', annotate: false, writing: false }),
  menu: (menu) => draw({ menu: state.menu === menu ? '' : menu }),
  console: () => draw({ console: !state.console, menu: '' }),
  stop: () => draw({ stopped: true, menu: '', annotate: false }),
  run: () => draw({ stopped: false }),
  annotate: () => draw({ annotate: !state.annotate, writing: false }),
  unwrite: () => draw({ writing: false }),
  pin: () => draw({ writing: false, annotate: false, pinned: true }),
  unpin: () => draw({ pinned: false }),
  record: () => draw(state.recording ? { recording: false, clip: true } : { recording: true, annotate: false, writing: false, menu: '' }),
  unclip: () => draw({ clip: false }),
  finish: () => state.active === 'sold' && (clearTimeout(timer), draw({ turn: 'done' })),
  send: () => state.active === 'sold' && state.pinned && draw({ pinned: false, clip: false, next: true }),
  settle: (id) => draw({ settled: [...state.settled, id] }),
}

root.addEventListener('click', (event) => {
  const target = event.target.closest('[data-go]')
  if (target) {
    const [name, arg] = target.dataset.go.split(':')
    return actions[name]?.(arg)
  }
  const row = event.target.closest('[data-row]')
  if (state.annotate && state.active === 'sold' && row) return draw({ writing: true, pin: Number(row.dataset.row) })
  if (state.menu && !event.target.closest('.menu')) draw({ menu: '' })
})
root.addEventListener('input', (event) => {
  if (!event.target.closest('.find')) return
  const words = event.target.value.trim().toLowerCase()
  let first = true
  root.querySelectorAll('.pal .grp').forEach((group) => {
    group.querySelectorAll('li').forEach((li) => {
      li.hidden = !li.textContent.toLowerCase().includes(words)
      li.firstElementChild.classList.toggle('on', !li.hidden && first)
      if (!li.hidden) first = false
    })
    group.hidden = !group.querySelector('li:not([hidden])')
  })
})
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  if (event.ctrlKey && key === 'k') { event.preventDefault(); if (state.screen !== 'settings') draw({ search: !state.search }) }
  if (event.ctrlKey && key === 't') { event.preventDefault(); actions.home() }
  if (state.search && (key === 'arrowdown' || key === 'arrowup')) {
    event.preventDefault()
    const rows = [...root.querySelectorAll('.pal li:not([hidden]) button')]
    const at = rows.findIndex((r) => r.classList.contains('on'))
    rows[at]?.classList.remove('on')
    rows[(at + (key === 'arrowdown' ? 1 : -1) + rows.length) % rows.length]?.classList.add('on')
  }
  if (state.search && key === 'enter' && event.target.closest('.find')) root.querySelector('.pal .on')?.click()
  if (key === 'escape') {
    if (state.search) draw({ search: false })
    else if (state.menu) draw({ menu: '' })
    else if (state.writing) draw({ writing: false })
    else if (state.annotate) draw({ annotate: false })
  }
})
draw({ screen: 'home' })
