import { Bot, ChevronDown, FileText, Pencil, Search, Terminal, Wrench, type LucideIcon } from 'lucide-react'
import { Fragment } from 'react'
import { subagentStatusLine, type PanelState, type Subagent, type SubagentItem, type ToolCall } from '../chat'
import { toolGroupSummary } from '../tool-labels'

/** The rail icon for a call: what kind of work it did. */
function toolIcon(call: ToolCall): LucideIcon {
  if (call.kind === 'read') return /grep|glob|search|find|list/i.test(call.toolName) ? Search : FileText
  if (call.kind === 'edit') return Pencil
  if (call.kind === 'run') return Terminal
  return Wrench
}

/** What a Subagent's status line reads against: whether the turn runs, and who waits for an answer. */
type Live = Pick<PanelState, 'working' | 'permissions'>

/**
 * Consecutive tool calls, collapsed to one line; each call expands to its output. A call that spawned a
 * Subagent shows as its own block, so the Subagent's status line stays in view while the rest are collapsed.
 */
export function ToolGroup({ calls, live }: { calls: ToolCall[]; live: Live }) {
  const runs: ToolCall[][] = []
  for (const call of calls) {
    const last = runs.at(-1)
    if (call.subagent || !last || last[0]!.subagent) runs.push([call])
    else last.push(call)
  }
  return (
    <>
      {runs.map((run) => {
        const subagent = run[0]!.subagent
        if (subagent) return <SubagentBlock key={run[0]!.id} subagent={subagent} live={live} />
        const running = run.some((call) => call.status === 'running')
        return (
          <details key={run[0]!.id} className="tool-group">
            <summary>
              <span className={running ? 'shimmer' : undefined}>{toolGroupSummary(run)}</span>
              <ChevronDown className="disclosure" aria-hidden="true" />
            </summary>
            <div className="tool-rail">
              {run.map((call) => {
                const Icon = toolIcon(call)
                return (
                  <details key={call.id} className="tool-call" data-status={call.status}>
                    <summary>
                      <Icon aria-hidden="true" />
                      <span className="tool-name">{call.toolName}</span>
                      <code>{call.detail}</code>
                      {call.status === 'failed' && <span className="tool-failed">failed</span>}
                      {call.status === 'running' && <span className="tool-running">running</span>}
                    </summary>
                    <pre className="tool-output">{call.output ?? 'Running…'}</pre>
                  </details>
                )
              })}
            </div>
          </details>
        )
      })}
    </>
  )
}

/** A Subagent nested in the tool call that spawned it: collapsed to its name and live status line. */
function SubagentBlock({ subagent, live }: { subagent: Subagent; live: Live }) {
  return (
    <details className="subagent" aria-label={`Subagent ${subagent.name}`} data-status={subagent.status}>
      <summary>
        <Bot aria-hidden="true" />
        <span className="subagent-tag">Subagent</span>
        <span className="subagent-name">{subagent.name}</span>
        <span className="subagent-status" aria-live="polite">
          {subagentStatusLine(subagent, live)}
        </span>
        <ChevronDown className="disclosure" aria-hidden="true" />
      </summary>
      <div className="tool-rail">
        {subagent.items.length === 0 && <p className="subagent-empty">Nothing yet.</p>}
        {subagent.items.map((item: SubagentItem) => (
          <Fragment key={item.id}>
            {item.kind === 'tools' ? <ToolGroup calls={item.calls} live={live} /> : <p className="subagent-message">{item.text}</p>}
          </Fragment>
        ))}
      </div>
    </details>
  )
}
