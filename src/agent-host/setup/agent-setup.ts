// Set up your Agents (SPEC "Set up your Agents"): finds each Agent CLI, reads its version and sign-in status,
// installs it with the vendor's own installer, and signs in, out or over with the CLI's own commands.
// Harness never sees tokens: every step runs the CLI and re-checks its status.
import { win32 } from 'node:path'
import type { AgentId } from '../../shared/agent'
import { INSTALL_COMMANDS, type AgentStatus } from '../../shared/agent-setup'
import type { CodexAccount } from './codex-account'

export interface RunResult {
  /** The exit code; null when the process was stopped. */
  code: number | null
  stdout: string
  stderr: string
}

/** Runs a program to completion; `onOutput` gets its stdout and stderr as they arrive, and `signal` stops it. */
export type RunCommand = (
  file: string,
  args: string[],
  options?: { onOutput?(text: string): void; signal?: AbortSignal },
) => Promise<RunResult>

export interface BinaryOverrides {
  load(): Partial<Record<AgentId, string>>
  save(overrides: Partial<Record<AgentId, string>>): void
}

export interface AgentSetupDeps {
  run: RunCommand
  isFile(path: string): boolean
  env: { PATH?: string | undefined; USERPROFILE?: string | undefined; LOCALAPPDATA?: string | undefined }
  overrides: BinaryOverrides
  /** Codex's account through `codex app-server`, run from that binary. */
  codexAccount(codexPath: string): CodexAccount
  /** How often to re-check status while a shell sign-in runs. */
  pollMs?: number
  /** How long a sign-in may wait for the browser before Harness gives up on it. */
  signInTimeoutMs?: number
}

/** Where a sign-in reports to: its streamed output, and the page to open in the browser of the window that asked. */
export interface SignInIO {
  onOutput(text: string): void
  openUrl(url: string): void
}

export interface SetupResult {
  ok: boolean
  status: AgentStatus
  /** What went wrong, when it didn't work. */
  error?: string
}

export interface AgentSetup {
  /** The binary to run for `agent`: the override, else the first on PATH, else the installer's default location. */
  binaryPath(agent: AgentId): string
  status(agent: AgentId): Promise<AgentStatus>
  /** Runs the vendor's installer (INSTALL_COMMANDS) in PowerShell, streaming its output, then re-checks. */
  install(agent: AgentId, onOutput: (text: string) => void): Promise<SetupResult>
  /** Checks status; signs in only if not signed in. */
  connect(agent: AgentId, io: SignInIO): Promise<SetupResult>
  /** Runs the CLI's own browser sign-in, then re-checks; gives up after `signInTimeoutMs`. */
  signIn(agent: AgentId, io: SignInIO): Promise<SetupResult>
  logOut(agent: AgentId): Promise<SetupResult>
  /** Log out, then sign in. */
  switchAccount(agent: AgentId, io: SignInIO): Promise<SetupResult>
  /** Overrides the binary (null clears the override), then re-checks. */
  setBinary(agent: AgentId, path: string | null): Promise<AgentStatus>
}

const EXE_NAMES: Record<AgentId, string> = { claude: 'claude.exe', codex: 'codex.exe', antigravity: 'agy.exe' }

const LOG_OUT_ARGS: Record<AgentId, string[]> = { claude: ['auth', 'logout'], codex: ['logout'], antigravity: ['logout'] }

/** Shell sign-ins: the CLI opens the browser and (by its docs) exits once signed in. Codex signs in over app-server. */
const SIGN_IN_ARGS: Record<Exclude<AgentId, 'codex'>, string[]> = { claude: ['auth', 'login'], antigravity: ['login'] }

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const parseVersion = (output: string) => output.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0] ?? null

const powershell = (command: string) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]

/** Adds `dir` to the user's PATH (the Claude Code installer doesn't), unless it is already there. */
const addToUserPath = (dir: string) => {
  const quoted = `'${dir.replaceAll("'", "''")}'`
  return (
    `$path = [Environment]::GetEnvironmentVariable('Path', 'User'); ` +
    `if (-not (($path -split ';') -contains ${quoted})) { ` +
    `[Environment]::SetEnvironmentVariable('Path', (@($path.TrimEnd(';'), ${quoted}) -ne '' -join ';'), 'User') }`
  )
}

