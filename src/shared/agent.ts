// The AgentAdapter contract (ADR 0002): one native adapter per Agent, normalizing each CLI's
// protocol into AgentEvents. One adapter instance drives one Session.
// P1.1 covers streaming text; later slices add tool calls, permissions, Subagents, models and Sessions.

export type AgentId = 'claude'

export type AgentEvent =
  /** The CLI reported its Session id (Claude: system/init). */
  | { type: 'session-started'; sessionId: string }
  | { type: 'turn-started' }
  /** A streamed chunk of an assistant message. */
  | { type: 'message-delta'; messageId: string; text: string }
  /** The full text of an assistant message, once it is complete. */
  | { type: 'message-completed'; messageId: string; text: string }
  | { type: 'turn-ended'; outcome: 'success' | 'error'; error?: string }

export interface AgentAdapter {
  startSession(options: { cwd: string }): Promise<void>
  startTurn(prompt: string): Promise<void>
  /** Every event of the Session, in order, across CLI restarts. Ends when the adapter is closed. */
  readonly events: AsyncIterable<AgentEvent>
  close(): void
}
