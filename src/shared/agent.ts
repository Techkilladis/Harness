// The AgentAdapter contract (ADR 0002): one native adapter per Agent, normalizing each CLI's
// protocol into AgentEvents. One adapter instance drives one Session.
// So far: streaming text (P1.1), tool calls and permissions (P1.2), for Claude Code, Codex (P1.3) and
// Antigravity (P1.4), Sessions (P1.7), and models, effort and permission modes (P1.9), native interrupt
// (P1.13), image attachments (P1.14), Subagents (P1.15), turns that fail on sign-in (P1.16), and each CLI's
// version and usage limits (P1.17).

export type AgentId = 'claude' | 'codex' | 'antigravity'

/** The image types every Agent's image route takes. */
export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** An image sent with a prompt; each adapter passes it through its Agent's own image route. */
export interface ImageAttachment {
  name: string
  mimeType: ImageMimeType
  /** The image bytes, base64-encoded. */
  data: string
}

/** The user's answer to a permission card. */
export type PermissionDecision = 'approve' | 'approve-session' | 'deny'

/** Common permission mode mapped onto every Agent. */
export type PermissionMode = 'ask' | 'auto-edit' | 'plan' | 'full-auto'

/** One model option reported by an Agent CLI, with its supported effort levels if any. */
export interface ModelOption {
  id: string
  label: string
  efforts: string[]
  defaultEffort?: string
  isDefault?: boolean
}

/** Remembered model, effort and permission-mode defaults for one Agent in a project. */
export interface AgentSettings {
  model?: string
  effort?: string
  permissionMode: PermissionMode
}

/** How a permission request closed: answered, or cancelled because the turn stopped first. */
export type PermissionOutcome = PermissionDecision | 'cancelled'

/** What a tool call does, so the Agent Panel can summarize a group ("Explored 3 files"). */
export type ToolKind = 'read' | 'edit' | 'run' | 'other'

/** What an Agent CLI says it can do, read from its startup handshake. */
export interface AgentCapabilities {
  /** The CLI's own name and version, as the handshake reports them. */
  agentName: string
  version: string | null
  /** Accepts images in a prompt. */
  images: boolean
  /** Can pick up an earlier Session again. */
  resumeSessions: boolean
}

/**
 * How close the Agent is to its plan's usage limit: "near" once the CLI warns (Claude) or a window is 90% used
 * (Codex), "hit" once it refuses more turns.
 */
export type UsageLevel = 'ok' | 'near' | 'hit'

export type AgentEvent =
  /** The CLI finished its startup handshake; reported once per Session. */
  | { type: 'capabilities'; capabilities: AgentCapabilities }
  /**
   * The Agent's usage level changed (an Agent starts out "ok", which isn't reported). `resetsAt` is when the
   * limiting window resets, in ms since epoch, if the CLI says.
   */
  | { type: 'usage-limit'; level: UsageLevel; resetsAt?: number }
  /** The CLI reported its Session id (Claude: system/init; Codex: the thread id). */
  | { type: 'session-started'; sessionId: string }
  | { type: 'turn-started' }
  /** A streamed chunk of an assistant message. Subagents' messages arrive only completed. */
  | { type: 'message-delta'; messageId: string; text: string }
  /** The full text of an assistant message, once it is complete. */
  | { type: 'message-completed'; messageId: string; text: string; subagentId?: string }
  /**
   * The Agent spawned a Subagent from its tool call `toolCallId`. The Subagent's own messages, tool calls and
   * permission requests carry its `subagentId`.
   */
  | { type: 'subagent-started'; subagentId: string; toolCallId: string; name: string }
  | { type: 'subagent-ended'; subagentId: string; outcome: 'success' | 'error' }
  | {
      type: 'tool-call-started'
      toolCallId: string
      /** Set when a Subagent made the call. */
      subagentId?: string
      toolName: string
      kind: ToolKind
      /** The one argument worth showing: a project-relative path, a command, a pattern or a URL. */
      detail: string
      input: Record<string, unknown>
    }
  | { type: 'tool-call-completed'; toolCallId: string; output: string; isError: boolean }
  /**
   * The Agent waits for an answer through `respondToPermission(requestId, …)`. `toolCallId` links the
   * card to its tool call; Claude uses the same value for both, Codex doesn't.
   */
  | {
      type: 'permission-requested'
      requestId: string
      toolCallId: string
      toolName: string
      detail: string
      input: Record<string, unknown>
      /** The CLI's own wording for the prompt, when it gives one ("Claude wants to read foo.txt"). */
      title?: string
      /** Set when a Subagent asks. */
      subagentId?: string
    }
  | { type: 'permission-resolved'; requestId: string; decision: PermissionOutcome }
  /**
   * "interrupted": the user stopped the turn (`interruptTurn`), and the Agent stopped natively. `needsSignIn`: it
   * failed because the CLI isn't signed in, so the Agent Panel offers Reconnect.
   */
  | { type: 'turn-ended'; outcome: 'success' | 'error' | 'interrupted'; error?: string; needsSignIn?: true; usageLimit?: true }

/** One Session reported by an Agent CLI's own store. */
export interface SessionSummary {
  sessionId: string
  /** Auto name from the CLI's store (first prompt or summary). */
  name: string
  /** Last modified time in ms since epoch. */
  updatedAt: number
}

/** One slash command or skill reported by an Agent CLI (or curated table). */
export interface SlashCommand {
  name: string
  description?: string
  kind?: 'command' | 'skill'
  /** Reported as terminal-only by the CLI (Harness has no PTY). */
  terminalOnly?: boolean
}

export interface AgentAdapter {
  startSession(options: {
    cwd: string
    sessionId?: string
    model?: string
    effort?: string
    permissionMode?: PermissionMode
  }): Promise<void>
  /** Lists this project folder's Sessions from the Agent's own store, newest first. */
  listSessions(cwd: string): Promise<SessionSummary[]>
  /** Lists the models (and their effort levels) this Agent supports. */
  listModels(): Promise<ModelOption[]>
  /** Lists the slash commands and skills this Agent supports. */
  listCommands(): Promise<SlashCommand[]>
  setModel(model: string): Promise<void>
  setEffort(effort: string): Promise<void>
  setPermissionMode(mode: PermissionMode): Promise<void>
  /** Starts a turn; `images` go through the Agent's image route (Claude image blocks, Codex `localImage`, ACP image blocks). */
  startTurn(prompt: string, images?: readonly ImageAttachment[]): Promise<void>
  /**
   * Stops the open turn the Agent's own way; it then ends with outcome "interrupted" and the Session
   * takes the next turn as usual. Open permission requests close as cancelled. No-op with no open turn.
   */
  interruptTurn(): void
  /**
   * Answers an open permission request. "approve-session" stops asking again in this Session: for that
   * tool, or for a shell tool, that exact command.
   */
  respondToPermission(requestId: string, decision: PermissionDecision): void
  /** Every event of the Session, in order, across CLI restarts. Ends when the adapter is closed. */
  readonly events: AsyncIterable<AgentEvent>
  close(): void
}
