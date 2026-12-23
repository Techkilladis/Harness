import type {
  AgentCapabilities,
  AgentEvent,
  AgentId,
  ImageAttachment,
  ModelOption,
  SlashCommand,
  ToolKind,
  UsageLevel,
} from '../shared/agent'
import type { FileDiff, LoggedEvent } from '../shared/event-log'
import type { QueuedPrompt } from '../shared/prompt-queue'
import type { ContextPack } from '../shared/recording'

export interface ToolCall {
  id: string
  toolName: string
  kind: ToolKind
  detail: string
  status: 'running' | 'done' | 'failed'
  output?: string
  /** The Subagent this call spawned, shown nested inside it. */
  subagent?: Subagent
}

/** A Subagent's own work: its tool calls, grouped as in the chat, and its messages. */
export type SubagentItem = Extract<ChatItem, { kind: 'tools' }> | { kind: 'message'; id: string; text: string }

export interface Subagent {
  id: string
  name: string
  /** "stopped": the turn ended before the Subagent did. */
  status: 'running' | 'done' | 'failed' | 'stopped'
  items: SubagentItem[]
}

export interface PermissionRequest {
  requestId: string
  toolName: string
  detail: string
  title?: string
  /** Set when a Subagent asks; its card and Tray card name it. */
  subagentId?: string
  subagentName?: string
}

export type ChatItem =
  | { kind: 'user'; id: string; text: string; images?: readonly ImageAttachment[] }
  | { kind: 'recordings'; id: string; recordings: ContextPack[] }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  /** Consecutive tool calls, shown as one collapsed group. */
  | { kind: 'tools'; id: string; calls: ToolCall[] }
  /** `reviewed` once the user opens it; until then its files count toward overlap badges. */
  | { kind: 'diff'; id: string; source: 'git' | 'tools'; files: FileDiff[]; reviewed: boolean }
  /** The Agent neared or hit its usage limit. */
  | { kind: 'usage'; id: string; level: Exclude<UsageLevel, 'ok'>; resetsAt?: number }
  /** `needsSignIn`: the turn failed because the Agent isn't signed in, so the panel offers Reconnect. */
  | { kind: 'error'; id: string; text: string; needsSignIn?: true }
  /** Where the user stopped a turn. */
  | { kind: 'interrupted'; id: string }

export interface PanelState {
  id: string
  agent: AgentId
  sessionId: string | null
  /**
   * A prompt was sent, or an existing Session resumed. Codex and Antigravity name a Session as soon as it opens,
   * but one that never had a prompt can't be resumed.
   */
  started: boolean
  /** From the Agent's handshake, once it reports one; the "untested version" badge reads it. */
  capabilities: AgentCapabilities | null
  /** How close the Agent is to its usage limit; near or hit shows a Tray card. */
  usage: { level: UsageLevel; resetsAt?: number }
  /** The usage Tray card was dismissed; it comes back when the level changes. */
  usageDismissed: boolean
  /** Models (and effort levels) reported by the Agent for this Session. */
  models: ModelOption[]
  /** Slash commands and skills reported by the Agent for this Session. */
  commands: SlashCommand[]
  /** The Agent has answered with its commands, even if there are none. */
  commandsListed: boolean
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
    started: false,
    capabilities: null,
    usage: { level: 'ok' },
    usageDismissed: false,
    models: [],
    commands: [],
    commandsListed: false,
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
      items: [...panel.items, { kind: 'diff', id: event.id, source: event.source, files: event.files, reviewed: false }],
    }
  }
  if (event.type === 'annotation-batch') return panel
  if (event.type === 'recording-batch') {
    return { ...panel, items: [...panel.items, { kind: 'recordings', id: event.id, recordings: event.recordings }] }
  }
  return applyAgentEvent(panel, event)
}

/**
 * Folds a resumed Session's Event Log into its panel. It is history: its diffs count as reviewed and its usage
 * reports and CLI version as stale, so they raise no overlap badges, Tray cards or version badge.
 */
export function replaySession(panel: PanelState, events: readonly LoggedEvent[]): PanelState {
  const replayed = events.reduce(applyLoggedEvent, panel)
  // Older resumed logs may contain repeated user-N / diff-turn-N IDs; keep React keys unique.
  const seen = new Map<string, number>()
  const items = replayed.items.map((item) => {
    const count = seen.get(item.id) ?? 0
    seen.set(item.id, count + 1)
    const id = count === 0 ? item.id : `${item.id}-dup-${count}`
    return item.kind === 'diff' ? { ...item, id, reviewed: true } : id === item.id ? item : { ...item, id }
  })
  return { ...replayed, items, usage: panel.usage, capabilities: panel.capabilities }
}

/** The user opened a turn's diff, so its files no longer count toward overlap badges. */
export function markDiffReviewed(panel: PanelState, diffId: string): PanelState {
  const items = panel.items.map((item) => (item.kind === 'diff' && item.id === diffId ? { ...item, reviewed: true } : item))
  return { ...panel, items }
}

/** Adds a tool call to the group at the end of `items`, or starts a group. */
function appendCall<T extends ChatItem | SubagentItem>(items: readonly T[], call: ToolCall): T[] {
  const last = items.at(-1)
  if (last?.kind === 'tools') return items.with(-1, { ...last, calls: [...last.calls, call] } as T)
  return [...items, { kind: 'tools', id: `tools-${call.id}`, calls: [call] } as T]
}

