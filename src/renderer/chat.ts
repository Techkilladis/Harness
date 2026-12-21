import type { AgentCapabilities, AgentEvent, AgentId, ImageAttachment, ModelOption, SlashCommand, ToolKind } from '../shared/agent'
import type { FileDiff, LoggedEvent } from '../shared/event-log'
import type { QueuedPrompt } from '../shared/prompt-queue'

export interface ToolCall {
  id: string
  toolName: string
  kind: ToolKind
  detail: string
  status: 'running' | 'done' | 'failed'
  output?: string
}

export interface PermissionRequest {
  requestId: string
  toolName: string
  detail: string
  title?: string
}

export type ChatItem =
  | { kind: 'user'; id: string; text: string; images?: readonly ImageAttachment[] }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  /** Consecutive tool calls, shown as one collapsed group. */
  | { kind: 'tools'; id: string; calls: ToolCall[] }
  | { kind: 'diff'; id: string; source: 'git' | 'tools'; files: FileDiff[] }
  | { kind: 'error'; id: string; text: string }
  /** Where the user stopped a turn. */
  | { kind: 'interrupted'; id: string }

export interface PanelState {
  id: string
  agent: AgentId
  sessionId: string | null
  /** From the Agent's handshake, once it reports one; the "untested version" badge (P1.17) reads it. */
  capabilities: AgentCapabilities | null
  /** Models (and effort levels) reported by the Agent for this Session. */
  models: ModelOption[]
  /** Slash commands and skills reported by the Agent for this Session. */
  commands: SlashCommand[]
  items: ChatItem[]
  /** Permission cards waiting for an answer, oldest first. */
  permissions: PermissionRequest[]
  working: boolean
  /** Stop was pressed; the turn is winding down. */
  interrupting: boolean
  /** Prompts sent during a turn, waiting to go out in order. */
  queue: readonly QueuedPrompt[]
  /** The last turn failed, so pending prompts wait until a turn succeeds. */
  queueHeld: boolean
}

export function newPanel(id: string, agent: AgentId): PanelState {
  return {
    id,
    agent,
    sessionId: null,
    capabilities: null,
    models: [],
    commands: [],
    items: [],
    permissions: [],
    working: false,
    interrupting: false,
    queue: [],
    queueHeld: false,
  }
}

/** Folds one Event Log entry (AgentEvent or user prompt) into an Agent Panel's chat. */
export function applyLoggedEvent(panel: PanelState, event: LoggedEvent): PanelState {
  if (event.type === 'user-prompt') {
    const { id, text, images } = event
    return { ...panel, items: [...panel.items, { kind: 'user', id, text, ...(images?.length ? { images } : {}) }] }
  }
  if (event.type === 'turn-diff') {
    return {
      ...panel,
      items: [...panel.items, { kind: 'diff', id: event.id, source: event.source, files: event.files }],
    }
  }
  return applyAgentEvent(panel, event)
}

/** Folds one AgentEvent into an Agent Panel's chat. */
export function applyAgentEvent(panel: PanelState, event: AgentEvent): PanelState {
  switch (event.type) {
    case 'capabilities':
      return { ...panel, capabilities: event.capabilities }
    case 'session-started':
      return { ...panel, sessionId: event.sessionId }
    case 'turn-started':
      return { ...panel, working: true }
    case 'message-delta':
    case 'message-completed': {
      const streaming = event.type === 'message-delta'
      const index = panel.items.findIndex((item) => item.kind === 'assistant' && item.id === event.messageId)
      if (index === -1) {
        return { ...panel, items: [...panel.items, { kind: 'assistant', id: event.messageId, text: event.text, streaming }] }
      }
      const current = panel.items[index] as Extract<ChatItem, { kind: 'assistant' }>
      const text = streaming ? current.text + event.text : event.text
      const items = panel.items.with(index, { ...current, text, streaming })
      return { ...panel, items }
    }
    case 'tool-call-started': {
      const { toolCallId: id, toolName, kind, detail } = event
      const call: ToolCall = { id, toolName, kind, detail, status: 'running' }
      const last = panel.items.at(-1)
      if (last?.kind === 'tools') {
        return { ...panel, items: panel.items.with(-1, { ...last, calls: [...last.calls, call] }) }
      }
      return { ...panel, items: [...panel.items, { kind: 'tools', id: `tools-${call.id}`, calls: [call] }] }
    }
    case 'tool-call-completed': {
      const items = panel.items.map((item) =>
        item.kind !== 'tools' || !item.calls.some((call) => call.id === event.toolCallId)
          ? item
          : {
              ...item,
              calls: item.calls.map((call) =>
                call.id === event.toolCallId
                  ? { ...call, status: event.isError ? ('failed' as const) : ('done' as const), output: event.output }
                  : call,
              ),
            },
      )
      return { ...panel, items }
    }
    case 'permission-requested': {
      const { requestId, toolName, detail, title } = event
      return { ...panel, permissions: [...panel.permissions, { requestId, toolName, detail, ...(title ? { title } : {}) }] }
    }
    case 'permission-resolved':
      return { ...panel, permissions: panel.permissions.filter((p) => p.requestId !== event.requestId) }
    case 'turn-ended': {
      const items = panel.items.map((item) => (item.kind === 'assistant' ? { ...item, streaming: false } : item))
      if (event.outcome === 'error') {
        items.push({ kind: 'error', id: `error-${items.length}`, text: event.error ?? 'The turn failed.' })
      }
      if (event.outcome === 'interrupted') items.push({ kind: 'interrupted', id: `interrupted-${items.length}` })
      return { ...panel, items, permissions: [], working: false, interrupting: false, queueHeld: event.outcome === 'error' }
    }
  }
}
