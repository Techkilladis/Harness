import type { CSSProperties } from 'react'
import { getTrayStatus, sortTrayPanels, type TrayStatus } from '../../shared/tray'
import { AGENT_NAMES } from '../agents'
import type { PanelState } from '../chat'
import { useHarness } from '../store'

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
  const respondToPermission = useHarness((s) => s.respondToPermission)

  const visible = dock.hidden ? panels : panels.filter((p) => dock.minimizedPanelIds.includes(p.id))
  if (visible.length === 0) return null

  const sorted = sortTrayPanels(visible)
  const corner = dock.side

  function labelFor(panel: PanelState): string {
    const autoName = panel.sessionId ? sessions[panel.agent].find((s) => s.sessionId === panel.sessionId)?.name : undefined
    return (panel.sessionId && (sessionNames[panel.sessionId] ?? autoName)) || 'New session'
  }

  return (
    <div className={`tray tray-${corner}`} role="region" aria-label="Tray" data-count={sorted.length}>
      {sorted.map((panel, index) => {
        const status = getTrayStatus(panel)
        const request = panel.permissions[0]
        const name = labelFor(panel)
        return (
          <div
            key={panel.id}
            className={`tray-card ${status}`}
            role="group"
            aria-label={`${AGENT_NAMES[panel.agent]}: ${name}`}
            data-panel-id={panel.id}
            data-status={status}
            style={{ '--tray-index': index } as CSSProperties}
          >
            <button
              type="button"
              className="tray-card-body"
              aria-label={`Restore ${AGENT_NAMES[panel.agent]}: ${name}`}
              onClick={() => restorePanel(panel.id)}
            >
              <span className="tray-card-header">
                <span className={`agent-dot ${panel.agent}`} />
                <span className="tray-card-title">{name}</span>
                <span className="tray-card-status">{STATUS_LABELS[status]}</span>
              </span>
              {request && (
                <span className="tray-card-detail">
                  {request.subagentName && `${request.subagentName} · `}
                  {request.toolName}: {request.detail}
                </span>
              )}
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
          </div>
        )
      })}
    </div>
  )
}
