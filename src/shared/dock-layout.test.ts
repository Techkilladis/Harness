import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DOCK_WIDTH,
  MAX_DOCK_WIDTH,
  MAX_SPLIT_RATIO,
  MIN_DOCK_WIDTH,
  MIN_SPLIT_RATIO,
  addPanelToLayout,
  clampDockWidth,
  clampSplitRatio,
  createDefaultDockLayout,
  minimizePanel,
  movePanelToArea,
  normalizeDockLayout,
  replacePanelInLayout,
  removePanelFromLayout,
  restorePanel,
  setActivePanel,
  updatePanelSession,
} from './dock-layout'

describe('dock layout', () => {
  it('creates a default left dock with one area and one panel', () => {
    const layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    expect(layout.side).toBe('left')
    expect(layout.width).toBe(DEFAULT_DOCK_WIDTH)
    expect(layout.hidden).toBe(false)
    expect(layout.areas).toEqual([{ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' }])
    expect(layout.panels).toEqual([{ id: 'p1', agent: 'claude', sessionId: null }])
  })

  it('clamps dock width and split ratio', () => {
    expect(clampDockWidth(100)).toBe(MIN_DOCK_WIDTH)
    expect(clampDockWidth(500)).toBe(500)
    expect(clampDockWidth(2000)).toBe(MAX_DOCK_WIDTH)
    expect(clampSplitRatio(0.05)).toBe(MIN_SPLIT_RATIO)
    expect(clampSplitRatio(0.6)).toBe(0.6)
    expect(clampSplitRatio(0.95)).toBe(MAX_SPLIT_RATIO)
  })

  it('adds panels as tabs and activates the new tab in the target area', () => {
    let layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p2', agent: 'codex', sessionId: null })
    expect(layout.areas).toHaveLength(1)
    expect(layout.areas[0]).toEqual({ id: 'area-1', panelIds: ['p1', 'p2'], activePanelId: 'p2' })
    expect(layout.panels.map((p) => p.id)).toEqual(['p1', 'p2'])
  })

  it('stacks a tab into a second area and caps at two stacked areas', () => {
    let layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p2', agent: 'codex', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p3', agent: 'antigravity', sessionId: null })

    layout = movePanelToArea(layout, 'p2', 'new-bottom')
    expect(layout.areas).toHaveLength(2)
    expect(layout.areas[0]).toEqual({ id: 'area-1', panelIds: ['p1', 'p3'], activePanelId: 'p3' })
    expect(layout.areas[1]).toEqual({ id: 'area-2', panelIds: ['p2'], activePanelId: 'p2' })

    // Stacking again never creates a third area; it moves into the second area.
    layout = movePanelToArea(layout, 'p3', 'new-bottom')
    expect(layout.areas).toHaveLength(2)
    expect(layout.areas[0]).toEqual({ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' })
    expect(layout.areas[1]).toEqual({ id: 'area-2', panelIds: ['p2', 'p3'], activePanelId: 'p3' })
  })

  it('collapses the empty area when removing or moving its last panel', () => {
    let layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p2', agent: 'codex', sessionId: null })
    layout = movePanelToArea(layout, 'p2', 'new-bottom')
    expect(layout.areas).toHaveLength(2)

    layout = removePanelFromLayout(layout, 'p2')
    expect(layout.areas).toHaveLength(1)
    expect(layout.areas[0]).toEqual({ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' })
  })

  it('updates active tab, replaces a panel in place, and syncs sessionId', () => {
    let layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p2', agent: 'codex', sessionId: null })
    layout = setActivePanel(layout, 'area-1', 'p1')
    expect(layout.areas[0]?.activePanelId).toBe('p1')

    layout = updatePanelSession(layout, 'p1', 'sess-1')
    expect(layout.panels.find((p) => p.id === 'p1')?.sessionId).toBe('sess-1')

    layout = replacePanelInLayout(layout, 'p1', { id: 'p3', agent: 'claude', sessionId: 'sess-2' })
    expect(layout.areas[0]).toEqual({ id: 'area-1', panelIds: ['p3', 'p2'], activePanelId: 'p3' })
    expect(layout.panels.find((p) => p.id === 'p3')?.sessionId).toBe('sess-2')
    expect(layout.panels.find((p) => p.id === 'p1')).toBeUndefined()
  })

  it('normalizes malformed or empty saved layouts safely', () => {
    expect(normalizeDockLayout(null)).toBeNull()
    const normalized = normalizeDockLayout({
      side: 'right',
      width: 9999,
      hidden: true,
      splitRatio: 0.01,
      panels: [
        { id: 'p1', agent: 'claude', sessionId: 's1' },
        { id: 'p2', agent: 'codex', sessionId: null },
        { id: 'p3', agent: 'antigravity', sessionId: null },
      ],
      areas: [
        { id: 'a1', panelIds: ['p1', 'missing'], activePanelId: 'missing' },
        { id: 'a2', panelIds: ['p2'], activePanelId: 'p2' },
        { id: 'a3', panelIds: ['p3'], activePanelId: 'p3' },
      ],
    })
    expect(normalized).not.toBeNull()
    expect(normalized!.side).toBe('right')
    expect(normalized!.width).toBe(MAX_DOCK_WIDTH)
    expect(normalized!.hidden).toBe(true)
    expect(normalized!.splitRatio).toBe(MIN_SPLIT_RATIO)
    expect(normalized!.areas).toHaveLength(2)
    expect(normalized!.areas[0]).toEqual({ id: 'a1', panelIds: ['p1'], activePanelId: 'p1' })
    expect(normalized!.areas[1]).toEqual({ id: 'a2', panelIds: ['p2', 'p3'], activePanelId: 'p2' })
    expect(normalized!.minimizedPanelIds).toEqual([])
  })

  it('minimizes and restores a panel without losing it from panels', () => {
    let layout = createDefaultDockLayout({ id: 'p1', agent: 'claude', sessionId: null })
    layout = addPanelToLayout(layout, { id: 'p2', agent: 'codex', sessionId: null })
    layout = movePanelToArea(layout, 'p2', 'new-bottom')

    layout = minimizePanel(layout, 'p2')
    expect(layout.minimizedPanelIds).toEqual(['p2'])
    expect(layout.panels.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(layout.areas).toEqual([{ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' }])

    // Minimizing the same panel again is a no-op.
    expect(minimizePanel(layout, 'p2')).toBe(layout)

    // Removing a minimized panel cleans up minimizedPanelIds too.
    expect(removePanelFromLayout(layout, 'p2').minimizedPanelIds).toEqual([])

    // Replacing a minimized panel keeps it minimized under the new id.
    const replaced = replacePanelInLayout(layout, 'p2', { id: 'p3', agent: 'codex', sessionId: 's3' })
    expect(replaced.minimizedPanelIds).toEqual(['p3'])

    // Restoring puts the panel back into the first area as active and shows the Dock.
    const restored = restorePanel({ ...layout, hidden: true }, 'p2')
    expect(restored.hidden).toBe(false)
    expect(restored.minimizedPanelIds).toEqual([])
    expect(restored.areas[0]).toEqual({ id: 'area-1', panelIds: ['p1', 'p2'], activePanelId: 'p2' })
  })

  it('normalizes minimizedPanelIds without putting minimized panels back into areas', () => {
    const normalized = normalizeDockLayout({
      panels: [
        { id: 'p1', agent: 'claude', sessionId: null },
        { id: 'p2', agent: 'codex', sessionId: null },
      ],
      areas: [{ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' }],
      minimizedPanelIds: ['p2', 'p2', 'missing'],
    })
    expect(normalized).not.toBeNull()
    expect(normalized!.minimizedPanelIds).toEqual(['p2'])
    expect(normalized!.areas).toEqual([{ id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' }])
  })
})
