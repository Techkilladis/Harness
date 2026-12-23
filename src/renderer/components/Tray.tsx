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
