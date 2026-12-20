// Records a real Claude Code session through the Agent SDK as JSONL, one SDKMessage per line,
// for the AgentAdapter contract suite. Usage:
//   node scripts/record-claude-transcript.mjs <out.jsonl> "<prompt 1>" ["<prompt 2>" ...]
// Local paths, the Windows user name and email addresses are scrubbed so the file can be committed to a public repo.
import { query } from '@anthropic-ai/claude-agent-sdk'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'

const [out, ...prompts] = process.argv.slice(2)
if (!out || prompts.length === 0) {
  console.error('usage: record-claude-transcript.mjs <out.jsonl> "<prompt>" ...')
  process.exit(1)
}

const cwd = mkdtempSync(join(tmpdir(), 'harness-rec-'))
let turnDone
const input = (async function* () {
  for (const text of prompts) {
    yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }
    await new Promise((resolve) => (turnDone = resolve))
  }
})()

const messages = []
let results = 0
const q = query({
  prompt: input,
  options: {
    cwd,
    includePartialMessages: true,
    pathToClaudeCodeExecutable: join(homedir(), '.local', 'bin', 'claude.exe'),
  },
})
// These system/init lists describe the recording machine's setup, not the protocol; keep their shape only.
const PRIVATE_INIT_LISTS = ['mcp_servers', 'plugins', 'skills', 'agents', 'slash_commands']
for await (const message of q) {
  if (message.type === 'system' && message.subtype === 'init') {
    for (const key of PRIVATE_INIT_LISTS) if (Array.isArray(message[key])) message[key] = []
    message.tools = message.tools.filter((tool) => !tool.startsWith('mcp__'))
  }
  messages.push(JSON.stringify(message))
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
writeFileSync(out, messages.map(scrub).join('\n') + '\n')
console.log(`wrote ${messages.length} messages to ${out}`)
