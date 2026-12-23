// Records a real Antigravity session over `agy acp` (ACP JSON-RPC on stdio) as JSONL, one wire message per
// line tagged with its direction, for the AgentAdapter contract suite. Usage:
//   node scripts/record-agy-transcript.mjs <out.jsonl> [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt 1>" ["<prompt 2>" ...]
// --interrupt stops the first turn (session/cancel) at its first text chunk.
// --image sends that image with the first prompt as an inline ACP image block; its base64 data is shortened in
// the saved file (replay checks only that an image went out).
// The session runs in agy's default mode in a fresh temp folder. So that agy asks before tools whatever your own
// `toolPermission` is, it runs on a scratch app-data folder (~/.gemini/harness-rec) set to `request-review`;
// sign-in is shared. Each permission request is answered from --answers in order; "approve-session" also
// allows every later request for the same tool (shell: the same command), as the adapter does. replay.ts
// plays the file back in place of agy.exe.
// Local paths, the Windows user and machine names and email addresses are scrubbed, and the slash-command list
// (it names your installed skills) is dropped, so the file can be committed to a public repo.
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { extname, join } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const out = args.shift()
const interrupt = args[0] === '--interrupt' ? (args.shift(), true) : false
const answers = args[0] === '--answers' ? (args.shift(), args.shift().split(',')) : []
const image = args[0] === '--image' ? (args.shift(), args.shift()) : null
const prompts = args
if (!out || prompts.length === 0) {
  console.error('usage: record-agy-transcript.mjs <out.jsonl> [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt>" ...')
  process.exit(1)
}

const APP_DATA = 'harness-rec'
mkdirSync(join(homedir(), '.gemini', APP_DATA), { recursive: true })
writeFileSync(join(homedir(), '.gemini', APP_DATA, 'settings.json'), JSON.stringify({ toolPermission: 'request-review' }))

const agyPath = process.env.HARNESS_AGY_PATH ?? join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const cwd = mkdtempSync(join(tmpdir(), 'harness-rec-'))
const agy = spawn(agyPath, ['acp', '--app-data-dir', APP_DATA], { cwd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })

const PRIVATE_UPDATES = new Set(['available_commands_update'])
const OPTION_KINDS = { approve: 'allow_once', 'approve-session': 'allow_always', deny: 'reject_once' }
const lines = []
const pending = new Map()
const approvedForSession = new Set()
let nextId = 1
let sessionId = null
let interruptDone = !interrupt

function send(message) {
  message = { jsonrpc: '2.0', ...message }
  lines.push({ direction: 'out', message })
  agy.stdin.write(JSON.stringify(message) + '\n')
}
function request(method, params) {
  const id = nextId++
  send({ id, method, params })
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }))
}
// Keyed the way sessionApprovalKey (src/agent-host/antigravity/tool-display.ts) keys them.
const approvalKey = ({ kind, name, title, rawInput }) =>
  kind === 'execute' ? `execute\n${rawInput?.CommandLine ?? rawInput?.command ?? title ?? ''}` : (kind ?? name ?? 'other')
const optionOf = (options, kind) => options.find((option) => option.kind === kind)

function answerPermission(id, { toolCall, options }) {
  const key = approvalKey(toolCall)
  const answer = approvedForSession.has(key) ? 'approve' : (answers.shift() ?? 'deny')
  if (answer === 'approve-session') approvedForSession.add(key)
  const option = optionOf(options, OPTION_KINDS[answer]) ?? optionOf(options, answer === 'deny' ? 'reject_once' : 'allow_once')
  send({ id, result: { outcome: { outcome: 'selected', optionId: option.optionId } } })
}

createInterface({ input: agy.stdout }).on('line', (line) => {
  if (line.trim() === '') return
  const message = JSON.parse(line)
  if (!PRIVATE_UPDATES.has(message.params?.update?.sessionUpdate)) lines.push({ direction: 'in', message })
  if ('id' in message && !('method' in message)) {
    const waiter = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) waiter?.reject(new Error(message.error.message))
    else waiter?.resolve(message.result)
  } else if (!interruptDone && message.params?.update?.sessionUpdate === 'agent_message_chunk') {
    interruptDone = true
    send({ method: 'session/cancel', params: { sessionId } })
  } else if ('id' in message) {
    if (message.method === 'session/request_permission') answerPermission(message.id, message.params)
    else send({ id: message.id, error: { code: -32601, message: `Harness does not support ${message.method}` } })
  }
})

await request('initialize', {
  protocolVersion: 1,
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
  clientInfo: { name: 'harness', title: 'Harness', version: '0.1.0' },
})
;({ sessionId } = await request('session/new', { cwd, mcpServers: [] }))
const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
for (const [index, text] of prompts.entries()) {
  const images =
    index === 0 && image
      ? [{ type: 'image', mimeType: MEDIA_TYPES[extname(image).toLowerCase()], data: readFileSync(image).toString('base64') }]
      : []
  await request('session/prompt', { sessionId, prompt: [{ type: 'text', text }, ...images] })
}
agy.stdin.end()
agy.kill()

// Paths appear JSON-escaped inside each line, in backslash, forward-slash and file-URL spellings, any case.
const escaped = (path) => JSON.stringify(path).slice(1, -1)
const pattern = (text) => new RegExp(escaped(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
const scrubPath = (line, path, replacement) => {
  const slashed = path.replaceAll('\\', '/')
  const slashedReplacement = replacement.replaceAll('\\', '/')
  const spellings = [
    [path, replacement],
    [slashed, slashedReplacement],
    [slashed.slice(2), slashedReplacement.slice(2)],
  ]
  for (const [from, to] of spellings) line = line.replace(pattern(from), escaped(to).replaceAll('$', '$$$$'))
  return line
}
const scrub = (line) => {
  line = scrubPath(line, cwd, 'C:\\project')
  line = scrubPath(line, homedir(), 'C:\\Users\\user')
  // Streamed text can split a path across chunks, so the temp folder's random suffix is scrubbed on its own.
  return line
    .split(cwd.slice(-6)).join('XXXXXX')
    .split(userInfo().username).join('user')
    .split(hostname()).join('HOST')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, 'user@example.com')
}
// Image data is large and replay doesn't read it.
for (const { message } of lines) {
  for (const block of message.params?.prompt ?? []) if (block.type === 'image') block.data = '…'
}
writeFileSync(out, lines.map((line) => scrub(JSON.stringify(line))).join('\n') + '\n')
console.log(`wrote ${lines.length} lines to ${out}`)
process.exit(0)
