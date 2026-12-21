import type { AgentId } from '../shared/agent'

export const AGENT_NAMES: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

/** A usage limit's reset time: "3:40 PM" today, else "Tue, Dec 22, 3:40 PM". */
export function formatResetTime(ms: number): string {
  const time = new Date(ms)
  const today = time.toDateString() === new Date().toDateString()
  return time.toLocaleString(undefined, today ? { timeStyle: 'short' } : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
