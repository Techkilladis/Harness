// Records a real Claude Code session through the Agent SDK as JSONL, one SDKMessage per line,
// for the AgentAdapter contract suite. Usage:
//   node scripts/record-claude-transcript.mjs <out.jsonl> [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt 1>" ["<prompt 2>" ...]
// --interrupt stops the first turn at its first text delta, recorded as a `harness:interrupt` line that replay.ts
// waits at until the adapter interrupts too.
// --image sends that image with the first prompt as an inline base64 image block. Each turn starts with a
// `harness:prompt` line giving how many images went out, which replay.ts checks the adapter's prompt against.
// The session runs in Ask mode in a fresh temp folder. Each permission prompt is answered from --answers
// in order (a tool approved for the session is allowed without using up an answer) and is recorded as a
// `harness:can_use_tool` line, which replay.ts plays back through the adapter's canUseTool.
// Local paths, the Windows user name and email addresses are scrubbed so the file can be committed to a public repo.
import { query } from '@anthropic-ai/claude-agent-sdk'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { extname, join } from 'node:path'

const args = process.argv.slice(2)
const out = args.shift()
const interrupt = args[0] === '--interrupt' ? (args.shift(), true) : false
const answers = args[0] === '--answers' ? (args.shift(), args.shift().split(',')) : []
const image = args[0] === '--image' ? (args.shift(), args.shift()) : null
const prompts = args
if (!out || prompts.length === 0) {
  console.error('usage: record-claude-transcript.mjs <out.jsonl> [--interrupt] [--answers approve,deny,approve-session] [--image <file.png>] "<prompt>" ...')
  process.exit(1)
}

const MEDIA_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' }
const imageBlock = (path) => ({
  type: 'image',
  source: { type: 'base64', media_type: MEDIA_TYPES[extname(path).toLowerCase()], data: readFileSync(path).toString('base64') },
})

const cwd = mkdtempSync(join(tmpdir(), 'harness-rec-'))
const lines = []
let turnDone
const input = (async function* () {
  for (const [index, text] of prompts.entries()) {
    const images = index === 0 && image ? [imageBlock(image)] : []
    lines.push({ type: 'harness:prompt', images: images.length })
    const content = images.length > 0 ? [...images, { type: 'text', text }] : text
    yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
    await new Promise((resolve) => (turnDone = resolve))
  }
})()

const approvedForSession = new Set()

async function canUseTool(toolName, toolInput, { toolUseID, suggestions, title, description }) {
  let answer
  if (approvedForSession.has(toolName)) {
    answer = { behavior: 'allow', updatedInput: toolInput }
  } else {
    const decision = answers.shift() ?? 'deny'
    if (decision === 'deny') answer = { behavior: 'deny', message: 'The user denied this tool call.' }
    else answer = { behavior: 'allow', updatedInput: toolInput }
    if (decision === 'approve-session') {
      approvedForSession.add(toolName)
      answer.updatedPermissions = (suggestions ?? []).map((s) => ({ ...s, destination: 'session' }))
    }
  }
  lines.push({
    type: 'harness:can_use_tool',
    tool_name: toolName,
    input: toolInput,
    tool_use_id: toolUseID,
    suggestions,
    title,
    description,
    answer,
  })
  return answer
}

// These system/init lists describe the recording machine's setup, not the protocol; keep their shape only.
const PRIVATE_INIT_LISTS = ['mcp_servers', 'plugins', 'skills', 'agents', 'slash_commands']
let results = 0
let interruptDone = !interrupt
const q = query({
  prompt: input,
  options: {
    cwd,
    permissionMode: 'default',
    canUseTool,
    includePartialMessages: true,
    pathToClaudeCodeExecutable: join(homedir(), '.local', 'bin', 'claude.exe'),
  },
})
for await (const message of q) {
  if (message.type === 'system' && message.subtype === 'init') {
    for (const key of PRIVATE_INIT_LISTS) if (Array.isArray(message[key])) message[key] = []
    message.tools = message.tools.filter((tool) => !tool.startsWith('mcp__'))
  }
  lines.push(message)
  if (!interruptDone && message.type === 'stream_event' && message.event.type === 'content_block_delta' && message.event.delta.type === 'text_delta') {
    interruptDone = true
    lines.push({ type: 'harness:interrupt' })
    void q.interrupt()
  }
  if (message.type !== 'result') continue
  results += 1
  if (results === prompts.length) break
  turnDone()
}
q.close()

// Paths appear JSON-escaped inside each line, so scrub their escaped forms.
const escaped = (path) => JSON.stringify(path).slice(1, -1)
const scrub = (line) =>
  line
    .split(escaped(cwd)).join(escaped('C:\\project'))
    .split(escaped(homedir())).join(escaped('C:\\Users\\user'))
    .split(userInfo().username).join('user')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, 'user@example.com')
writeFileSync(out, lines.map((line) => scrub(JSON.stringify(line))).join('\n') + '\n')
console.log(`wrote ${lines.length} lines to ${out}`)
