import type { AgentEvent, ImageAttachment } from './agent'
import type { AnnotationRecord } from './annotations'
import type { ContextPack } from './recording'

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

export interface AnnotationBatchEvent {
  type: 'annotation-batch'
  id: string
  annotations: AnnotationRecord[]
}

export interface RecordingBatchEvent {
  type: 'recording-batch'
  id: string
  recordings: ContextPack[]
}

/** An event stored in a Session's Event Log: every normalized AgentEvent plus Harness-attached events. */
export type LoggedEvent =
  | AgentEvent
  | { type: 'user-prompt'; id: string; text: string; images?: readonly ImageAttachment[] }
  | TurnDiffEvent
  | AnnotationBatchEvent
  | RecordingBatchEvent
