import type { AgentEvent } from './agent'

/** An event stored in a Session's Event Log: every normalized AgentEvent plus the user's prompts. */
export type LoggedEvent = AgentEvent | { type: 'user-prompt'; id: string; text: string }
