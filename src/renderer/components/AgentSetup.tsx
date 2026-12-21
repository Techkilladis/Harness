import { useEffect, useState } from 'react'
import type { AgentId } from '../../shared/agent'
import { AGENT_NAMES } from '../agents'
import { AGENT_IDS, useSetup } from '../setup'
import { AgentCard } from './AgentCard'

/** First run: one card per Agent; any of them can be skipped. */
export function SetupScreen() {
  const finishFirstRun = useSetup((s) => s.finishFirstRun)
  const [skipped, setSkipped] = useState<AgentId[]>([])
  return (
    <main className="setup-screen">
      <h1>Set up your Agents</h1>
      <p>Harness drives the Agent CLIs you already use. Install and sign in to the ones you want; skip the rest.</p>
      <div className="agent-cards">
        {AGENT_IDS.map((agent) =>
          skipped.includes(agent) ? (
            <section key={agent} className="agent-card skipped" aria-label={`${AGENT_NAMES[agent]} setup`}>
              <header className="agent-card-header">
                <span className={`agent-dot ${agent}`} />
                <h3>{AGENT_NAMES[agent]}</h3>
                <span className="agent-card-status" role="status">
                  Skipped
                </span>
                <button type="button" className="quiet" onClick={() => setSkipped((s) => s.filter((a) => a !== agent))}>
                  Undo
                </button>
              </header>
            </section>
          ) : (
            <AgentCard key={agent} agent={agent} variant="first-run" onSkip={() => setSkipped((s) => [...s, agent])} />
          ),
        )}
      </div>
      <button type="button" className="pill primary" onClick={finishFirstRun}>
        Continue
      </button>
      <p className="setup-note">You can change these later in Settings → Agents.</p>
    </main>
  )
}

/** Settings → Agents: the same cards, with the binary, Reconnect, Switch account and Log out. */
export function AgentSettings() {
  const closeSettings = useSetup((s) => s.closeSettings)
  useEffect(() => {
    // The Stage's native view paints above the page; hide it while the dialog is open.
    void window.harness.stage.pause()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSettings()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.harness.stage.resume()
    }
  }, [closeSettings])
  return (
    <div className="settings-backdrop">
      <div className="settings-dialog" role="dialog" aria-modal="true" aria-label="Settings">
        <header className="settings-header">
          <h2>Agents</h2>
          <button type="button" className="quiet" aria-label="Close settings" onClick={closeSettings}>
            ✕
          </button>
        </header>
        <div className="agent-cards">
          {AGENT_IDS.map((agent) => (
            <AgentCard key={agent} agent={agent} variant="settings" />
          ))}
        </div>
      </div>
    </div>
  )
}
