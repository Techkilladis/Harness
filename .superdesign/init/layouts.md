# Layout
App renders the window: Dock beside Stage, with the Tray for minimized sessions.

## `src/renderer/App.tsx`

```tsx
import { useEffect, useState } from 'react'
import type { AgentId } from '../shared/agent'
import { AGENT_NAMES } from './agents'
import { AgentSettings, SetupScreen } from './components/AgentSetup'
import { Dock } from './components/Dock'
import { Stage } from './components/Stage'
import { ThemeToggle } from './components/ThemeToggle'
import { useSetup } from './setup'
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
  const firstRunDone = useSetup((s) => s.firstRunDone)
  const settingsOpen = useSetup((s) => s.settingsOpen)
  const openSettings = useSetup((s) => s.openSettings)

  // The restart card waits for Agents to finish and for Recordings still being packed (Stage reports the rest).
  const agentsBusy = useHarness(
    (s) =>
      s.panels.some((p) => p.working || p.permissions.length > 0) ||
      Object.values(s.attachedRecordings).some((packs) => packs?.some((pack) => pack.status === 'processing')),
  )
  useEffect(() => window.harness.update.setBusy('agents', agentsBusy), [agentsBusy])
  // Over the Stage, clear of the composer and Tray. A tracked Windows app covers the Stage, so then it sits over the Dock.
  const updateCorner = useHarness((s) => {
    const other = s.dock.side === 'left' ? 'right' : 'left'
    return s.project && s.windowsTarget && !s.dock.hidden ? s.dock.side : other
  })
  useEffect(() => window.harness.update.setCorner(updateCorner), [updateCorner])
  useEffect(() => useSetup.getState().load(), [])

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

  async function pickFolder() {
    const folder = await window.harness.pickProjectFolder()
    if (folder) openProject(folder, agent)
  }

  const settings = settingsOpen ? <AgentSettings /> : null

  if (!project && firstRunDone === null) return <main className="launch" aria-busy="true" />
  if (!project && !firstRunDone) {
    return <SetupScreen />
  }

  if (!project) {
    return (
      <main className="launch">
        {settings}
        <ThemeToggle className="icon-button launch-theme" />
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
        <button className="quiet" onClick={openSettings}>
          Settings → Agents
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
      {settings}
      {dock.side === 'left' && !dock.hidden && <Dock />}
      <Stage />
      {dock.side === 'right' && !dock.hidden && <Dock />}
    </div>
  )
}

```

## `src/renderer/components/Dock.tsx`

