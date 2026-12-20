import { useState } from 'react'
import type { AgentId } from '../shared/agent'
import { AGENT_NAMES } from './agents'
import { AgentPanel } from './components/AgentPanel'
import { Stage } from './components/Stage'
import { useHarness } from './store'

export function App() {
  const project = useHarness((s) => s.project)
  const panels = useHarness((s) => s.panels)
  const closedSession = useHarness((s) => s.closedSession)
  const openProject = useHarness((s) => s.openProject)
  const reopenSession = useHarness((s) => s.reopenSession)
  const [agent, setAgent] = useState<AgentId>('claude')

  async function pickFolder() {
    const folder = await window.harness.pickProjectFolder()
    if (folder) openProject(folder, agent)
  }

  if (!project) {
    return (
      <main className="launch">
        <h1>Harness</h1>
        <p>Open a project folder to start working with an Agent.</p>
        <div className="tab-track" role="radiogroup" aria-label="Agent">
          {(Object.keys(AGENT_NAMES) as AgentId[]).map((id) => (
            <button
              key={id}
              className={`tab${agent === id ? ' active' : ''}`}
              role="radio"
              aria-checked={agent === id}
              onClick={() => setAgent(id)}
            >
              <span className={`agent-dot ${id}`} />
              {AGENT_NAMES[id]}
            </button>
          ))}
        </div>
        <button className="pill primary" onClick={pickFolder}>
          Open folder…
        </button>
      </main>
    )
  }

  return (
    <div className="workspace">
      <aside className="dock" aria-label="Dock">
        {panels.map((panel) => (
          <AgentPanel key={panel.id} panel={panel} />
        ))}
        {panels.length === 0 && closedSession && (
          <div className="empty-dock">
            <button className="pill primary" onClick={reopenSession}>
              Reopen session
            </button>
          </div>
        )}
      </aside>
      <Stage />
    </div>
  )
}
