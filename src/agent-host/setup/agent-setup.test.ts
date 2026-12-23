import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AgentId } from '../../shared/agent'
import { loadTranscript } from '../json-rpc/replay'
import * as codexReplay from '../codex/replay'
import { createAgentSetup, type AgentSetupDeps, type RunCommand, type RunResult, type SignInIO } from './agent-setup'
import { codexAccount, type CodexAccount } from './codex-account'

// Recorded with the real CLIs (claude 2.1.300, codex-cli 0.172.0, agy 1.6.1); signed-out cases on empty config folders.
interface Recorded {
  args: string[]
  code: number
  stdout: string
  stderr: string
}
const outputs = JSON.parse(readFileSync('test/fixtures/setup/cli-outputs.json', 'utf8')) as Record<
  AgentId,
  { version: Recorded; signedIn: Recorded; signedOut?: Recorded }
>
const AGY_SIGNED_OUT: Recorded = { args: ['login', '--status'], code: 1, stdout: '', stderr: '' } // agy documents only the exit code

const env = { PATH: 'C:\\Windows\\system32', USERPROFILE: 'C:\\Users\\user', LOCALAPPDATA: 'C:\\Users\\user\\AppData\\Local' }
const DEFAULT_PATHS: Record<AgentId, string> = {
  claude: 'C:\\Users\\user\\.local\\bin\\claude.exe',
  codex: 'C:\\Users\\user\\AppData\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe',
  antigravity: 'C:\\Users\\user\\AppData\\Local\\agy\\bin\\agy.exe',
}

interface Call {
  file: string
  args: string[]
  /** Aborted when Harness stops waiting for the command. */
  signal?: AbortSignal
}

/** A machine with the given files, answering commands from `answer`, recording every call. */
function machine(files: string[], answer: (call: Call) => RunResult | Promise<RunResult>, extra: Partial<AgentSetupDeps> = {}) {
  const calls: Call[] = []
  const present = new Set(files.map((f) => f.toLowerCase()))
  const run: RunCommand = async (file, args, options) => {
    calls.push({ file, args })
    const result = await answer({ file, args, ...(options?.signal ? { signal: options.signal } : {}) })
    if (result.stdout) options?.onOutput?.(result.stdout)
    return result
  }
  let overrides: Partial<Record<AgentId, string>> = {}
  const setup = createAgentSetup({
    run,
    isFile: (path) => present.has(path.toLowerCase()),
    env,
    overrides: { load: () => overrides, save: (next) => void (overrides = next) },
    codexAccount: () => ({ read: async () => null, signIn: async () => {} }),
    pollMs: 1,
    ...extra,
  })
  return { setup, calls, present }
}

const quiet: SignInIO = { onOutput: () => {}, openUrl: () => {} }
const result = (recorded: Recorded): RunResult => ({ code: recorded.code, stdout: recorded.stdout, stderr: recorded.stderr })
const argsAre = (call: Call, ...args: string[]) => call.args.join(' ') === args.join(' ')

/** Answers version and status from the recorded outputs, signed in or not. */
function recordedCli(agent: AgentId, signedIn: () => boolean) {
  return (call: Call): RunResult => {
    const o = outputs[agent]
    if (argsAre(call, ...o.version.args)) return result(o.version)
    if (argsAre(call, ...o.signedIn.args)) {
      if (signedIn()) return result(o.signedIn)
      return result(o.signedOut ?? AGY_SIGNED_OUT)
    }
    return { code: 0, stdout: '', stderr: '' }
  }
}

