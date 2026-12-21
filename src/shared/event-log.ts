import type { AgentEvent, ImageAttachment } from './agent'

export interface FileDiff {
  path: string
  added: number
  deleted: number
  patch: string
}

export interface TurnDiffEvent {
  type: 'turn-diff'
  id: string
  source: 'git' | 'tools'
  files: FileDiff[]
}

/** An event stored in a Session's Event Log: every normalized AgentEvent plus Harness-attached events. */
export type LoggedEvent =
  | AgentEvent
  | { type: 'user-prompt'; id: string; text: string; images?: readonly ImageAttachment[] }
  | TurnDiffEvent
