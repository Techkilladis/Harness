// Pure Dock layout model and operations (P1.10): tabs, up to two stacked areas, side, width, hidden.
import type { AgentId } from './agent'

export type DockSide = 'left' | 'right'

export interface DockPanelRef {
  id: string
  agent: AgentId
  sessionId: string | null
}

export interface DockArea {
  id: string
  panelIds: string[]
  activePanelId: string | null
}

export interface DockLayout {
  side: DockSide
  width: number
  hidden: boolean
  splitRatio: number
  areas: DockArea[]
  panels: DockPanelRef[]
  minimizedPanelIds: string[]
}

export const DEFAULT_DOCK_WIDTH = 440
export const MIN_DOCK_WIDTH = 280
export const MAX_DOCK_WIDTH = 800
export const MIN_SPLIT_RATIO = 0.2
export const MAX_SPLIT_RATIO = 0.8
const MAX_AREAS = 2

export function clampDockWidth(width: number): number {
  if (!Number.isFinite(width)) return DEFAULT_DOCK_WIDTH
  return Math.max(MIN_DOCK_WIDTH, Math.min(MAX_DOCK_WIDTH, Math.round(width)))
}

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, ratio))
}

export function createEmptyDockLayout(): DockLayout {
  return {
    side: 'left',
    width: DEFAULT_DOCK_WIDTH,
    hidden: false,
    splitRatio: 0.5,
    areas: [{ id: 'area-1', panelIds: [], activePanelId: null }],
    panels: [],
    minimizedPanelIds: [],
  }
}

export function createDefaultDockLayout(panel: DockPanelRef): DockLayout {
  return {
    side: 'left',
    width: DEFAULT_DOCK_WIDTH,
    hidden: false,
    splitRatio: 0.5,
    areas: [{ id: 'area-1', panelIds: [panel.id], activePanelId: panel.id }],
    panels: [panel],
    minimizedPanelIds: [],
  }
}

function nextAreaId(areas: DockArea[]): string {
  return areas.some((a) => a.id === 'area-1') ? 'area-2' : 'area-1'
}

export function addPanelToLayout(layout: DockLayout, panel: DockPanelRef, areaId?: string): DockLayout {
  const panels = [...layout.panels.filter((p) => p.id !== panel.id), panel]
  const targetId = areaId && layout.areas.some((a) => a.id === areaId) ? areaId : layout.areas[0]?.id
  const areas = layout.areas.map((area) =>
    area.id === targetId ? { ...area, panelIds: [...area.panelIds, panel.id], activePanelId: panel.id } : area,
  )
  return { ...layout, panels, areas }
}

export function removePanelFromLayout(layout: DockLayout, panelId: string): DockLayout {
  const panels = layout.panels.filter((p) => p.id !== panelId)
  const minimizedPanelIds = layout.minimizedPanelIds.filter((id) => id !== panelId)
  const stripped = layout.areas.map((area) => {
    if (!area.panelIds.includes(panelId)) return area
    const panelIds = area.panelIds.filter((id) => id !== panelId)
    const activePanelId = area.activePanelId === panelId ? (panelIds[0] ?? null) : area.activePanelId
    return { ...area, panelIds, activePanelId }
  })
  const nonEmpty = stripped.filter((area) => area.panelIds.length > 0)
  return {
    ...layout,
    panels,
    minimizedPanelIds,
    areas: nonEmpty.length > 0 ? nonEmpty : [{ id: 'area-1', panelIds: [], activePanelId: null }],
  }
}

export function minimizePanel(layout: DockLayout, panelId: string): DockLayout {
  if (!layout.panels.some((p) => p.id === panelId)) return layout
  if (layout.minimizedPanelIds.includes(panelId)) return layout
  const stripped = layout.areas.map((area) => {
    if (!area.panelIds.includes(panelId)) return area
    const panelIds = area.panelIds.filter((id) => id !== panelId)
    const activePanelId = area.activePanelId === panelId ? (panelIds[0] ?? null) : area.activePanelId
    return { ...area, panelIds, activePanelId }
  })
  const nonEmpty = stripped.filter((area) => area.panelIds.length > 0)
  return {
    ...layout,
    areas: nonEmpty.length > 0 ? nonEmpty : [{ id: 'area-1', panelIds: [], activePanelId: null }],
    minimizedPanelIds: [...layout.minimizedPanelIds, panelId],
  }
}

export function restorePanel(layout: DockLayout, panelId: string): DockLayout {
  if (!layout.panels.some((p) => p.id === panelId)) return layout
  const minimizedPanelIds = layout.minimizedPanelIds.filter((id) => id !== panelId)
  const existingArea = layout.areas.find((a) => a.panelIds.includes(panelId))
  if (existingArea) {
    return {
      ...setActivePanel(layout, existingArea.id, panelId),
      hidden: false,
      minimizedPanelIds,
    }
  }
  const targetId = layout.areas[0]?.id ?? 'area-1'
  const areas = layout.areas.length > 0
    ? layout.areas.map((area) =>
        area.id === targetId ? { ...area, panelIds: [...area.panelIds, panelId], activePanelId: panelId } : area,
      )
    : [{ id: 'area-1', panelIds: [panelId], activePanelId: panelId }]
  return { ...layout, hidden: false, minimizedPanelIds, areas }
}

export function replacePanelInLayout(layout: DockLayout, oldPanelId: string, replacement: DockPanelRef): DockLayout {
  const panels = layout.panels.map((p) => (p.id === oldPanelId ? replacement : p))
  const minimizedPanelIds = layout.minimizedPanelIds.map((id) => (id === oldPanelId ? replacement.id : id))
  const areas = layout.areas.map((area) => {
    if (!area.panelIds.includes(oldPanelId)) return area
    return {
      ...area,
      panelIds: area.panelIds.map((id) => (id === oldPanelId ? replacement.id : id)),
      activePanelId: area.activePanelId === oldPanelId ? replacement.id : area.activePanelId,
    }
  })
  return { ...layout, panels, minimizedPanelIds, areas }
}

