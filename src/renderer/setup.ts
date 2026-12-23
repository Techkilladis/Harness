// Set up your Agents in the renderer: the first-run cards and Settings → Agents share this state. The Agent
// host runs every check, install and sign-in; this keeps each card's status, running action and output.
import { create } from 'zustand'
import type { AgentId } from '../shared/agent'
import type { AgentStatus, SetupAction } from '../shared/agent-setup'
import { onHostMessage, sendToHost } from './agent-port'

export const AGENT_IDS: AgentId[] = ['claude', 'codex', 'antigravity']

export interface AgentCardState {
  status: AgentStatus | null
  /** The action running now. */
  busy: SetupAction | null
  /** What the running (or last) install or sign-in printed. */
  output: string
  /** The last action that failed, and why. */
  failed: { action: SetupAction; error: string } | null
}

interface SetupState {
  /** Null until the Agent host says whether the first-run cards were finished. */
  firstRunDone: boolean | null
  settingsOpen: boolean
  agents: Record<AgentId, AgentCardState>
  load(): void
  /** Re-checks every Agent's status. */
  checkAll(): void
  run(agent: AgentId, action: SetupAction): void
  setBinary(agent: AgentId, path: string | null): void
  finishFirstRun(): void
  openSettings(): void
  closeSettings(): void
}

const emptyCard = (): AgentCardState => ({ status: null, busy: null, output: '', failed: null })

function updateCard(agent: AgentId, update: (card: AgentCardState) => AgentCardState): void {
  useSetup.setState(({ agents }) => ({ agents: { ...agents, [agent]: update(agents[agent]) } }))
}

export const useSetup = create<SetupState>()((set, get) => ({
  firstRunDone: null,
  settingsOpen: false,
  agents: { claude: emptyCard(), codex: emptyCard(), antigravity: emptyCard() },

  load() {
    sendToHost({ type: 'load-setup' })
  },

  checkAll() {
    for (const agent of AGENT_IDS) get().run(agent, 'status')
  },

  run(agent, action) {
    if (get().agents[agent].busy && action !== 'status') return
    // Install and sign-in output streams in; a status check keeps the last output on show.
    updateCard(agent, (card) => ({ ...card, busy: action, failed: null, ...(action === 'status' ? {} : { output: '' }) }))
    sendToHost({ type: 'agent-setup', agent, action })
  },

  setBinary(agent, path) {
    updateCard(agent, (card) => ({ ...card, busy: 'status', failed: null }))
    sendToHost({ type: 'set-agent-binary', agent, path })
  },

  finishFirstRun() {
    // The Agent host answers with `setup-loaded` once it's saved.
    sendToHost({ type: 'finish-setup' })
  },

  openSettings() {
    set({ settingsOpen: true })
    get().checkAll()
  },

  closeSettings() {
    set({ settingsOpen: false })
  },
}))

onHostMessage((message) => {
  switch (message.type) {
    case 'setup-loaded':
      useSetup.setState({ firstRunDone: message.firstRunDone })
      if (!message.firstRunDone) useSetup.getState().checkAll()
      return
    case 'agent-setup-output':
      updateCard(message.agent, (card) => ({ ...card, output: card.output + message.text }))
      return
    case 'agent-setup-done':
      updateCard(message.agent, (card) => ({
        ...card,
        status: message.status,
        // A status check finishing doesn't end (or clear the result of) an install or sign-in still running.
        busy: card.busy === message.action ? null : card.busy,
        failed:
          card.busy && card.busy !== message.action
            ? card.failed
            : message.ok
              ? null
              : { action: message.action, error: message.error ?? 'It didn’t work.' },
      }))
      return
    case 'open-url':
      window.open(message.url)
      return
  }
})
