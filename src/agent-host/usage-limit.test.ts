import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../shared/agent'
import { usageReporter } from './usage-limit'

describe('usageReporter', () => {
  const HOUR = 3_600_000
  let events: AgentEvent[]
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 })
    events = []
  })
  afterEach(() => vi.useRealTimers())

  it('reports each change of level once, and nothing while the Agent stays ok', () => {
    const usage = usageReporter((event) => events.push(event))
    usage.report('ok', HOUR)
    usage.report('near', HOUR)
    usage.report('near', HOUR)
    usage.report('hit', HOUR)
    expect(events).toEqual([
      { type: 'usage-limit', level: 'near', resetsAt: HOUR },
      { type: 'usage-limit', level: 'hit', resetsAt: HOUR },
    ])
    usage.close()
  })

  it('goes back to ok on its own once the reset time passes', () => {
    const usage = usageReporter((event) => events.push(event))
    usage.report('hit', HOUR)
    vi.advanceTimersByTime(HOUR - 1)
    expect(events).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(events.at(-1)).toEqual({ type: 'usage-limit', level: 'ok' })
    usage.close()
  })

  it('waits out a reset weeks away (past the longest single timer)', () => {
    const usage = usageReporter((event) => events.push(event))
    usage.report('near', 30 * 24 * HOUR)
    vi.advanceTimersByTime(29 * 24 * HOUR)
    expect(events).toHaveLength(1)
    vi.advanceTimersByTime(24 * HOUR)
    expect(events.at(-1)).toEqual({ type: 'usage-limit', level: 'ok' })
    usage.close()
  })

  it('trusts a report whose reset time already passed, and stops waiting once closed', () => {
    vi.setSystemTime(2 * HOUR)
    const stale = usageReporter((event) => events.push(event))
    stale.report('near', HOUR)
    vi.advanceTimersByTime(HOUR)
    expect(events).toEqual([{ type: 'usage-limit', level: 'near', resetsAt: HOUR }])

    const closed = usageReporter((event) => events.push(event))
    closed.report('hit', 3 * HOUR)
    closed.close()
    vi.advanceTimersByTime(2 * HOUR)
    expect(events.at(-1)).toMatchObject({ level: 'hit' })
    stale.close()
  })
})
