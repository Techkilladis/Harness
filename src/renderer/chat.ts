import type { AgentEvent, AgentId } from '../shared/agent'

export type ChatItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean }
  | { kind: 'error'; id: string; text: string }

export interface PanelState {
  id: string
  agent: AgentId
  sessionId: string | null
  items: ChatItem[]
  working: boolean
}

export function newPanel(id: string, agent: AgentId): PanelState {
  return { id, agent, sessionId: null, items: [], working: false }
}

/** Folds one AgentEvent into an Agent Panel's chat. */
export function applyAgentEvent(panel: PanelState, event: AgentEvent): PanelState {
  switch (event.type) {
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
    case 'turn-ended': {
      const items = panel.items.map((item) => (item.kind === 'assistant' ? { ...item, streaming: false } : item))
      if (event.outcome === 'error') {
        items.push({ kind: 'error', id: `error-${items.length}`, text: event.error ?? 'The turn failed.' })
      }
      return { ...panel, items, working: false }
    }
  }
}
