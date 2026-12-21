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