describe('Agent setup: status', () => {
  it('reports a missing CLI as not installed, at the installer’s default location', async () => {
    const { setup, calls } = machine([], () => ({ code: 0, stdout: '', stderr: '' }))
    const status = await setup.status('claude')
    expect(status).toEqual({
      agent: 'claude',
      binaryPath: DEFAULT_PATHS.claude,
      overridden: false,
      installed: false,
      version: null,
      signedIn: false,
      account: null,
      plan: null,
    })
    expect(calls).toEqual([])
  })

  it('reads Claude Code’s version, account and plan from `claude auth status`', async () => {
    const { setup } = machine([DEFAULT_PATHS.claude], recordedCli('claude', () => true))
    expect(await setup.status('claude')).toMatchObject({
      installed: true,
      version: '2.1.300',
      signedIn: true,
      account: 'user@example.com',
      plan: 'pro',
    })
  })

  it('reports Claude Code signed out', async () => {
    const { setup } = machine([DEFAULT_PATHS.claude], recordedCli('claude', () => false))
    expect(await setup.status('claude')).toMatchObject({ installed: true, signedIn: false, account: null, plan: null })
  })

  it('reads Codex’s sign-in from `codex login status` and its email and plan from app-server `account/read`', async () => {
    const spawn = codexReplay.replayTranscript(loadTranscript('test/fixtures/setup/codex-account-signed-in.jsonl'))
    const { setup } = machine([DEFAULT_PATHS.codex], recordedCli('codex', () => true), {
      codexAccount: () => codexAccount(spawn, 'C:\\Users\\user'),
    })
    expect(await setup.status('codex')).toMatchObject({
      installed: true,
      version: '0.172.0',
      signedIn: true,
      account: 'user@example.com',
      plan: 'free',
    })
  })

  it('reports Codex signed out without asking app-server', async () => {
    let asked = false
    const { setup } = machine([DEFAULT_PATHS.codex], recordedCli('codex', () => false), {
      codexAccount: () => ({ read: async () => ((asked = true), null), signIn: async () => {} }),
    })
    expect(await setup.status('codex')).toMatchObject({ installed: true, signedIn: false, account: null })
    expect(asked).toBe(false)
  })

  it('reads Antigravity’s account from `agy login --status`', async () => {
    const { setup } = machine([DEFAULT_PATHS.antigravity], recordedCli('antigravity', () => true))
    expect(await setup.status('antigravity')).toMatchObject({
      installed: true,
      version: '1.6.1',
      signedIn: true,
      account: 'user@example.com',
      plan: null,
    })
  })

  it('reports Antigravity signed out from its exit code', async () => {
    const { setup } = machine([DEFAULT_PATHS.antigravity], recordedCli('antigravity', () => false))
    expect(await setup.status('antigravity')).toMatchObject({ installed: true, signedIn: false })
  })

  it('runs the first binary on PATH before the installer’s default location', async () => {
    const onPath = 'D:\\tools\\claude.exe'
    const { setup, calls } = machine([onPath, DEFAULT_PATHS.claude], recordedCli('claude', () => true), {
      env: { ...env, PATH: `C:\\Windows\\system32;D:\\tools` },
    })
    expect(await setup.status('claude')).toMatchObject({ binaryPath: onPath, overridden: false })
    expect(calls.every((call) => call.file === onPath)).toBe(true)
    expect(setup.binaryPath('claude')).toBe(onPath)
  })

  it('reports a status command that fails to run as an error, not a crash', async () => {
    const { setup } = machine([DEFAULT_PATHS.claude], (call) => {
      if (argsAre(call, '--version')) return result(outputs.claude.version)
      throw new Error('spawn EPERM')
    })
    expect(await setup.status('claude')).toMatchObject({ installed: true, signedIn: false, error: 'spawn EPERM' })
  })
})

describe('Agent setup: binary override', () => {
  it('runs the override instead, shows it as overridden, and clears back to the found binary', async () => {
    const custom = 'E:\\cli\\agy.exe'
    const { setup } = machine([custom, DEFAULT_PATHS.antigravity], recordedCli('antigravity', () => true))
    expect(await setup.setBinary('antigravity', custom)).toMatchObject({ binaryPath: custom, overridden: true, installed: true })
    expect(setup.binaryPath('antigravity')).toBe(custom)

    expect(await setup.setBinary('antigravity', null)).toMatchObject({ binaryPath: DEFAULT_PATHS.antigravity, overridden: false })
  })

  it('keeps overrides in the store it was given', async () => {
    let saved: Partial<Record<AgentId, string>> = { codex: 'E:\\codex.exe' }
    const { setup } = machine(['E:\\codex.exe'], recordedCli('codex', () => false), {
      overrides: { load: () => saved, save: (next) => void (saved = next) },
    })
    expect(setup.binaryPath('codex')).toBe('E:\\codex.exe')
    await setup.setBinary('claude', 'E:\\claude.exe')
    expect(saved).toEqual({ codex: 'E:\\codex.exe', claude: 'E:\\claude.exe' })
  })
})