export function createAgentSetup(deps: AgentSetupDeps): AgentSetup {
  const { run, isFile, env, overrides, pollMs = 2000, signInTimeoutMs = 5 * 60_000 } = deps
  const home = env.USERPROFILE ?? ''
  const localAppData = env.LOCALAPPDATA ?? ''
  const defaultPaths: Record<AgentId, string> = {
    claude: win32.join(home, '.local', 'bin', 'claude.exe'),
    codex: win32.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'),
    antigravity: win32.join(localAppData, 'agy', 'bin', 'agy.exe'),
  }

  function onPath(agent: AgentId): string | null {
    for (const dir of (env.PATH ?? '').split(';')) {
      if (!dir.trim()) continue
      const candidate = win32.join(dir.trim().replace(/^"|"$/g, ''), EXE_NAMES[agent])
      if (isFile(candidate)) return candidate
    }
    return null
  }

  function resolve(agent: AgentId): { path: string; overridden: boolean } {
    const override = overrides.load()[agent]
    if (override) return { path: override, overridden: true }
    return { path: onPath(agent) ?? defaultPaths[agent], overridden: false }
  }

  async function signedInStatus(agent: AgentId, path: string): Promise<Pick<AgentStatus, 'signedIn' | 'account' | 'plan'>> {
    const out = { signedIn: false, account: null, plan: null }
    switch (agent) {
      case 'claude': {
        const { stdout } = await run(path, ['auth', 'status', '--json'])
        const parsed = JSON.parse(stdout) as { loggedIn?: boolean; email?: string; subscriptionType?: string }
        if (!parsed.loggedIn) return out
        return { signedIn: true, account: parsed.email ?? null, plan: parsed.subscriptionType ?? null }
      }
      case 'codex': {
        const { code } = await run(path, ['login', 'status'])
        if (code !== 0) return out
        const account = await deps.codexAccount(path).read().catch(() => null)
        return { signedIn: true, account: account?.email ?? null, plan: account?.plan ?? null }
      }
      case 'antigravity': {
        const { code, stdout } = await run(path, ['login', '--status'])
        if (code !== 0) return out
        return { signedIn: true, account: stdout.match(/Signed in as (\S+?)(?: \(|\.?\s*$)/m)?.[1] ?? null, plan: null }
      }
    }
  }

  async function status(agent: AgentId): Promise<AgentStatus> {
    const { path, overridden } = resolve(agent)
    const base: AgentStatus = { agent, binaryPath: path, overridden, installed: false, version: null, signedIn: false, account: null, plan: null }
    if (!isFile(path)) return base
    const installed = { ...base, installed: true }
    try {
      const version = parseVersion((await run(path, ['--version'])).stdout)
      try {
        return { ...installed, version, ...(await signedInStatus(agent, path)) }
      } catch (error) {
        return { ...installed, version, error: errorMessage(error) }
      }
    } catch (error) {
      return { ...installed, error: errorMessage(error) }
    }
  }

  async function install(agent: AgentId, onOutput: (text: string) => void): Promise<SetupResult> {
    let error: string | undefined
    try {
      const result = await run('powershell.exe', powershell(INSTALL_COMMANDS[agent]), { onOutput })
      if (result.code !== 0) error = `The installer exited with code ${result.code}.${result.stderr.trim() ? ` ${result.stderr.trim()}` : ''}`
      if (!error && agent === 'claude') {
        await run('powershell.exe', powershell(addToUserPath(win32.dirname(defaultPaths.claude))), { onOutput })
      }
    } catch (cause) {
      error = errorMessage(cause)
    }
    const checked = await status(agent)
    if (!error && !checked.installed) error = `The installer finished, but ${checked.binaryPath} isn't there.`
    return error ? { ok: false, status: checked, error } : { ok: true, status: checked }
  }

  /**
   * Runs a shell sign-in, finishing when it exits, as soon as status says signed in, or when `signal` aborts
   * (the timeout), whichever comes first; then stops the command.
   */
  async function shellSignIn(agent: Exclude<AgentId, 'codex'>, path: string, onOutput: (text: string) => void, signal: AbortSignal): Promise<void> {
    const login = new AbortController()
    const exited = run(path, SIGN_IN_ARGS[agent], { onOutput, signal: login.signal }).catch(() => undefined)
    const polled = (async () => {
      while (!signal.aborted && !login.signal.aborted) {
        await new Promise((resolve) => setTimeout(resolve, pollMs))
        if (login.signal.aborted) return
        if (await signedInStatus(agent, path).then((s) => s.signedIn, () => false)) return
      }
    })()
    const timedOut = new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }))
    await Promise.race([exited, polled, timedOut])
    login.abort()
  }

  async function signIn(agent: AgentId, { onOutput, openUrl }: SignInIO): Promise<SetupResult> {
    const { path } = resolve(agent)
    const timeout = AbortSignal.timeout(signInTimeoutMs)
    let error: string | undefined
    try {
      if (agent === 'codex') {
        const opened = (url: string) => {
          onOutput(`Opening ${url}\n`)
          openUrl(url)
        }
        await deps.codexAccount(path).signIn(opened, timeout)
      } else {
        await shellSignIn(agent, path, onOutput, timeout)
      }
    } catch (cause) {
      error = errorMessage(cause)
    }
    if (timeout.aborted) error = 'Sign-in timed out.'
    const checked = await status(agent)
    if (checked.signedIn) return { ok: true, status: checked }
    return { ok: false, status: checked, error: error ?? 'Still not signed in.' }
  }

  async function logOut(agent: AgentId): Promise<SetupResult> {
    let error: string | undefined
    try {
      const result = await run(resolve(agent).path, LOG_OUT_ARGS[agent])
      if (result.code !== 0) error = result.stderr.trim() || `Log out exited with code ${result.code}.`
    } catch (cause) {
      error = errorMessage(cause)
    }
    const checked = await status(agent)
    if (!error && checked.signedIn) error = 'Still signed in.'
    return error ? { ok: false, status: checked, error } : { ok: true, status: checked }
  }

  return {
    binaryPath: (agent) => resolve(agent).path,
    status,
    install,
    async connect(agent, io) {
      const checked = await status(agent)
      return checked.signedIn ? { ok: true, status: checked } : signIn(agent, io)
    },
    signIn,
    logOut,
    async switchAccount(agent, io) {
      const out = await logOut(agent)
      return out.ok ? signIn(agent, io) : out
    },
    async setBinary(agent, path) {
      const next = { ...overrides.load() }
      if (path?.trim()) next[agent] = path.trim()
      else delete next[agent]
      overrides.save(next)
      return status(agent)
    },
  }
}