/** Applies `update` to every tool call in `items`, Subagents' calls included. */
function mapCalls<T extends ChatItem | SubagentItem>(items: readonly T[], update: (call: ToolCall) => ToolCall): T[] {
  return items.map((item) => {
    if (item.kind !== 'tools') return item
    const calls = item.calls.map((call) => {
      const next = update(call)
      return next.subagent ? { ...next, subagent: { ...next.subagent, items: mapCalls(next.subagent.items, update) } } : next
    })
    return { ...item, calls }
  })
}

const updateSubagent = (items: readonly ChatItem[], id: string, update: (subagent: Subagent) => Subagent) =>
  mapCalls(items, (call) => (call.subagent?.id === id ? { ...call, subagent: update(call.subagent) } : call))

function findSubagent(items: readonly (ChatItem | SubagentItem)[], id: string): Subagent | undefined {
  for (const item of items) {
    if (item.kind !== 'tools') continue
    for (const { subagent } of item.calls) {
      const found = subagent && (subagent.id === id ? subagent : findSubagent(subagent.items, id))
      if (found) return found
    }
  }
  return undefined
}

/** The live one-line status of a Subagent: what it is doing now, or how it ended. */
export function subagentStatusLine(subagent: Subagent, panel: Pick<PanelState, 'working' | 'permissions'>): string {
  if (subagent.status === 'done') return 'Done'
  if (subagent.status === 'failed') return 'Failed'
  if (subagent.status === 'stopped') return 'Stopped'
  if (panel.permissions.some((request) => request.subagentId === subagent.id)) return 'Waiting for approval'
  const last = subagent.items.at(-1)
  if (last?.kind === 'message') return last.text.trim().split('\n')[0]!
  const call = last?.calls.at(-1)
  return call ? `${call.toolName} ${call.detail}`.trim() : 'Starting…'
}

/** Folds one AgentEvent into an Agent Panel's chat. */
export function applyAgentEvent(panel: PanelState, event: AgentEvent): PanelState {
  switch (event.type) {
    case 'capabilities':
      return { ...panel, capabilities: event.capabilities }
    case 'usage-limit': {
      const { level, resetsAt } = event
      const usage = { level, ...(resetsAt ? { resetsAt } : {}) }
      if (level === 'ok') return { ...panel, usage, usageDismissed: false }
      const notice: ChatItem = { kind: 'usage', id: `usage-${panel.items.length}`, level, ...(resetsAt ? { resetsAt } : {}) }
      return { ...panel, usage, usageDismissed: false, items: [...panel.items, notice] }
    }
    case 'session-started':
      return { ...panel, sessionId: event.sessionId }
    case 'turn-started':
      return { ...panel, working: true }
    case 'message-delta':
    case 'message-completed': {
      if (event.type === 'message-completed' && event.subagentId) {
        const message: SubagentItem = { kind: 'message', id: event.messageId, text: event.text }
        return { ...panel, items: updateSubagent(panel.items, event.subagentId, (s) => ({ ...s, items: [...s.items, message] })) }
      }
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
      if (event.subagentId) {
        return { ...panel, items: updateSubagent(panel.items, event.subagentId, (s) => ({ ...s, items: appendCall(s.items, call) })) }
      }
      return { ...panel, items: appendCall(panel.items, call) }
    }
    case 'tool-call-completed': {
      const status = event.isError ? ('failed' as const) : ('done' as const)
      const items = mapCalls(panel.items, (call) => (call.id === event.toolCallId ? { ...call, status, output: event.output } : call))
      return { ...panel, items }
    }
    case 'subagent-started': {
      const { subagentId: id, name } = event
      const subagent: Subagent = { id, name, status: 'running', items: [] }
      return { ...panel, items: mapCalls(panel.items, (call) => (call.id === event.toolCallId ? { ...call, subagent } : call)) }
    }
    case 'subagent-ended': {
      const status = event.outcome === 'success' ? ('done' as const) : ('failed' as const)
      return { ...panel, items: updateSubagent(panel.items, event.subagentId, (s) => ({ ...s, status })) }
    }
    case 'permission-requested': {
      const { requestId, toolName, detail, title, subagentId } = event
      const subagentName = subagentId ? findSubagent(panel.items, subagentId)?.name : undefined
      const request: PermissionRequest = {
        requestId,
        toolName,
        detail,
        ...(title ? { title } : {}),
        ...(subagentId ? { subagentId } : {}),
        ...(subagentName ? { subagentName } : {}),
      }
      return { ...panel, permissions: [...panel.permissions, request] }
    }
    case 'permission-resolved':
      return { ...panel, permissions: panel.permissions.filter((p) => p.requestId !== event.requestId) }
    case 'turn-ended': {
      const stopRunning = (call: ToolCall) =>
        call.subagent?.status === 'running' ? { ...call, subagent: { ...call.subagent, status: 'stopped' as const } } : call
      const items = mapCalls(panel.items, stopRunning).map((item) => (item.kind === 'assistant' ? { ...item, streaming: false } : item))
      // A turn refused at the usage limit already shows its usage notice.
      if (event.outcome === 'error' && !event.usageLimit) {
        items.push({
          kind: 'error',
          id: `error-${items.length}`,
          text: event.error ?? 'The turn failed.',
          ...(event.needsSignIn ? { needsSignIn: true as const } : {}),
        })
      }
      if (event.outcome === 'interrupted') items.push({ kind: 'interrupted', id: `interrupted-${items.length}` })
      return { ...panel, items, permissions: [], working: false, interrupting: false, queueHeld: event.outcome === 'error' }
    }
  }
}
