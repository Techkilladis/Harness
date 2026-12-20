import { create } from 'zustand'
import type { AgentEvent, AgentId, PermissionDecision } from '../shared/agent'
import { findLocalUrls, markAllSeen, recordDetectedUrl, selectStageUrl, shouldAutoSwitch, type StageUrls } from '../shared/stage-urls'
import { onHostMessage, sendToHost } from './agent-port'
import { applyAgentEvent, applyLoggedEvent, newPanel, type PanelState } from './chat'

interface ClosedSession {
  agent: AgentId
  sessionId: string
}

interface HarnessState {
  project: string | null
  panels: PanelState[]
  closedSession: ClosedSession | null
  stageUrls: StageUrls
  /** Whether a server still answers at each detected URL; unknown until probed. */
  serving: Record<string, boolean>
  openProject(folder: string, agent: AgentId): void
  closePanel(panelId: string): void
  reopenSession(): void
  sendPrompt(panelId: string, prompt: string): void
  respondToPermission(panelId: string, requestId: string, decision: PermissionDecision): void
  /** Puts a typed or picked URL on the Stage; rejects text that isn't a URL. */
  loadStageUrl(url: string): Promise<void>
  markStageUrlsSeen(): void
  checkStageUrlsServing(): Promise<void>
}

let nextPanel = 1
/** The project whose remembered Stage URLs have been read back; nothing is saved before then. */
let restoredProject: string | null = null

export const useHarness = create<HarnessState>((set, get) => ({
  project: null,
  panels: [],
  closedSession: null,
  stageUrls: { current: null, entries: [] },
  serving: {},

  openProject(folder, agent) {
    for (const panel of get().panels) sendToHost({ type: 'close-panel', panelId: panel.id })
    // One Agent Panel per project until P1.10 brings several.
    const panel = newPanel(`panel-${nextPanel++}`, agent)
    set({
      project: folder,
      panels: [panel],
      closedSession: null,
      stageUrls: { current: get().stageUrls.current, entries: [] },
      serving: {},
    })
    sendToHost({ type: 'open-panel', panelId: panel.id, agent: panel.agent, cwd: folder })
    void window.harness.project.loadStageUrls(folder).then((remembered) => {
      if (get().project !== folder) return
      // Anything detected while this was loading is newer, so it stays on top.
      const { stageUrls } = get()
      const entries = [...stageUrls.entries, ...remembered.filter((r) => !stageUrls.entries.some((e) => e.url === r.url))]
      restoredProject = folder
      set({ stageUrls: { ...stageUrls, entries } })
    })
  },

  closePanel(panelId) {
    const target = get().panels.find((p) => p.id === panelId)
    if (!target) return
    sendToHost({ type: 'close-panel', panelId })
    set(({ panels, closedSession }) => ({
      panels: panels.filter((p) => p.id !== panelId),
      closedSession: target.sessionId ? { agent: target.agent, sessionId: target.sessionId } : closedSession,
    }))
  },

  reopenSession() {
    const { project, closedSession } = get()
    if (!project || !closedSession) return
    const panel = newPanel(`panel-${nextPanel++}`, closedSession.agent)
    set({ panels: [panel], closedSession: null })
    sendToHost({ type: 'open-panel', panelId: panel.id, agent: panel.agent, cwd: project, sessionId: closedSession.sessionId })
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

  async loadStageUrl(url) {
    const loaded = await window.harness.stage.load(url)
    set(({ stageUrls }) => ({ stageUrls: selectStageUrl(stageUrls, loaded) }))
  },

  markStageUrlsSeen() {
    set(({ stageUrls }) => ({ stageUrls: markAllSeen(stageUrls) }))
  },

  async checkStageUrlsServing() {
    const urls = get().stageUrls.entries.map((entry) => entry.url)
    const answers = await window.harness.stage.isServing(urls)
    set(({ serving }) => ({ serving: { ...serving, ...Object.fromEntries(urls.map((url, i) => [url, answers[i] ?? false])) } }))
  },
}))

/** The Agent output a localhost URL can turn up in: replies and tool results (a dev server's log). */
function agentOutput(event: AgentEvent): string {
  if (event.type === 'message-completed') return event.text
  if (event.type === 'tool-call-completed') return event.output
  return ''
}

onHostMessage((message) => {
  if (message.type === 'session-replay') {
    useHarness.setState(({ panels }) => ({
      panels: panels.map((panel) =>
        panel.id === message.panelId ? message.events.reduce(applyLoggedEvent, panel) : panel,
      ),
    }))
    return
  }

  useHarness.setState(({ panels }) => ({
    panels: panels.map((panel) => (panel.id === message.panelId ? applyAgentEvent(panel, message.event) : panel)),
  }))

  const panel = useHarness.getState().panels.find((p) => p.id === message.panelId)
  if (!panel) return
  for (const url of findLocalUrls(agentOutput(message.event))) {
    const previous = useHarness.getState().stageUrls
    const { urls, load } = recordDetectedUrl(previous, url, panel, Date.now())
    useHarness.setState({ stageUrls: urls })
    if (load) {
      void window.harness.stage.load(url)
    } else if (previous.current && previous.current !== url && !previous.pinned) {
      const current = previous.current
      void window.harness.stage.isServing([current, url]).then(([currentServing = false, nextServing = false]) => {
        const latest = useHarness.getState().stageUrls
        if (latest.current !== current || !shouldAutoSwitch(latest, currentServing, nextServing)) return
        useHarness.setState({ stageUrls: selectStageUrl(latest, url, false) })
        void window.harness.stage.load(url)
      })
    }
  }
})

// Each project remembers its detected URLs.
useHarness.subscribe((state, previous) => {
  if (state.project && state.project === restoredProject && state.stageUrls.entries !== previous.stageUrls.entries) {
    void window.harness.project.saveStageUrls(state.project, state.stageUrls.entries)
  }
})