describe('Agent setup: install', () => {
  it('runs the vendor’s exact command in PowerShell, streams its output and re-checks', async () => {
    const output: string[] = []
    const { setup, calls, present } = machine([], (call) => {
      if (call.file === 'powershell.exe') {
        present.add(DEFAULT_PATHS.antigravity.toLowerCase())
        return { code: 0, stdout: 'Installing agy...\nDone.\n', stderr: '' }
      }
      return recordedCli('antigravity', () => false)(call)
    })
    const done = await setup.install('antigravity', (text) => output.push(text))

    expect(calls[0]).toEqual({
      file: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://antigravity.google/cli/install.ps1 | iex'],
    })
    expect(output.join('')).toContain('Installing agy...')
    expect(done).toMatchObject({ ok: true, status: { installed: true, version: '1.6.1' } })
  })

  it('adds Claude Code’s folder to the user PATH after installing it', async () => {
    const { setup, calls, present } = machine([], (call) => {
      if (call.file === 'powershell.exe') present.add(DEFAULT_PATHS.claude.toLowerCase())
      return recordedCli('claude', () => false)(call)
    })
    await setup.install('claude', () => {})
    const pathCall = calls.find((call, index) => index > 0 && call.file === 'powershell.exe')
    expect(pathCall?.args.at(-1)).toContain("'C:\\Users\\user\\.local\\bin'")
    expect(pathCall?.args.at(-1)).toContain("SetEnvironmentVariable('Path'")
  })

  it('fails when the installer exits with an error', async () => {
    const { setup } = machine([], (call) =>
      call.file === 'powershell.exe' ? { code: 1, stdout: '', stderr: 'irm : The remote name could not be resolved' } : { code: 0, stdout: '', stderr: '' },
    )
    const output: string[] = []
    const done = await setup.install('codex', (text) => output.push(text))
    expect(done).toMatchObject({ ok: false, status: { installed: false } })
    expect(done.error).toContain('exited with code 1')
  })

  it('fails when the installer succeeds but the CLI still isn’t there', async () => {
    const { setup } = machine([], () => ({ code: 0, stdout: '', stderr: '' }))
    const done = await setup.install('codex', () => {})
    expect(done.ok).toBe(false)
    expect(done.error).toContain(DEFAULT_PATHS.codex)
  })
})

