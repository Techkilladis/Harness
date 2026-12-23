// The line: runs from the open session's tab, along the top bar, then down between the app and the conversation.
// Straight = working, wavy = waiting for you, stopped with a bar = finished, dotted = not running.
(function () {
  const win = document.querySelector('.win'), top = win && win.querySelector('.topbar')
  if (!top) return
  const NS = 'http://www.w3.org/2000/svg', still = matchMedia('(prefers-reduced-motion: reduce)')
  const svg = win.appendChild(document.createElementNS(NS, 'svg'))
  svg.setAttribute('class', 'line'); svg.setAttribute('aria-hidden', 'true')
  const out = (t) => 1 - Math.pow(1 - t, 4)
  const lines = [] // { tab, path, cap, amp, from }

  function route(l, n) {
    const W = win.getBoundingClientRect(), T = l.tab.getBoundingClientRect(), dock = win.querySelector('.dock')
    const y = top.getBoundingClientRect().bottom - W.top - 2 - n * 6
    const x0 = l.from == null ? T.left - W.left + 12 : l.from
    if (!dock) return { pts: [[x0, y], [T.right - W.left - 8, y]], end: null }
    const D = dock.getBoundingClientRect(), left = dock.parentElement.classList.contains('left')
    // Keep the whole wave on the conversation side: the app is a native view and would cover anything past the edge.
    const x = (left ? D.right - 8 : D.left + 8) - W.left + (left ? -n : n) * 6
    const panel = dock.querySelectorAll('.panel')[n], comp = panel && panel.querySelector('.comp')
    const stop = (l.state === 'done' || l.state === 'fail') && comp ? comp.getBoundingClientRect().top - W.top - 12 : panel ? panel.getBoundingClientRect().bottom - W.top : W.height
    return { pts: [[x0, y], [x, y], [x, stop]], end: l.state === 'done' ? [x, stop] : null }
  }
  // Walk the route, round its corner, and push each point sideways by a sine of its distance.
  function trace(pts, amp) {
    const R = 12, p = []
    const go = (x, y, nx, ny) => p.push([x, y, nx, ny])
    const [a, b, c] = pts, dir = Math.sign(b[0] - a[0]) || 1
    const end1 = c ? b[0] - dir * R : b[0]
    for (let x = a[0]; dir > 0 ? x <= end1 : x >= end1; x += dir * 2) go(x, a[1], 0, -1)
    if (c) {
      for (let k = 0; k <= 10; k++) { const t = (k / 10) * Math.PI / 2; go(end1 + dir * Math.sin(t) * R, a[1] + R - Math.cos(t) * R, dir * Math.sin(t), -Math.cos(t)) }
      for (let y = a[1] + R; y <= c[1]; y += 2) go(b[0], y, dir, 0)
    }
    let s = 0, d = ''
    p.forEach((q, k) => {
      if (k) s += Math.hypot(q[0] - p[k - 1][0], q[1] - p[k - 1][1])
      // lie flat along the bar and round the corner; the wave belongs to the long run beside the conversation
      const from = c ? Math.max(0, k - p.findIndex((r) => r[3] === 0)) : k
      const fade = c && q[3] !== 0 ? 0 : Math.min(1, from / 14)
      const o = amp * fade * Math.sin(from * 2 * Math.PI / 22)
      d += (k ? 'L' : 'M') + (q[0] + q[2] * o).toFixed(1) + ' ' + (q[1] + q[3] * o).toFixed(1)
    })
    return d
  }
  function draw() {
    lines.forEach((l, n) => {
      const r = route(l, n)
      l.path.setAttribute('d', trace(r.pts, l.amp))
      l.cap.setAttribute('d', r.end ? `M${r.end[0] - 6} ${r.end[1]}h12` : '')
      l.g.setAttribute('class', 'a-' + l.agent + ' s-' + l.state)
    })
  }
  const info = (tab) => ({ tab, state: tab.dataset.s, agent: tab.className.match(/a-(\w+)/)[1] })
  function setup() {
    svg.textContent = ''; lines.length = 0
    win.querySelectorAll('.topbar .tab.on').forEach((tab) => {
      const g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'a-' + info(tab).agent); svg.appendChild(g); const path = g.appendChild(document.createElementNS(NS, 'path')), cap = g.appendChild(document.createElementNS(NS, 'path'))
      lines.push({ ...info(tab), g, path, cap, amp: tab.dataset.s === 'need' ? 3.5 : 0, from: null })
    })
    draw()
  }
  function tween(ms, step, done) {
    if (still.matches) { step(1); return done && done() }
    const t0 = performance.now(), id = (tween.id = (tween.id || 0) + 1)
    requestAnimationFrame(function f(t) { if (id !== tween.id) return; const k = Math.min(1, Math.max(0, (t - t0) / ms)); step(out(k)); k < 1 ? requestAnimationFrame(f) : done && done() })
  }
  setup(); document.fonts.ready.then(draw); addEventListener('resize', draw)

  /* ---- the parts of the mockup that really work ---- */
  const GLYPH = { work: 'M2 8H34', done: 'M2 8H32M32 3V13' }
  function answer(name, ok) {
    const tab = [...win.querySelectorAll('.tab')].find((t) => t.querySelector('.nm').textContent === name)
    if (!tab || tab.dataset.s !== 'need') return
    tab.dataset.s = 'work'; tab.classList.replace('s-need', 's-work')
    tab.querySelector('.ln path').setAttribute('d', GLYPH.work)
    tab.querySelector('.st').textContent = ok ? 'Editing Nav.tsx' : 'Finding another way'
    const act = tab.querySelector('.act'); if (act) act.remove()
    const l = lines.find((l) => l.tab === tab), ask = win.querySelector('.panel .ask')
    if (ask && win.querySelector('.panel').getAttribute('aria-label') === name) {
      const p = document.createElement('div'); p.className = 'answered'
      p.innerHTML = `<b>${ok ? 'Approved' : 'Denied'}</b> <span></span>`; p.lastChild.textContent = ask.dataset.q.replace('?', '')
      const busy = document.createElement('div'); busy.className = 'busy'; busy.innerHTML = '<span class="spin"></span>' + (ok ? 'Editing Nav.tsx' : 'Finding another way')
      ask.replaceWith(p, busy)
    }
    if (l) { const a = l.amp; l.state = 'work'; tween(520, (k) => { l.amp = a * (1 - k); draw() }) } else draw()
  }
  const store = {} // conversations swapped out while you look at another session
  function open(tab, byKey) {
    const cur = win.querySelector('.tab.on'), panel = win.querySelector('.panel'), name = tab.querySelector('.nm').textContent
    if (tab === cur) return true
    const tpl = document.querySelector(`template[data-chat="${name}"]`)
    if (!cur || !panel || !(store[name] || tpl)) return false
    const l = lines[0], from = cur.getBoundingClientRect().left - win.getBoundingClientRect().left + 12
    store[panel.getAttribute('aria-label')] = panel
    const next = store[name] || tpl.content.firstElementChild.cloneNode(true)
    panel.replaceWith(next); cur.classList.remove('on'); tab.classList.add('on')
    if (tab.dataset.s !== 'need' && next.querySelector('.ask')) next.querySelector('.ask').remove()
    const a0 = l.amp, i = info(tab), a1 = i.state === 'need' ? 3.5 : 0
    Object.assign(l, i)
    const to = tab.getBoundingClientRect().left - win.getBoundingClientRect().left + 12
    const step = (k) => { l.from = from + (to - from) * k; l.amp = a0 + (a1 - a0) * k; draw() }
    if (byKey) { step(1); l.from = null } else tween(260, step, () => { l.from = null })
    return true
  }
  addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]')
    if (b) { const t = b.closest('.tab'); return answer(t ? t.querySelector('.nm').textContent : b.closest('.panel') && b.closest('.panel').getAttribute('aria-label'), b.dataset.do === 'approve') }
    const tb = e.target.closest('.topbar .tb'); if (tb && open(tb.parentElement)) { e.preventDefault(); return e.stopImmediatePropagation() }
    const send = e.target.closest('.send:not(.stop)'); if (send) queue(send.closest('.comp'))
  }, true) // before theme.js, which follows links itself
  addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && e.target.matches('.win .comp > textarea')) { e.preventDefault(); queue(e.target.closest('.comp')) }
    if (e.ctrlKey && /^[1-9]$/.test(e.key)) { const t = win.querySelectorAll('.topbar .tab')[e.key - 1]; if (t && open(t, true)) e.preventDefault() }
  })
  function queue(comp) {
    const ta = comp && comp.querySelector(':scope > textarea'); if (!ta || !ta.value.trim()) return
    const chat = comp.closest('.panel') && comp.closest('.panel').querySelector('.chat'); if (!chat) return
    const m = document.createElement('div'); m.className = 'me'; m.textContent = ta.value.trim(); ta.value = ''
    chat.append(m); chat.scrollTop = chat.scrollHeight
  }
})()