export function updatePanelSession(layout: DockLayout, panelId: string, sessionId: string | null): DockLayout {
  const current = layout.panels.find((p) => p.id === panelId)
  if (!current || current.sessionId === sessionId) return layout
  return { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, sessionId } : p)) }
}

export function setActivePanel(layout: DockLayout, areaId: string, panelId: string): DockLayout {
  return {
    ...layout,
    areas: layout.areas.map((area) =>
      area.id === areaId && area.panelIds.includes(panelId) ? { ...area, activePanelId: panelId } : area,
    ),
  }
}

export function movePanelToArea(layout: DockLayout, panelId: string, targetAreaId: string | 'new-bottom'): DockLayout {
  if (!layout.panels.some((p) => p.id === panelId)) return layout
  const sourceArea = layout.areas.find((a) => a.panelIds.includes(panelId))
  if (!sourceArea) return layout

  if (targetAreaId === 'new-bottom') {
    if (layout.areas.length < MAX_AREAS) {
      // Cannot split an area that only holds this single panel.
      if (sourceArea.panelIds.length <= 1) return layout
      const updatedSource: DockArea = {
        ...sourceArea,
        panelIds: sourceArea.panelIds.filter((id) => id !== panelId),
        activePanelId:
          sourceArea.activePanelId === panelId
            ? (sourceArea.panelIds.find((id) => id !== panelId) ?? null)
            : sourceArea.activePanelId,
      }
      const newArea: DockArea = { id: nextAreaId(layout.areas), panelIds: [panelId], activePanelId: panelId }
      return { ...layout, areas: [updatedSource, newArea] }
    }
    const bottom = layout.areas[layout.areas.length - 1]!
    return movePanelToArea(layout, panelId, bottom.id)
  }

  if (sourceArea.id === targetAreaId) return setActivePanel(layout, targetAreaId, panelId)
  if (!layout.areas.some((a) => a.id === targetAreaId)) return layout

  const areas = layout.areas
    .map((area) => {
      if (area.id === sourceArea.id) {
        const panelIds = area.panelIds.filter((id) => id !== panelId)
        const activePanelId = area.activePanelId === panelId ? (panelIds[0] ?? null) : area.activePanelId
        return { ...area, panelIds, activePanelId }
      }
      if (area.id === targetAreaId) {
        return { ...area, panelIds: [...area.panelIds, panelId], activePanelId: panelId }
      }
      return area
    })
    .filter((area) => area.panelIds.length > 0)

  return { ...layout, areas }
}

function isValidAgent(value: unknown): value is AgentId {
  return value === 'claude' || value === 'codex' || value === 'antigravity'
}

/** Validates a persisted DockLayout; returns null if empty or unusable. */
export function normalizeDockLayout(raw: Partial<DockLayout> | null | undefined): DockLayout | null {
  if (!raw || !Array.isArray(raw.panels) || !Array.isArray(raw.areas)) return null
  const seen = new Set<string>()
  const panels: DockPanelRef[] = []
  for (const p of raw.panels) {
    if (!p || typeof p.id !== 'string' || !isValidAgent(p.agent) || seen.has(p.id)) continue
    seen.add(p.id)
    panels.push({ id: p.id, agent: p.agent, sessionId: typeof p.sessionId === 'string' ? p.sessionId : null })
  }
  if (panels.length === 0) return null

  const validIds = new Set(panels.map((p) => p.id))
  const minimizedPanelIds: string[] = []
  const minimizedSet = new Set<string>()
  if (Array.isArray(raw.minimizedPanelIds)) {
    for (const id of raw.minimizedPanelIds) {
      if (typeof id === 'string' && validIds.has(id) && !minimizedSet.has(id)) {
        minimizedSet.add(id)
        minimizedPanelIds.push(id)
      }
    }
  }

  const assigned = new Set<string>()
  const areas: DockArea[] = []
  for (const area of raw.areas) {
    if (!area || typeof area.id !== 'string' || !Array.isArray(area.panelIds)) continue
    const ids: string[] = []
    for (const id of area.panelIds) {
      if (typeof id === 'string' && validIds.has(id) && !assigned.has(id) && !minimizedSet.has(id)) {
        assigned.add(id)
        ids.push(id)
      }
    }
    if (ids.length === 0) continue
    if (areas.length < MAX_AREAS) {
      const activePanelId = typeof area.activePanelId === 'string' && ids.includes(area.activePanelId) ? area.activePanelId : ids[0]!
      areas.push({ id: area.id, panelIds: ids, activePanelId })
    } else {
      areas[MAX_AREAS - 1]!.panelIds.push(...ids)
    }
  }

  // Ensure any unassigned, non-minimized panel ends up in an area.
  const leftovers = panels.map((p) => p.id).filter((id) => !assigned.has(id) && !minimizedSet.has(id))
  if (areas.length === 0) {
    areas.push({ id: 'area-1', panelIds: leftovers, activePanelId: leftovers[0] ?? null })
  } else if (leftovers.length > 0) {
    areas[areas.length - 1]!.panelIds.push(...leftovers)
  }

  return {
    side: raw.side === 'right' ? 'right' : 'left',
    width: clampDockWidth(raw.width ?? DEFAULT_DOCK_WIDTH),
    hidden: raw.hidden === true,
    splitRatio: clampSplitRatio(raw.splitRatio ?? 0.5),
    areas,
    panels,
    minimizedPanelIds,
  }
}
