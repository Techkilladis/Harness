import type { AgentEvent, UsageLevel } from '../shared/agent'

/**
 * Turns a CLI's repeated usage reports into `usage-limit` events: one per change of level (or, while near or at
 * the limit, of reset time). An Agent starts out "ok", which isn't reported.
 */
export function usageReporter(push: (event: AgentEvent) => void): (level: UsageLevel, resetsAt?: number) => void {
  let last: { level: UsageLevel; resetsAt?: number } = { level: 'ok' }
  return (level, resetsAt) => {
    if (level === last.level && (level === 'ok' || resetsAt === last.resetsAt)) return
    last = { level, ...(resetsAt ? { resetsAt } : {}) }
    push({ type: 'usage-limit', ...last })
  }
}
