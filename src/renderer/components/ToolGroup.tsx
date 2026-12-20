import type { ToolCall } from '../chat'
import { toolGroupSummary } from '../tool-labels'

/** Consecutive tool calls, collapsed to one line; each call expands to its output. */
export function ToolGroup({ calls }: { calls: ToolCall[] }) {
  const running = calls.some((call) => call.status === 'running')
  return (
    <details className="tool-group">
      <summary>
        {toolGroupSummary(calls)}
        {running && <span className="tool-running"> …</span>}
      </summary>
      <div className="tool-rail">
        {calls.map((call) => (
          <details key={call.id} className="tool-call" data-status={call.status}>
            <summary>
              <span className="tool-name">{call.toolName}</span> <code>{call.detail}</code>
              {call.status === 'failed' && <span className="tool-failed"> failed</span>}
            </summary>
            <pre className="tool-output">{call.output ?? 'Running…'}</pre>
          </details>
        ))}
      </div>
    </details>
  )
}
