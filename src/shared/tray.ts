// Pure Tray status and ordering helpers (P1.11).

export type TrayStatus = 'needs-approval' | 'working' | 'done' | 'idle'

export interface TrayPanelLike {
  id: string
  working: boolean
  permissions: readonly unknown[]
  items: readonly { kind: string }[]
}

const STATUS_PRIORITY: Record<TrayStatus, number> = {
  'needs-approval': 0,
  working: 1,
  done: 2,
  idle: 3,
}

export function getTrayStatus(panel: TrayPanelLike): TrayStatus {
  if (panel.permissions.length > 0) return 'needs-approval'
  if (panel.working) return 'working'
  if (panel.items.some((item) => item.kind !== 'user')) return 'done'
  return 'idle'
}

export function sortTrayPanels<T extends TrayPanelLike>(panels: readonly T[]): T[] {
  return [...panels].sort((a, b) => STATUS_PRIORITY[getTrayStatus(a)] - STATUS_PRIORITY[getTrayStatus(b)])
}
