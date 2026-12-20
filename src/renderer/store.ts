import { create } from 'zustand'
import type { AgentId, PermissionDecision } from '../shared/agent'
import { onHostMessage, sendToHost } from './agent-port'
import { applyAgentEvent, newPanel, type PanelState } from './chat'

interface HarnessState {
  project: string | null
  panels: PanelState[]
  openProject(folder: string, agent: AgentId): void
  sendPrompt(panelId: string, prompt: string): void
  respondToPermission(panelId: string, requestId: string, decision: PermissionDecision): void
}

let nextPanel = 1

export const useHarness = create<HarnessState>((set, get) => ({
  project: null,
  panels: [],

  openProject(folder, agent) {
    for (const panel of get().panels) sendToHost({ type: 'close-panel', panelId: panel.id })
    // One Agent Panel per project until P1.10 brings several.
    const panel = newPanel(`panel-${nextPanel++}`, agent)
    set({ project: folder, panels: [panel] })
    sendToHost({ type: 'open-panel', panelId: panel.id, agent: panel.agent, cwd: folder })
  },

  sendPrompt(panelId, prompt) {
    set(({ panels }) => ({
      panels: panels.map((panel) =>
        panel.id === panelId
          ? { ...panel, items: [...panel.items, { kind: 'user', id: `user-${panel.items.length}`, text: prompt }] }
          : panel,
      ),
    }))
    sendToHost({ type: 'start-turn', panelId, prompt })
  },

  respondToPermission(panelId, requestId, decision) {
    sendToHost({ type: 'respond-permission', panelId, requestId, decision })
  },
}))

onHostMessage((message) => {
  useHarness.setState(({ panels }) => ({
    panels: panels.map((panel) => (panel.id === message.panelId ? applyAgentEvent(panel, message.event) : panel)),
  }))
})
