import { useEffect, useState } from 'react'
import type { AgentId } from '../shared/agent'
import { AGENT_NAMES } from './agents'
import { Dock } from './components/Dock'
import { Stage } from './components/Stage'
import { useHarness } from './store'

function folderName(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || folder
}

export function App() {
  const project = useHarness((s) => s.project)
  const recentProjects = useHarness((s) => s.recentProjects)
  const dock = useHarness((s) => s.dock)
  const loadRecentProjects = useHarness((s) => s.loadRecentProjects)
  const openProject = useHarness((s) => s.openProject)
  const toggleDockHidden = useHarness((s) => s.toggleDockHidden)
  const [agent, setAgent] = useState<AgentId>('claude')
  const [updateVersion, setUpdateVersion] = useState<string | null>(null)

  useEffect(() => window.harness.update.onReady(setUpdateVersion), [])

  useEffect(() => {
    if (!project) void loadRecentProjects()
  }, [project, loadRecentProjects])

  useEffect(() => {
    if (!project) return
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        toggleDockHidden()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [project, toggleDockHidden])

  const updateBanner = updateVersion ? (
    <div className="update-banner" role="status">
      <span>Update {updateVersion} ready</span>
      <button className="pill primary" onClick={() => window.harness.update.restart()}>
        Restart to update
      </button>
    </div>
  ) : null

  async function pickFolder() {
    const folder = await window.harness.pickProjectFolder()
    if (folder) openProject(folder, agent)
  }

  if (!project) {
    return (
      <main className="launch">
        {updateBanner}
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
        {recentProjects.length > 0 && (
          <section className="recent-projects" aria-label="Recent projects">
            <h2>Recent projects</h2>
            <ul>
              {recentProjects.map((folder) => (
                <li key={folder}>
                  <button className="recent-project" onClick={() => openProject(folder, agent)}>
                    <span className="recent-name">{folderName(folder)}</span>
                    <span className="recent-path">{folder}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    )
  }

  const gridTemplateColumns = dock.hidden
    ? '1fr'
    : dock.side === 'left'
      ? `${dock.width}px 1fr`
      : `1fr ${dock.width}px`

  return (
    <div className="workspace" data-dock-side={dock.side} data-dock-hidden={dock.hidden} style={{ gridTemplateColumns }}>
      {updateBanner}
      {dock.side === 'left' && !dock.hidden && <Dock />}
      <Stage />
      {dock.side === 'right' && !dock.hidden && <Dock />}
    </div>
  )
}
