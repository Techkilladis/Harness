import { describe, expect, it } from 'vitest'
import { getTrayStatus, showsInTray, sortTrayPanels, type TrayPanelLike } from './tray'

function panel(id: string, overrides: Partial<TrayPanelLike> = {}): TrayPanelLike {
  return { id, working: false, permissions: [], items: [], ...overrides }
}

describe('tray status and sorting', () => {
  it('derives live status in priority order', () => {
    expect(getTrayStatus(panel('idle'))).toBe('idle')
    expect(getTrayStatus(panel('user-only', { items: [{ kind: 'user' }] }))).toBe('idle')
    expect(getTrayStatus(panel('done', { items: [{ kind: 'assistant' }] }))).toBe('done')
    expect(getTrayStatus(panel('working', { working: true, items: [{ kind: 'assistant' }] }))).toBe('working')
    expect(
      getTrayStatus(panel('approval', { working: true, permissions: [{ requestId: 'r1' }] })),
    ).toBe('needs-approval')
  })

  it('sorts needs-approval cards first, then working, done, and idle, preserving relative order', () => {
    const ordered = sortTrayPanels([
      panel('idle-1'),
      panel('done-1', { items: [{ kind: 'assistant' }] }),
      panel('work-1', { working: true }),
      panel('approve-1', { permissions: [{ requestId: 'r1' }] }),
      panel('done-2', { items: [{ kind: 'tools' }] }),
      panel('approve-2', { working: true, permissions: [{ requestId: 'r2' }] }),
    ])
    expect(ordered.map((p) => p.id)).toEqual(['approve-1', 'approve-2', 'work-1', 'done-1', 'done-2', 'idle-1'])
  })
})

describe('showsInTray', () => {
  const panel = (usage: 'ok' | 'near' | 'hit', usageDismissed = false) => ({ usage: { level: usage }, usageDismissed })

  it('shows minimized panels', () => {
    expect(showsInTray(panel('ok'), true)).toBe(true)
    expect(showsInTray(panel('ok'), false)).toBe(false)
  })

  it('shows a docked panel while its Agent nears or hits its usage limit, until dismissed', () => {
    expect(showsInTray(panel('near'), false)).toBe(true)
    expect(showsInTray(panel('hit'), false)).toBe(true)
    expect(showsInTray(panel('hit', true), false)).toBe(false)
  })
})
