// Records Codex's account handshake over `codex app-server` as JSONL (the same format as
// record-codex-transcript.mjs), for the Set up your Agents tests. Usage:
//   node scripts/record-codex-account.mjs <out.jsonl> [--login]
// Without --login: initialize, then `account/read`. With --login: also `account/login/start` (ChatGPT browser
// sign-in), recording the authUrl, then `account/login/cancel`, so nothing is signed in. Run it with CODEX_HOME
// set to an empty folder to record the signed-out case.
// Email addresses, user and account ids, the Windows user name and the login state token are scrubbed, so the
// file can be committed to a public repo.
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
const out = args.shift()
const login = args[0] === '--login'
if (!out) {
  console.error('usage: record-codex-account.mjs <out.jsonl> [--login]')
  process.exit(1)
}

const codexPath =
  process.env.HARNESS_CODEX_PATH ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
const codex = spawn(codexPath, ['app-server'], { cwd: homedir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })

const KEPT_NOTIFICATIONS = new Set(['account/login/completed', 'account/updated'])
const lines = []
const pending = new Map()
let nextId = 1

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
  if (!line.trim()) return
  const message = JSON.parse(line)
  if ('method' in message && !KEPT_NOTIFICATIONS.has(message.method)) return
  lines.push({ direction: 'in', message })
  if ('id' in message && pending.has(message.id)) {
    const waiter = pending.get(message.id)
    pending.delete(message.id)
    if ('error' in message) waiter.reject(new Error(message.error.message))
    else waiter.resolve(message.result)
  }
})

const scrub = (text) =>
  text
    .replaceAll(homedir(), 'C:\\Users\\user')
    .replaceAll(homedir().replaceAll('\\', '\\\\'), 'C:\\\\Users\\\\user')
    .replaceAll(userInfo().username, 'user')
    .replaceAll(hostname(), 'machine')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'user@example.com')
    .replace(/"userId":"[^"]*"/g, '"userId":"user-0"')
    .replace(/"chatgptAccountId":"[^"]*"/g, '"chatgptAccountId":"account-0"')
    .replace(/([?&]state=)[^&"]*/g, '$1state-0')

try {
  await request('initialize', { clientInfo: { name: 'harness', title: 'Harness', version: '0.1.0' }, capabilities: null })
  send({ method: 'initialized' })
  await request('account/read', { refreshToken: false })
  if (login) {
    const { loginId } = await request('account/login/start', { type: 'chatgpt' })
    await request('account/login/cancel', { loginId })
  }
} finally {
  codex.stdin.end()
  codex.kill()
}
writeFileSync(out, lines.map((line) => scrub(JSON.stringify(line))).join('\n') + '\n')
console.log(`wrote ${lines.length} lines to ${out}`)
