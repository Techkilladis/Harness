// Records a real Codex session over `codex app-server` (JSON-RPC on stdio) as JSONL, one wire message per
// line tagged with its direction, for the AgentAdapter contract suite. Usage:
//   node scripts/record-codex-transcript.mjs <out.jsonl> [--model <id>] [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt 1>" ["<prompt 2>" ...]
// --interrupt stops the first turn (turn/interrupt) at its first text delta.
// --image copies that image into the session folder and sends it with the first prompt as a `localImage` input
// (so its recorded path is the scrubbed project folder, not where the file lives on this machine).
// The session runs in Ask mode (approvals on request, read-only sandbox) in a fresh temp folder, on --model or
// the model in ~/.codex/config.toml. Each approval request is answered from --answers in order. replay.ts plays
// the file back in place of codex.exe.
// Local paths, the Windows user and machine names and email addresses are scrubbed, and notifications describing
// the recording machine's setup (MCP servers, hooks, remote control) are dropped, so the file can be committed to a public repo.
import { spawn } from 'node:child_process'
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const out = args.shift()
const model = args[0] === '--model' ? (args.shift(), args.shift()) : null
const interrupt = args[0] === '--interrupt' ? (args.shift(), true) : false
const answers = args[0] === '--answers' ? (args.shift(), args.shift().split(',')) : []
const image = args[0] === '--image' ? (args.shift(), args.shift()) : null
const prompts = args
if (!out || prompts.length === 0) {
  console.error('usage: record-codex-transcript.mjs <out.jsonl> [--model <id>] [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt>" ...')
  process.exit(1)
}

const DECISIONS = { approve: 'accept', 'approve-session': 'acceptForSession', deny: 'decline' }
const codexPath =
  process.env.HARNESS_CODEX_PATH ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
const cwd = mkdtempSync(join(tmpdir(), 'harness-rec-'))
if (image) copyFileSync(image, join(cwd, basename(image)))
const codex = spawn(codexPath, ['app-server'], { cwd, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })

const PRIVATE_NOTIFICATIONS = new Set([
  'mcpServer/startupStatus/updated',
  'remoteControl/status/changed',
  'hook/started',
  'hook/completed',
])
const lines = []
const pending = new Map()
let nextId = 1
let turnDone
let threadId = null
let turnId = null
let interruptDone = !interrupt

function send(message) {
  lines.push({ direction: 'out', message })
  codex.stdin.write(JSON.stringify(message) + '\n')
}
function request(method, params) {
  const id = nextId++
  send({ id, method, params })
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}

createInterface({ input: codex.stdout }).on('line', (line) => {
  if (line.trim() === '') return
  const message = JSON.parse(line)
  if (!PRIVATE_NOTIFICATIONS.has(message.method)) lines.push({ direction: 'in', message })
  if ('id' in message && !('method' in message)) {
    const waiter = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) waiter?.reject(new Error(message.error.message))
    else waiter?.resolve(message.result)
  } else if ('id' in message) {
    const decision = message.method.endsWith('/requestApproval') ? (DECISIONS[answers.shift()] ?? 'decline') : null
    if (decision) send({ id: message.id, result: { decision } })
    else send({ id: message.id, error: { code: -32601, message: `Harness does not support ${message.method}` } })
  } else if (message.method === 'turn/started') {
    turnId = message.params.turn.id
  } else if (message.method === 'item/agentMessage/delta' && !interruptDone && turnId) {
    interruptDone = true
    void request('turn/interrupt', { threadId, turnId })
  } else if (message.method === 'turn/completed' && message.params.threadId === threadId) {
    turnDone?.()
  }
})

await request('initialize', { clientInfo: { name: 'harness', title: 'Harness', version: '0.1.0' }, capabilities: null })
send({ method: 'initialized' })
const { thread } = await request('thread/start', {
  cwd,
  approvalPolicy: 'on-request',
  sandbox: 'read-only',
  ...(model ? { model } : {}),
})
threadId = thread.id
for (const [index, text] of prompts.entries()) {
  const done = new Promise((resolve) => (turnDone = resolve))
  const images = index === 0 && image ? [{ type: 'localImage', path: join(cwd, basename(image)) }] : []
  await request('turn/start', { threadId: thread.id, input: [{ type: 'text', text, text_elements: [] }, ...images] })
  await done
}
codex.stdin.end()
codex.kill()

// Paths appear JSON-escaped inside each line, so scrub their escaped forms (and the lower-cased and
// forward-slash spellings, with or without the drive, Codex also uses).
const escaped = (path) => JSON.stringify(path).slice(1, -1)
const spellings = (path) => {
  const slashed = path.replaceAll('\\', '/')
  return [path, path.toLowerCase(), slashed, slashed.slice(2)].map(escaped)
}
const scrub = (line) => {
  for (const spelling of spellings(cwd)) line = line.split(spelling).join(escaped('C:\\project'))
  for (const spelling of spellings(homedir())) line = line.split(spelling).join(escaped('C:\\Users\\user'))
  return line
    .split(userInfo().username).join('user')
    .split(hostname()).join('HOST')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, 'user@example.com')
}
writeFileSync(out, lines.map((line) => scrub(JSON.stringify(line))).join('\n') + '\n')
console.log(`wrote ${lines.length} lines to ${out}`)
