import type { PermissionDecision } from '../../shared/agent'
import type { PermissionRequest } from '../chat'

interface Props {
  agentName: string
  request: PermissionRequest
  onAnswer: (decision: PermissionDecision) => void
}

/** Asks the user whether the Agent may run one tool call. */
export function PermissionCard({ agentName, request, onAnswer }: Props) {
  return (
    <section className="permission-card" aria-label="Permission request">
      <p className="permission-label">{request.subagentName ? `Needs approval · Subagent ${request.subagentName}` : 'Needs approval'}</p>
      <p className="permission-question">{request.title ?? `${request.subagentName ?? agentName} wants to use ${request.toolName}`}</p>
      {request.detail && <pre className="permission-argument">{request.detail}</pre>}
      <div className="permission-actions">
        <button className="pill approve" onClick={() => onAnswer('approve')}>
          Approve
        </button>
        <button className="pill deny" onClick={() => onAnswer('deny')}>
          Deny
        </button>
        <button className="quiet" onClick={() => onAnswer('approve-session')}>
          Approve for this session
        </button>
      </div>
    </section>
  )
}
