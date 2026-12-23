// Writes the single-flow redesign into design/: one clickable Frame, then a still Frame for each step and state.
// Run: node prototypes/flow/build.mjs   (this replaces those Frames, including any edits made on the Canvas)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { START, render } from './ui.mjs'

const design = new URL('../../design/', import.meta.url)
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

const three = ['sold', 'nav', 'fare']
const work = { ...START, screen: 'work', active: 'sold', open: three, turn: 'done' }
const flow = [
  ['01-home', 'Home', START],
  ['02-working', 'Working', { ...work, open: ['sold'], turn: 'working' }],
  ['03-annotate', 'Annotate', { ...work, annotate: true, writing: true }],
  ['04-work', 'Work', { ...work, pinned: true }],
  ['05-approve', 'Approve an edit', { ...work, active: 'nav' }],
  ['06-search', 'Search', { ...work, pinned: true, search: true }],
  ['07-settings', 'Settings', { ...START, screen: 'settings' }],
]
const rest = [
  ['08-new-tab', 'New chat with tabs open', { ...work, screen: 'home' }],
  ['09-many-tabs', 'Many tabs', { ...work, active: 'weekly', open: ['sold', 'nav', 'fare', 'weekly', 'export', 'oban', 'crane'] }],
  ['10-canvas', 'Canvas', { ...work, view: 'canvas' }],
  ['11-changes', 'Changes', { ...work, view: 'changes' }],
  ['12-record', 'Recording', { ...work, recording: true }],
  ['13-console', 'Console', { ...work, console: true }],
  ['14-choose-app', 'Choose what to show', { ...work, menu: 'target' }],
  ['15-start-app', 'App not running', { ...work, stopped: true }],
  ['16-connect', 'First run', { ...START, screen: 'setup' }],
]

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="harness:frame" content="width=1440">
<title>${title}</title>
<link rel="stylesheet" href="tokens.css">
<link rel="stylesheet" href="app.css">
</head>
<body>
${body}
</body>
</html>
`

const boardFile = new URL('board.json', design)
const old = existsSync(boardFile) ? JSON.parse(readFileSync(boardFile, 'utf8')).positions ?? {} : {}
const positions = {}
const put = (name, html, x, y) => {
  const file = `${name}.html`
  writeFileSync(new URL(file, design), html)
  positions[file] = old[file] ?? { x, y } // keep Frames where the user moved them
}

const script = `${read('ui.mjs').replaceAll('export ', '')}\n${read('play.js')}`
put('00-try-it', page('Try it: the whole flow', `<div id="app" style="display:contents"></div>\n<script>\n${script}\n</script>`), 0, 0)
flow.forEach(([name, title, state], n) => put(name, page(title, render(state)), n * 1504, 1000))
rest.forEach(([name, title, state], n) => put(name, page(title, render(state)), (n % 5) * 1504, 2000 + Math.floor(n / 5) * 1000))
writeFileSync(boardFile, `${JSON.stringify({ positions }, null, 2)}\n`)
