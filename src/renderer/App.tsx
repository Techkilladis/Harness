import { AgentPanel } from './components/AgentPanel'
import { Stage } from './components/Stage'
import { useHarness } from './store'

export function App() {
  const project = useHarness((s) => s.project)
  const panels = useHarness((s) => s.panels)
  const openProject = useHarness((s) => s.openProject)

  async function pickFolder() {
    const folder = await window.harness.pickProjectFolder()
    if (folder) openProject(folder)
  }

  if (!project) {
    return (
      <main className="launch">
        <h1>Harness</h1>
        <p>Open a project folder to start working with an Agent.</p>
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
      </aside>
      <Stage />
    </div>
  )
}
