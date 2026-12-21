import type { AgentEvent, UsageLevel } from '../shared/agent'

export interface UsageReporter {
  /** A CLI's latest usage report; `resetsAt` (ms since epoch) is when the limiting window resets. */
  report(level: UsageLevel, resetsAt?: number): void
  /** Stops waiting for a reset. */
  close(): void
}

/** setTimeout can't wait longer than this; a later reset is waited out in steps. */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * Turns a CLI's repeated usage reports into `usage-limit` events: one per change of level (or, while near or at
 * the limit, of reset time). An Agent starts out "ok", which isn't reported. Once a known reset time passes it
 * reports "ok" itself, since the CLI says nothing more until its next turn.
 */
export function usageReporter(push: (event: AgentEvent) => void): UsageReporter {
  let last: { level: UsageLevel; resetsAt?: number } = { level: 'ok' }
  let timer: ReturnType<typeof setTimeout> | undefined

  function waitForReset(resetsAt: number): void {
    const wait = resetsAt - Date.now()
    if (wait <= 0) return report('ok')
    timer = setTimeout(() => waitForReset(resetsAt), Math.min(wait, MAX_TIMER_MS))
    timer.unref?.()
  }

  function report(level: UsageLevel, resetsAt?: number): void {
    if (level === last.level && (level === 'ok' || resetsAt === last.resetsAt)) return
    clearTimeout(timer)
    last = { level, ...(resetsAt ? { resetsAt } : {}) }
    push({ type: 'usage-limit', ...last })
    // A report whose reset time already passed is the CLI's word, so it stands until the next one.
    if (level !== 'ok' && resetsAt && resetsAt > Date.now()) waitForReset(resetsAt)
  }

  return { report, close: () => clearTimeout(timer) }
}
