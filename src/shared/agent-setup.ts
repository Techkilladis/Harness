// Set up your Agents (SPEC "Set up your Agents"): each Agent CLI's install, sign-in and status, as the
// first-run cards and Settings → Agents show them. The Agent host runs the commands; Harness never sees tokens.
import type { AgentId } from './agent'

export interface AgentStatus {
  agent: AgentId
  /** The binary Harness runs: the override, else the first on PATH, else where the vendor's installer puts it. */
  binaryPath: string
  /** Set by Settings → Agents rather than found. */
  overridden: boolean
  installed: boolean
  version: string | null
  signedIn: boolean
  /** The signed-in account (an email), when the CLI reports one. */
  account: string | null
  /** The subscription plan, when the CLI reports one. */
  plan: string | null
  /** Why the check failed, when it did. */
  error?: string
}

/** `connect`: check status, and sign in only if not signed in (a failed turn's Reconnect). */
export type SetupAction = 'status' | 'install' | 'connect' | 'sign-in' | 'log-out' | 'switch-account'

/** Each vendor's official per-user installer, exactly as Harness runs it in PowerShell (SPEC "Agents"). */
export const INSTALL_COMMANDS: Record<AgentId, string> = {
  claude: 'irm https://claude.ai/install.ps1 | iex',
  codex: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
  antigravity: 'irm https://antigravity.google/cli/install.ps1 | iex',
}

/** The sign-in command to run yourself, when Harness's own sign-in can't finish. */
export const SIGN_IN_COMMANDS: Record<AgentId, string> = {
  claude: 'claude auth login',
  codex: 'codex login',
  antigravity: 'agy login',
}