describe('Agent setup: sign-in and log out', () => {
  it('runs `claude auth login`, waits for it to exit, then re-checks status', async () => {
    let signedIn = false
    const { setup, calls } = machine([DEFAULT_PATHS.claude], (call) => {
      if (argsAre(call, 'auth', 'login')) {
        signedIn = true
        return { code: 0, stdout: 'Opening browser to sign in…\nLogin successful.\n', stderr: '' }
      }
      return recordedCli('claude', () => signedIn)(call)
    })
    const output: string[] = []
    const done = await setup.signIn('claude', { onOutput: (text) => output.push(text), openUrl: () => {} })
    expect(calls.some((call) => argsAre(call, 'auth', 'login'))).toBe(true)
    expect(output.join('')).toContain('Login successful.')
    expect(done).toMatchObject({ ok: true, status: { signedIn: true, account: 'user@example.com' } })
  })

  it('finishes as soon as status says signed in, even if the login command never exits', async () => {
    let signedIn = false
    let login: AbortSignal | undefined
    const { setup } = machine([DEFAULT_PATHS.antigravity], (call) => {
      if (argsAre(call, 'login')) {
        login = call.signal
        setTimeout(() => (signedIn = true), 5)
        return new Promise<RunResult>(() => {}) // never exits on its own
      }
      return recordedCli('antigravity', () => signedIn)(call)
    })
    const done = await setup.signIn('antigravity', quiet)
    expect(login?.aborted, 'the login command is stopped').toBe(true)
    expect(done).toMatchObject({ ok: true, status: { signedIn: true } })
  })

  it('gives up on a sign-in that never finishes, stopping the login command', async () => {
    let login: AbortSignal | undefined
    const { setup } = machine(
      [DEFAULT_PATHS.antigravity],
      (call) => {
        if (argsAre(call, 'login')) {
          login = call.signal
          return new Promise<RunResult>(() => {})
        }
        return recordedCli('antigravity', () => false)(call)
      },
      { signInTimeoutMs: 20 },
    )
    const done = await setup.signIn('antigravity', quiet)
    expect(login?.aborted).toBe(true)
    expect(done).toMatchObject({ ok: false, error: 'Sign-in timed out.' })
  })

  it('reports a sign-in that exits without signing in as failed', async () => {
    const { setup } = machine([DEFAULT_PATHS.antigravity], (call) =>
      argsAre(call, 'login') ? { code: 1, stdout: '', stderr: 'sign-in cancelled' } : recordedCli('antigravity', () => false)(call),
    )
    const done = await setup.signIn('antigravity', quiet)
    expect(done.ok).toBe(false)
    expect(done.error).toMatch(/not signed in/i)
  })

  it('signs Codex in through app-server, opening the authUrl it returns', async () => {
    const transcript = loadTranscript('test/fixtures/setup/codex-account-signed-out.jsonl')
    // The recording cancels its login; a real one ends with Codex's account/login/completed notification instead.
    const start = transcript.findIndex((line) => 'method' in line.message && line.message.method === 'account/login/start')
    const completed = { direction: 'in' as const, message: { method: 'account/login/completed', params: { loginId: 'login-0', success: true, error: null } } }
    const signInTranscript = [...transcript.slice(0, 1), transcript[1]!, transcript[2]!, transcript[start]!, transcript[start + 1]!, completed]
    const spawn = codexReplay.replayTranscript(signInTranscript)
    let signedIn = false
    const opened: string[] = []
    const account: CodexAccount = codexAccount(spawn, 'C:\\Users\\user')
    const { setup } = machine([DEFAULT_PATHS.codex], recordedCli('codex', () => signedIn), {
      codexAccount: () => ({
        read: async () => ({ email: 'user@example.com', plan: 'free' }),
        signIn: async (openUrl, signal) => {
          await account.signIn(openUrl, signal)
          signedIn = true
        },
      }),
    })
    const done = await setup.signIn('codex', { onOutput: () => {}, openUrl: (url) => opened.push(url) })
    expect(opened).toHaveLength(1)
    expect(opened[0]).toMatch(/^https:\/\/auth\.openai\.com\/oauth\/authorize\?/)
    expect(done).toMatchObject({ ok: true, status: { signedIn: true, account: 'user@example.com', plan: 'free' } })
  })

  it('logs out with each CLI’s own command', async () => {
    const commands: Record<AgentId, string[]> = { claude: ['auth', 'logout'], codex: ['logout'], antigravity: ['logout'] }
    for (const agent of ['claude', 'codex', 'antigravity'] as const) {
      const { setup, calls } = machine([DEFAULT_PATHS[agent]], recordedCli(agent, () => false))
      const done = await setup.logOut(agent)
      expect(calls.some((call) => argsAre(call, ...commands[agent]))).toBe(true)
      expect(done).toMatchObject({ ok: true, status: { signedIn: false } })
    }
  })

  it('connects at once when already signed in, without running the sign-in', async () => {
    const { setup, calls } = machine([DEFAULT_PATHS.claude], recordedCli('claude', () => true))
    const done = await setup.connect('claude', quiet)
    expect(calls.some((call) => argsAre(call, 'auth', 'login'))).toBe(false)
    expect(done).toMatchObject({ ok: true, status: { signedIn: true } })
  })

  it('connects by signing in when not signed in', async () => {
    let signedIn = false
    const { setup } = machine([DEFAULT_PATHS.claude], (call) => {
      if (argsAre(call, 'auth', 'login')) signedIn = true
      return recordedCli('claude', () => signedIn)(call)
    })
    expect(await setup.connect('claude', quiet)).toMatchObject({ ok: true, status: { signedIn: true } })
  })

  it('switches account by logging out, then signing in', async () => {
    let signedIn = true
    const { setup, calls } = machine([DEFAULT_PATHS.claude], (call) => {
      if (argsAre(call, 'auth', 'logout')) signedIn = false
      if (argsAre(call, 'auth', 'login')) signedIn = true
      return recordedCli('claude', () => signedIn)(call)
    })
    const done = await setup.switchAccount('claude', quiet)
    const order = calls.filter((call) => call.args[0] === 'auth' && call.args[1] !== 'status').map((call) => call.args[1])
    expect(order).toEqual(['logout', 'login'])
    expect(done).toMatchObject({ ok: true, status: { signedIn: true } })
  })
})