```tsx
import { ArrowLeftRight, PanelLeftClose, PanelRightClose, Plus, Settings } from 'lucide-react'
import { useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { AgentId } from '../../shared/agent'
import { AGENT_NAMES } from '../agents'
import type { PanelState } from '../chat'
import { useSetup } from '../setup'
import { useHarness } from '../store'
import { AgentPanel } from './AgentPanel'
import { ThemeToggle } from './ThemeToggle'

const AGENT_IDS: AgentId[] = ['claude', 'codex', 'antigravity']

export function Dock() {
  const dock = useHarness((s) => s.dock)
  const panels = useHarness((s) => s.panels)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions)
  const closedSession = useHarness((s) => s.closedSession)
  const addPanel = useHarness((s) => s.addPanel)
  const selectTab = useHarness((s) => s.selectTab)
  const movePanel = useHarness((s) => s.movePanel)
  const setDockWidth = useHarness((s) => s.setDockWidth)
  const toggleDockSide = useHarness((s) => s.toggleDockSide)
  const setDockHidden = useHarness((s) => s.setDockHidden)
  const openSettings = useSetup((s) => s.openSettings)
  const setSplitRatio = useHarness((s) => s.setSplitRatio)
  const reopenSession = useHarness((s) => s.reopenSession)

  const dockRef = useRef<HTMLElement>(null)
  const [draggingPanelId, setDraggingPanelId] = useState<string | null>(null)
  const [dropZone, setDropZone] = useState<{ areaId: string; zone: 'tabs' | 'bottom' } | null>(null)
  const [addMenuAreaId, setAddMenuAreaId] = useState<string | null>(null)

  const panelMap = new Map<string, PanelState>(panels.map((p) => [p.id, p]))

  function tabLabel(panel: PanelState): string {
    const autoName = panel.sessionId ? sessions[panel.agent].find((s) => s.sessionId === panel.sessionId)?.name : undefined
    return (panel.sessionId && (sessionNames[panel.sessionId] ?? autoName)) || 'New session'
  }

  function startResizeWidth(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const startX = event.clientX
    const startWidth = dock.width
    const direction = dock.side === 'left' ? 1 : -1

    const onMove = (move: PointerEvent) => {
      setDockWidth(startWidth + (move.clientX - startX) * direction)
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  function startResizeSplit(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    const container = dockRef.current
    if (!container) return
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    const rect = container.getBoundingClientRect()

    const onMove = (move: PointerEvent) => {
      if (rect.height <= 0) return
      setSplitRatio((move.clientY - rect.top) / rect.height)
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
    }
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  function onTabDragStart(event: DragEvent<HTMLButtonElement>, panelId: string) {
    setDraggingPanelId(panelId)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/harness-panel', panelId)
    // Pause native Stage WebContentsView so drops over the Stage hit HTML and snap back cleanly.
    void window.harness.stage.pause()
  }

  function onTabDragEnd() {
    setDraggingPanelId(null)
    setDropZone(null)
    window.harness.stage.resume()
  }

  function readDraggedPanelId(event: DragEvent): string | null {
    return draggingPanelId || event.dataTransfer.getData('text/harness-panel') || null
  }

  function onTabStripDrop(event: DragEvent<HTMLDivElement>, areaId: string) {
    event.preventDefault()
    const id = readDraggedPanelId(event)
    setDropZone(null)
    if (id) movePanel(id, areaId)
  }

  function onAreaBodyDragOver(event: DragEvent<HTMLDivElement>, areaId: string, areaPanelCount: number) {
    const id = readDraggedPanelId(event)
    if (!id) return
    const canStack = dock.areas.length < 2 && areaPanelCount > 1
    if (!canStack) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientY >= rect.top + rect.height / 2) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      if (dropZone?.areaId !== areaId || dropZone.zone !== 'bottom') {
        setDropZone({ areaId, zone: 'bottom' })
      }
    } else if (dropZone?.areaId === areaId && dropZone.zone === 'bottom') {
      setDropZone(null)
    }
  }

  function onAreaBodyDrop(event: DragEvent<HTMLDivElement>, areaId: string) {
    const id = readDraggedPanelId(event)
    if (!id || dropZone?.areaId !== areaId || dropZone.zone !== 'bottom') return
    event.preventDefault()
    setDropZone(null)
    movePanel(id, 'new-bottom')
  }

  const dockPanelCount = dock.areas.reduce((sum, area) => sum + area.panelIds.length, 0)
  if (dockPanelCount === 0) {
    return (
      <aside ref={dockRef} className={`dock dock-${dock.side}`} aria-label="Dock">
        <div className="empty-dock">
          {closedSession && (
            <button className="pill primary" onClick={reopenSession}>
              Reopen session
            </button>
          )}
          <div className="empty-dock-add">
            {AGENT_IDS.map((id) => (
              <button key={id} className="pill" onClick={() => addPanel(id)}>
                <span className={`agent-dot ${id}`} /> {AGENT_NAMES[id]}
              </button>
            ))}
          </div>
        </div>
        <div
          className={`dock-resize-handle ${dock.side}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Dock"
          onPointerDown={startResizeWidth}
        />
      </aside>
    )
  }

  return (
    <aside ref={dockRef} className={`dock dock-${dock.side}`} aria-label="Dock">
      <div className="dock-areas">
        {dock.areas.map((area, index) => {
          const areaPanels = area.panelIds.map((id) => panelMap.get(id)).filter((p): p is PanelState => Boolean(p))
          const activePanel = panelMap.get(area.activePanelId ?? '') ?? areaPanels[0]
          const isStacked = dock.areas.length === 2
          const flexStyle = isStacked ? { flexGrow: index === 0 ? dock.splitRatio : 1 - dock.splitRatio, flexBasis: 0 } : undefined
          const showBottomDrop = dropZone?.areaId === area.id && dropZone.zone === 'bottom'
          const showTabsDrop = dropZone?.areaId === area.id && dropZone.zone === 'tabs'

          return (
            <div key={area.id} className="dock-area-wrapper" style={flexStyle}>
              {index === 1 && (
                <div
                  className="dock-split-handle"
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize stacked area"
                  onPointerDown={startResizeSplit}
                />
              )}
              <div
                className={`dock-area${showBottomDrop ? ' drop-bottom' : ''}`}
                data-area-id={area.id}
                onDragOver={(e) => onAreaBodyDragOver(e, area.id, areaPanels.length)}
                onDrop={(e) => onAreaBodyDrop(e, area.id)}
              >
                <div
                  className={`dock-tabbar${showTabsDrop ? ' drop-tabs' : ''}`}
                  onDragOver={(e) => {
                    if (!readDraggedPanelId(e)) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    if (dropZone?.areaId !== area.id || dropZone.zone !== 'tabs') {
                      setDropZone({ areaId: area.id, zone: 'tabs' })
                    }
                  }}
                  onDragLeave={() => {
                    if (dropZone?.areaId === area.id && dropZone.zone === 'tabs') setDropZone(null)
                  }}
                  onDrop={(e) => onTabStripDrop(e, area.id)}
                >
                  <div className="tab-track" role="tablist" aria-label={`Agent tabs ${index + 1}`}>
                    {areaPanels.map((p) => {
                      const active = activePanel?.id === p.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-label={`${AGENT_NAMES[p.agent]}: ${tabLabel(p)}`}
                          draggable
                          className={`tab dock-tab${active ? ' active' : ''}`}
                          onClick={() => selectTab(area.id, p.id)}
                          onDragStart={(e) => onTabDragStart(e, p.id)}
                          onDragEnd={onTabDragEnd}
                        >
                          <span className={`agent-dot ${p.agent}`} />
                          <span className="dock-tab-label">{tabLabel(p)}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="dock-actions">
                    <div className="dock-add-anchor">
                      <button
                        type="button"
                        className="icon-button dock-action-button"
                        aria-label="New Agent Panel"
                        aria-haspopup="menu"
                        aria-expanded={addMenuAreaId === area.id}
                        title="New Agent Panel"
                        onClick={() => setAddMenuAreaId((current) => (current === area.id ? null : area.id))}
                      >
                        <Plus aria-hidden="true" />
                      </button>
                      {addMenuAreaId === area.id && (
                        <div className="menu menu-right dock-add-menu" role="menu" aria-label="Choose Agent">
                          {AGENT_IDS.map((agentId) => (
                            <button
                              key={agentId}
                              type="button"
                              role="menuitem"
                              className="menu-item dock-add-item"
                              onClick={() => {
                                addPanel(agentId, area.id)
                                setAddMenuAreaId(null)
                              }}
                            >
                              <span className={`agent-dot ${agentId}`} />
                              {AGENT_NAMES[agentId]}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    {index === 0 && (
                      <>
                        <ThemeToggle className="icon-button dock-action-button" />
                        <button
                          type="button"
                          className="icon-button dock-action-button"
                          aria-label="Settings"
                          title="Settings → Agents"
                          onClick={openSettings}
                        >
                          <Settings aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-button dock-action-button"
                          aria-label={dock.side === 'left' ? 'Move Dock to right' : 'Move Dock to left'}
                          title={dock.side === 'left' ? 'Move Dock to right' : 'Move Dock to left'}
                          onClick={toggleDockSide}
                        >
                          <ArrowLeftRight aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="icon-button dock-action-button"
                          aria-label="Hide Dock"
                          title="Hide Dock (Ctrl+B)"
                          onClick={() => setDockHidden(true)}
                        >
                          {dock.side === 'left' ? <PanelLeftClose aria-hidden="true" /> : <PanelRightClose aria-hidden="true" />}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {activePanel && <AgentPanel key={activePanel.id} panel={activePanel} />}
                {showBottomDrop && <div className="dock-drop-hint">Drop to stack below</div>}
              </div>
            </div>
          )
        })}
      </div>
      <div
        className={`dock-resize-handle ${dock.side}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize Dock"
        onPointerDown={startResizeWidth}
      />
    </aside>
  )
}

```

## `src/renderer/components/Tray.tsx`

```tsx
import { Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { usageNotice } from '../../shared/edge-signals'
import { getTrayStatus, showsInTray, sortTrayPanels, type TrayStatus } from '../../shared/tray'
import { AGENT_NAMES, formatResetTime } from '../agents'
import { overlapSummary, panelLabel, useHarness } from '../store'

const STATUS_LABELS: Record<TrayStatus, string> = {
  'needs-approval': 'Needs approval',
  working: 'Working…',
  done: 'Done',
  idle: 'Idle',
}

// shortcut: rendered in the main DOM rather than a separate transparent WebContentsView, so a loaded Stage WebContentsView paints over it until promoted to its own view.
export function Tray() {
  const dock = useHarness((s) => s.dock)
  const panels = useHarness((s) => s.panels)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions)
  const restorePanel = useHarness((s) => s.restorePanel)
  const focusPanel = useHarness((s) => s.focusPanel)
  const respondToPermission = useHarness((s) => s.respondToPermission)
  const dismissUsage = useHarness((s) => s.dismissUsage)
  const annotations = useHarness((s) => s.annotations)
  const attachedRecordings = useHarness((s) => s.attachedRecordings)
  const windowsTarget = useHarness((s) => s.windowsTarget)
  const project = useHarness((s) => s.project)
  const labels = { project, panels, sessionNames, sessions }

  // A docked panel shows here only for its usage limit; the Dock hidden puts every panel here.
  const visible = panels.filter((p) => showsInTray(p, dock.hidden || dock.minimizedPanelIds.includes(p.id)))
  if (visible.length === 0) return null

  const sorted = sortTrayPanels(visible)
  const corner = dock.side

  return (
    <div
      className={`tray tray-${corner}`}
      role="region"
      aria-label="Tray"
      data-count={sorted.length}
      {...(windowsTarget ? { 'data-windows-stage': 'true' } : {})}
    >
      {sorted.map((panel, index) => {
        const status = getTrayStatus(panel)
        const request = panel.permissions[0]
        const name = panelLabel(labels, panel)
        const minimized = dock.minimizedPanelIds.includes(panel.id)
        const { level, resetsAt } = panel.usage
        const usageText = level !== 'ok' && !panel.usageDismissed ? usageNotice(AGENT_NAMES[panel.agent], level, resetsAt, formatResetTime) : null
        const overlap = overlapSummary(labels, panel.id)
        const waitingAnnotations = annotations.filter((a) => a.panelId === panel.id && a.status !== 'sent').length
        const waitingRecordings = attachedRecordings[panel.id]?.length ?? 0
        return (
          <div
            key={panel.id}
            className={`tray-card ${status}`}
            role="group"
            aria-label={`${AGENT_NAMES[panel.agent]}: ${name}`}
            data-panel-id={panel.id}
            data-status={status}
            {...(usageText ? { 'data-usage': level } : {})}
            style={{ '--tray-index': index } as CSSProperties}
          >
            <button
              type="button"
              className="tray-card-body"
              aria-label={`${minimized || dock.hidden ? 'Restore' : 'Show'} ${AGENT_NAMES[panel.agent]}: ${name}`}
              onClick={() => (minimized || dock.hidden ? restorePanel(panel.id) : focusPanel(panel.id))}
            >
              <span className="tray-card-header">
                <span className={`agent-dot ${panel.agent}`} />
                <span className="tray-card-title">
                  {AGENT_NAMES[panel.agent]} <span className="tray-card-session">· {name}</span>
                </span>
                {overlap && (
                  <span className="panel-badge overlap" title={overlap}>
                    Overlap
                  </span>
                )}
                {waitingAnnotations > 0 && (
                  <span
                    className="panel-badge tray-card-annotations"
                    title={`${waitingAnnotations} waiting annotation${waitingAnnotations === 1 ? '' : 's'}`}
                  >
                    {waitingAnnotations} {waitingAnnotations === 1 ? 'annotation' : 'annotations'}
                  </span>
                )}
                {waitingRecordings > 0 && (
                  <span
                    className="panel-badge tray-card-recordings"
                    title={`${waitingRecordings} waiting recording${waitingRecordings === 1 ? '' : 's'}`}
                  >
                    {waitingRecordings} {waitingRecordings === 1 ? 'recording' : 'recordings'}
                  </span>
                )}
                <span className={`tray-card-status${status === 'working' ? ' shimmer' : ''}`}>
                  {status === 'done' && <Check aria-hidden="true" />}
                  {STATUS_LABELS[status]}
                </span>
              </span>
              {request && (
                <span className="tray-card-detail">
                  {request.subagentName && `${request.subagentName} · `}
                  {request.toolName}: {request.detail}
                </span>
              )}
              {usageText && <span className="tray-card-usage">{usageText}</span>}
            </button>
            {request && (
              <div className="tray-card-actions">
                <button
                  type="button"
                  className="pill approve"
                  onClick={() => respondToPermission(panel.id, request.requestId, 'approve')}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="pill deny"
                  onClick={() => respondToPermission(panel.id, request.requestId, 'deny')}
                >
                  Deny
                </button>
              </div>
            )}
            {usageText && !request && (
              <div className="tray-card-actions">
                <button type="button" className="pill" onClick={() => dismissUsage(panel.id)}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

```
