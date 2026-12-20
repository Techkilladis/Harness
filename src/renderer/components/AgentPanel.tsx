import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AGENT_NAMES } from '../agents'
import type { PanelState } from '../chat'
import { useHarness } from '../store'
import { DiffBlock } from './DiffBlock'
import { PermissionCard } from './PermissionCard'
import { ToolGroup } from './ToolGroup'

export function AgentPanel({ panel }: { panel: PanelState }) {
  const focusedPanelId = useHarness((s) => s.focusedPanelId)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions[panel.agent])
  const sessionsLoading = useHarness((s) => s.sessionsLoading)
  const sessionsError = useHarness((s) => s.sessionsError)
  const focusPanel = useHarness((s) => s.focusPanel)
  const sendPrompt = useHarness((s) => s.sendPrompt)
  const closePanel = useHarness((s) => s.closePanel)
  const newSession = useHarness((s) => s.newSession)
  const resumeSession = useHarness((s) => s.resumeSession)
  const listSessions = useHarness((s) => s.listSessions)
  const renameSession = useHarness((s) => s.renameSession)
  const respondToPermission = useHarness((s) => s.respondToPermission)
  const [draft, setDraft] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const messagesEnd = useRef<HTMLDivElement>(null)

  const focused = focusedPanelId === panel.id
  const currentAutoName = panel.sessionId ? sessions.find((s) => s.sessionId === panel.sessionId)?.name : undefined
  const headerTitle = (panel.sessionId && (sessionNames[panel.sessionId] ?? currentAutoName)) || 'New session'

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: 'end' })
  }, [panel.items, panel.permissions])

  function togglePicker() {
    const next = !pickerOpen
    setPickerOpen(next)
    setEditingId(null)
    if (next) listSessions(panel.agent)
  }

  function startRename(sessionId: string, currentName: string) {
    setEditingId(sessionId)
    setEditingName(currentName)
  }

  function commitRename(sessionId: string) {
    renameSession(sessionId, editingName)
    setEditingId(null)
  }

  function send() {
    const prompt = draft.trim()
    if (!prompt || panel.working) return
    sendPrompt(panel.id, prompt)
    setDraft('')
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <section
      className="agent-panel"
      aria-label={`${AGENT_NAMES[panel.agent]} Agent Panel`}
      data-focused={focused}
      onMouseDown={() => focusPanel(panel.id)}
    >
      <div className="tab-track" role="tablist">
        <span className="tab active" role="tab" aria-selected="true">
          <span className={`agent-dot ${panel.agent}`} />
          {AGENT_NAMES[panel.agent]}
        </span>
      </div>
      <header className="panel-header">
        <button
          className="ghost session-trigger"
          aria-haspopup="menu"
          aria-expanded={pickerOpen}
          onClick={togglePicker}
        >
          {headerTitle}
        </button>
        <button className="ghost" aria-label="Close panel" onClick={() => closePanel(panel.id)}>
          Close
        </button>
      </header>
      {pickerOpen && (
        <div className="session-picker" role="menu" aria-label="Sessions">
          <button
            className="session-new"
            role="menuitem"
            onClick={() => {
              newSession(panel.id)
              setPickerOpen(false)
            }}
          >
            New session
          </button>
          {sessionsLoading && <div className="session-status">Loading sessions…</div>}
          {sessionsError && <div className="session-status error">{sessionsError}</div>}
          {!sessionsLoading && !sessionsError && sessions.length === 0 && (
            <div className="session-status">No previous sessions in this folder.</div>
          )}
          <ul className="session-list">
            {sessions.map((session) => {
              const displayName = sessionNames[session.sessionId] ?? session.name
              const isEditing = editingId === session.sessionId
              return (
                <li key={session.sessionId} className="session-item">
                  {isEditing ? (
                    <form
                      className="session-rename-form"
                      onSubmit={(event) => {
                        event.preventDefault()
                        commitRename(session.sessionId)
                      }}
                    >
                      <input
                        aria-label="Session name"
                        value={editingName}
                        autoFocus
                        onChange={(event) => setEditingName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') setEditingId(null)
                        }}
                      />
                      <button type="submit" className="ghost">
                        Save
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        className={`session-row${panel.sessionId === session.sessionId ? ' current' : ''}`}
                        role="menuitem"
                        onClick={() => {
                          resumeSession(panel.id, session.sessionId)
                          setPickerOpen(false)
                        }}
                      >
                        <span className="session-name">{displayName}</span>
                      </button>
                      <button
                        className="ghost session-rename"
                        aria-label={`Rename ${displayName}`}
                        onClick={() => startRename(session.sessionId, displayName)}
                      >
                        Rename
                      </button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="messages" aria-live="polite">
        {panel.items.map((item) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={item.id} className="message user">
                  {item.text}
                </div>
              )
            case 'assistant':
              return (
                <div key={item.id} className="message assistant" data-streaming={item.streaming}>
                  <Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown>
                </div>
              )
            case 'tools':
              return <ToolGroup key={item.id} calls={item.calls} />
            case 'diff':
              return <DiffBlock key={item.id} files={item.files} />
            case 'error':
              return (
                <div key={item.id} className="message error" role="alert">
                  {item.text}
                </div>
              )
          }
        })}
        {panel.permissions.map((request) => (
          <PermissionCard
            key={request.requestId}
            agentName={AGENT_NAMES[panel.agent]}
            request={request}
            onAnswer={(decision) => respondToPermission(panel.id, request.requestId, decision)}
          />
        ))}
        {panel.working && panel.permissions.length === 0 && <div className="working">Working…</div>}
        <div ref={messagesEnd} />
      </div>

      <div className="composer">
        <textarea
          aria-label="Prompt"
          placeholder={`Ask ${AGENT_NAMES[panel.agent]}…`}
          value={draft}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className="pill primary send" onClick={send} disabled={!draft.trim() || panel.working}>
          Send
        </button>
      </div>
    </section>
  )
}
