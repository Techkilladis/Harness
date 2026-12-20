import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AGENT_NAMES } from '../agents'
import type { PanelState } from '../chat'
import { useHarness } from '../store'
import { PermissionCard } from './PermissionCard'
import { ToolGroup } from './ToolGroup'

export function AgentPanel({ panel }: { panel: PanelState }) {
  const sendPrompt = useHarness((s) => s.sendPrompt)
  const closePanel = useHarness((s) => s.closePanel)
  const respondToPermission = useHarness((s) => s.respondToPermission)
  const [draft, setDraft] = useState('')
  const messagesEnd = useRef<HTMLDivElement>(null)

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: 'end' })
  }, [panel.items, panel.permissions])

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
    <section className="agent-panel" aria-label={`${AGENT_NAMES[panel.agent]} Agent Panel`}>
      <div className="tab-track" role="tablist">
        <span className="tab active" role="tab" aria-selected="true">
          <span className={`agent-dot ${panel.agent}`} />
          {AGENT_NAMES[panel.agent]}
        </span>
      </div>
      <header className="panel-header">
        <span>New session</span>
        <button className="ghost" aria-label="Close panel" onClick={() => closePanel(panel.id)}>
          Close
        </button>
      </header>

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
