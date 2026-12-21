// A stand-in machine for end-to-end tests (HARNESS_TEST_SETUP): Agent CLIs that are installed or not and
// signed in or not, answering version and status with the outputs recorded from the real CLIs, so the real
// Agent setup runs against them without touching this machine's CLIs, PATH or browser.
import { readFileSync } from 'node:fs'
import { dirname, resolve, win32 } from 'node:path'
import type { AgentId } from '../../shared/agent'
import { INSTALL_COMMANDS } from '../../shared/agent-setup'
import type { AgentSetupDeps, RunResult } from './agent-setup'

interface Recorded {
  args: string[]
  code: number
  stdout: string
  stderr: string
}

export interface FakeAgent {
  installed?: boolean
  signedIn?: boolean
  /** The installer exits with an error. */
  installFails?: boolean
}

export interface FakeMachineFixture {
  /** The recorded CLI outputs (test/fixtures/setup/cli-outputs.json), relative to this fixture. */
  outputs: string
  agents: Partial<Record<AgentId, FakeAgent>>
  /** Other files that exist, such as a binary to override with. */
  files?: string[]
}

const HOME = 'C:\\Users\\user'
const LOCAL = `${HOME}\\AppData\\Local`
export const FAKE_ENV = { PATH: '', USERPROFILE: HOME, LOCALAPPDATA: LOCAL }
const PATHS: Record<AgentId, string> = {
  claude: `${HOME}\\.local\\bin\\claude.exe`,
  codex: `${LOCAL}\\Programs\\OpenAI\\Codex\\bin\\codex.exe`,
  antigravity: `${LOCAL}\\agy\\bin\\agy.exe`,
}
const EXE_AGENTS: Record<string, AgentId> = { 'claude.exe': 'claude', 'codex.exe': 'codex', 'agy.exe': 'antigravity' }
const SIGN_IN: Record<AgentId, string> = { claude: 'auth login', codex: 'login', antigravity: 'login' }
const LOG_OUT: Record<AgentId, string> = { claude: 'auth logout', codex: 'logout', antigravity: 'logout' }

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

export function fakeMachine(fixturePath: string): Pick<AgentSetupDeps, 'run' | 'isFile' | 'env' | 'codexAccount'> {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as FakeMachineFixture
  const outputs = JSON.parse(readFileSync(resolve(dirname(fixturePath), fixture.outputs), 'utf8')) as Record<
    AgentId,
    { version: Recorded; signedIn: Recorded; signedOut?: Recorded }
  >
  const agents = Object.fromEntries(
    (['claude', 'codex', 'antigravity'] as const).map((id) => [id, { installed: false, signedIn: false, ...fixture.agents[id] }]),
  ) as Record<AgentId, Required<Pick<FakeAgent, 'installed' | 'signedIn'>> & FakeAgent>
  const files = new Set((fixture.files ?? []).map((file) => file.toLowerCase()))
  const ok = (stdout = ''): RunResult => ({ code: 0, stdout, stderr: '' })
  const recorded = ({ code, stdout, stderr }: Recorded): RunResult => ({ code, stdout, stderr })

  return {
    env: FAKE_ENV,
    isFile: (path) =>
      files.has(path.toLowerCase()) || (Object.keys(PATHS) as AgentId[]).some((id) => agents[id].installed && PATHS[id].toLowerCase() === path.toLowerCase()),
    async run(file, args, options = {}) {
      const say = (text: string) => options.onOutput?.(text)
      if (file === 'powershell.exe') {
        const command = args.at(-1) ?? ''
        const agent = (Object.keys(INSTALL_COMMANDS) as AgentId[]).find((id) => command === INSTALL_COMMANDS[id])
        if (!agent) return ok() // adding Claude Code to PATH
        say(`Downloading ${agent} installer…\n`)
        await wait(150)
        if (agents[agent].installFails) {
          say('irm : The remote name could not be resolved\n')
          return { code: 1, stdout: '', stderr: 'irm : The remote name could not be resolved' }
        }
        agents[agent].installed = true
        say('Installed.\n')
        return ok()
      }
      const agent = EXE_AGENTS[win32.basename(file).toLowerCase()]
      if (!agent) throw new Error(`spawn ${file} ENOENT`)
      const state = agents[agent]
      const o = outputs[agent]
      const line = args.join(' ')
      if (line === o.version.args.join(' ')) return recorded(o.version)
      if (line === o.signedIn.args.join(' ')) {
        if (state.signedIn) return recorded(o.signedIn)
        return o.signedOut ? recorded(o.signedOut) : { code: 1, stdout: '', stderr: '' }
      }
      if (line === SIGN_IN[agent]) {
        say('Opening your browser to sign in…\n')
        await wait(150)
        state.signedIn = true
        say('Signed in.\n')
        return ok()
      }
      if (line === LOG_OUT[agent]) {
        state.signedIn = false
        return ok('Logged out.\n')
      }
      return ok()
    },
    codexAccount: () => ({
      read: async () => (agents.codex.signedIn ? { email: 'user@example.com', plan: 'free' } : null),
      signIn: async () => {
        await wait(150)
        agents.codex.signedIn = true
      },
    }),
  }
}
