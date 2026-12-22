import { useEffect, useState } from 'react'
import type { AgentId } from '../../shared/agent'
import type { StorageStats } from '../../shared/protocol'
import { AGENT_NAMES } from '../agents'
import { AGENT_IDS, useSetup } from '../setup'
import { AgentCard } from './AgentCard'

function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
  if (safe < 1024) return `${Math.round(safe)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = safe / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  return `${value.toFixed(1)} ${units[idx]}`
}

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

/** Settings dialog with Agents (default) and Storage tabs. */
export function AgentSettings() {
  const closeSettings = useSetup((s) => s.closeSettings)
  const [tab, setTab] = useState<'agents' | 'storage'>('agents')
  const [stats, setStats] = useState<StorageStats | null>(null)
  const [clearing, setClearing] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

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

  useEffect(() => {
    if (tab !== 'storage') return
    let cancelled = false
    void window.harness.storage.getStats().then((next) => {
      if (!cancelled) setStats(next)
    })
    return () => {
      cancelled = true
    }
  }, [tab])

  async function handleClearRawVideo() {
    setClearing(true)
    setStatusMessage(null)
    try {
      const result = await window.harness.storage.clearRawVideo()
      const next = await window.harness.storage.getStats()
      setStats(next)
      setStatusMessage(
        result.deletedRawFiles > 0
          ? `Cleared ${formatBytes(result.deletedRawBytes)} across ${result.deletedRawFiles} file${result.deletedRawFiles === 1 ? '' : 's'}.`
          : 'No unkept raw video or audio to clear.',
      )
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="settings-backdrop">
      <div className="settings-dialog" role="dialog" aria-modal="true" aria-label="Settings">
        <header className="settings-header">
          <div className="settings-tabs" role="tablist" aria-label="Settings sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'agents'}
              className={`settings-tab${tab === 'agents' ? ' active' : ''}`}
              onClick={() => setTab('agents')}
            >
              Agents
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'storage'}
              className={`settings-tab${tab === 'storage' ? ' active' : ''}`}
              onClick={() => setTab('storage')}
            >
              Storage
            </button>
          </div>
          <button type="button" className="quiet" aria-label="Close settings" onClick={closeSettings}>
            ✕
          </button>
        </header>
        {tab === 'agents' ? (
          <>
            <h2 className="settings-section-title">Agents</h2>
            <div className="agent-cards">
              {AGENT_IDS.map((agent) => (
                <AgentCard key={agent} agent={agent} variant="settings" />
              ))}
            </div>
          </>
        ) : (
          <section className="settings-storage" aria-label="Storage settings">
            <h2 className="settings-section-title">Storage</h2>
            <p className="settings-storage-desc">
              Context Packs are kept while referenced in an Event Log. Raw video and audio are deleted after 14 days
              unless marked <strong>Keep</strong>.
            </p>
            <dl className="storage-stats">
              <div className="storage-stat">
                <dt>Total size</dt>
                <dd data-testid="storage-total-size">{stats ? formatBytes(stats.totalBytes) : '…'}</dd>
              </div>
              <div className="storage-stat">
                <dt>Raw video &amp; audio</dt>
                <dd data-testid="storage-raw-size">{stats ? formatBytes(stats.rawMediaBytes) : '…'}</dd>
              </div>
              <div className="storage-stat">
                <dt>Recordings</dt>
                <dd data-testid="storage-pack-count">{stats ? stats.packCount : '…'}</dd>
              </div>
              <div className="storage-stat">
                <dt>Kept</dt>
                <dd data-testid="storage-kept-count">{stats ? stats.keptCount : '…'}</dd>
              </div>
            </dl>
            <div className="storage-actions">
              <button type="button" className="pill" disabled={clearing} onClick={() => void handleClearRawVideo()}>
                {clearing ? 'Clearing…' : 'Clear raw video now'}
              </button>
              {statusMessage && (
                <span className="storage-status" role="status">
                  {statusMessage}
                </span>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
