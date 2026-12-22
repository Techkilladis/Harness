// Pure types and geometry/policy helpers for the native Windows Stage tracked overlay (P2.8, ADR 0003).
import type { StageBounds } from './protocol'
import type { RunCommand } from './run-commands'

export interface WindowsWindowSize {
  width: number
  height: number
}

export interface WindowsWindowInfo {
  hwnd: string
  pid: number
  processName: string
  title: string
  bounds: StageBounds
  minSize: WindowsWindowSize
  minimized: boolean
}

export interface SavedWindowsTarget {
  processName: string
  title: string
}

export type WindowsStageStatus = 'idle' | 'tracking' | 'too-small' | 'mirror-fallback' | 'closed'

export type WindowsStageEvent =
  | {
      type: 'status'
      status: WindowsStageStatus
      window?: WindowsWindowInfo
      mirrorDataUrl?: string | null
      reason?: string
    }
  | {
      type: 'closed'
      window: WindowsWindowInfo
      unexpected: boolean
    }

export function isStageTooSmall(stageBounds: StageBounds, minSize: WindowsWindowSize): boolean {
  if (stageBounds.width <= 0 || stageBounds.height <= 0) return false
  return stageBounds.width < minSize.width || stageBounds.height < minSize.height
}

export function hasWindowDrifted(actual: StageBounds, target: StageBounds, tolerancePx = 2): boolean {
  return (
    Math.abs(actual.x - target.x) > tolerancePx ||
    Math.abs(actual.y - target.y) > tolerancePx ||
    Math.abs(actual.width - target.width) > tolerancePx ||
    Math.abs(actual.height - target.height) > tolerancePx
  )
}

export function pickReattachWindow(
  windows: readonly WindowsWindowInfo[],
  saved: SavedWindowsTarget | null | undefined,
): WindowsWindowInfo | null {
  if (!saved) return null
  const wantProc = saved.processName.toLowerCase()
  const wantTitle = saved.title.toLowerCase()
  const byProc = windows.filter((w) => w.processName.toLowerCase() === wantProc)
  const exact = byProc.find((w) => w.title.toLowerCase() === wantTitle)
  if (exact) return exact
  return byProc.length === 1 ? (byProc[0] ?? null) : null
}

/** Suggests native Windows Target App Run Commands from discovered *.csproj paths. */
export function suggestWindowsRunCommands(csprojPaths: readonly string[]): RunCommand[] {
  return csprojPaths.map((relPath) => {
    const normalized = relPath.replace(/\\/g, '/')
    const fileName = normalized.split('/').pop() ?? normalized
    const name = fileName.replace(/\.csproj$/i, '')
    return {
      id: `windows:${name}`,
      name,
      command: `dotnet run --project "${normalized}"`,
      kind: 'windows',
    }
  })
}

export function windowBoundsToScreen(contentBounds: StageBounds, stageBounds: StageBounds): StageBounds {
  return {
    x: Math.round(contentBounds.x + stageBounds.x),
    y: Math.round(contentBounds.y + stageBounds.y),
    width: Math.round(stageBounds.width),
    height: Math.round(stageBounds.height),
  }
}

export function normalizeSavedWindowsTarget(value: unknown): SavedWindowsTarget | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Partial<SavedWindowsTarget>
  if (typeof data.processName !== 'string' || typeof data.title !== 'string') return null
  return {
    processName: data.processName,
    title: data.title,
  }
}

export type WindowsRestartAction = 'none' | 'notify' | 'restart'

export function findRestartableWindowsCommand(
  commands: readonly RunCommand[],
  states: Record<string, { status: string } | undefined>,
  activeTargetId: string | null,
): RunCommand | null {
  const isLive = (cmd: RunCommand) => {
    const status = states[cmd.id]?.status
    return status === 'running' || status === 'attached'
  }
  const active = activeTargetId
    ? commands.find((cmd) => cmd.id === activeTargetId && cmd.kind === 'windows' && isLive(cmd))
    : undefined
  return active ?? commands.find((cmd) => cmd.kind === 'windows' && isLive(cmd)) ?? null
}

export function decideWindowsRestartAction(
  commands: readonly RunCommand[],
  states: Record<string, { status: string } | undefined>,
  activeTargetId: string | null,
  autoRestart: boolean | undefined,
): WindowsRestartAction {
  if (!findRestartableWindowsCommand(commands, states, activeTargetId)) return 'none'
  return autoRestart ? 'restart' : 'notify'
}

export function windowsTargetUrl(win: Pick<WindowsWindowInfo, 'processName' | 'title'>): string {
  const name = win.processName.trim() || win.title.trim() || 'window'
  return `windows://${encodeURIComponent(name)}`
}
