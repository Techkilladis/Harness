// Per-project Run Commands (P2.6): suggested from package.json, confirmed once, started/stopped by Harness,
// or attached to an already-running Target App.

import { normalizeSavedAndroidTarget, type SavedAndroidTarget } from './android-stage'
import { normalizeSavedWindowsTarget, type SavedWindowsTarget } from './windows-stage'

export type RunCommandKind = 'web' | 'service' | 'windows' | 'android'

export interface RunCommand {
  id: string
  name: string
  command: string
  kind: RunCommandKind
}

export type RunCommandStatus = 'stopped' | 'running' | 'attached' | 'failed'

export interface RunCommandState {
  id: string
  status: RunCommandStatus
  pid?: number
  url?: string
  exitCode?: number | null
}

export interface SavedRunCommands {
  confirmed: boolean
  commands: RunCommand[]
  /** Commands that were running when the project closed; auto-started on reopen. */
  autoStartIds: string[]
  activeTargetId: string | null
  /** Last attached native Windows Target App for re-attaching after restart. */
  windowsTarget?: SavedWindowsTarget | null
  /** Last attached Android device/AVD for remembering per project. */
  androidTarget?: SavedAndroidTarget | null
  /** Per-project opt-in: auto-restart the Windows Target App after an Agent turn changes files. */
  autoRestart?: boolean
}

export type RunCommandEvent =
  | { folder: string; type: 'state'; state: RunCommandState }
  | { folder: string; type: 'url'; commandId: string; url: string }
  | { folder: string; type: 'log'; commandId: string; commandName: string; stream: 'stdout' | 'stderr'; text: string }

const IGNORED_NAME_RE = /^(?:build|test|lint|typecheck|format|clean|check|release|pack|dist|prepare|pre(?:build|test|start|dev)|post(?:build|test|start|dev))(?:[:_-]|$)/i
const SERVICE_NAME_RE = /^(?:api|server|backend|worker|db|database|proxy|gateway)(?:[:_-]|$)/i
const WEB_NAME_RE = /^(?:dev|start|serve|preview|storybook|web|app|client|frontend|docs)(?:[:_-]|$)/i
const SERVER_VALUE_RE = /\b(?:vite(?!\s+build)|next\s+dev|next\s+start|webpack\s+serve|astro\s+dev|remix\s+dev|nuxt\s+dev|storybook\s+dev|http-server|live-server|parcel|nodemon|tsx\s+watch)\b/i

export function emptySavedRunCommands(): SavedRunCommands {
  return {
    confirmed: false,
    commands: [],
    autoStartIds: [],
    activeTargetId: null,
    windowsTarget: null,
    androidTarget: null,
    autoRestart: false,
  }
}

export function normalizeSavedRunCommands(value: unknown): SavedRunCommands {
  if (!value || typeof value !== 'object') return emptySavedRunCommands()
  const data = value as Partial<SavedRunCommands>
  return {
    confirmed: Boolean(data.confirmed),
    commands: Array.isArray(data.commands) ? data.commands : [],
    autoStartIds: Array.isArray(data.autoStartIds) ? data.autoStartIds : [],
    activeTargetId: typeof data.activeTargetId === 'string' ? data.activeTargetId : null,
    windowsTarget: normalizeSavedWindowsTarget(data.windowsTarget),
    androidTarget: normalizeSavedAndroidTarget(data.androidTarget),
    autoRestart: Boolean(data.autoRestart),
  }
}

/** Suggests web and background-service Run Commands from a parsed package.json object. */
export function suggestWebRunCommands(packageJson: unknown): RunCommand[] {
  if (!packageJson || typeof packageJson !== 'object') return []
  const scripts = (packageJson as { scripts?: unknown }).scripts
  if (!scripts || typeof scripts !== 'object') return []

  const suggestions: RunCommand[] = []
  for (const [name, raw] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof raw !== 'string' || IGNORED_NAME_RE.test(name)) continue
    if (SERVICE_NAME_RE.test(name)) {
      suggestions.push({ id: `service:${name}`, name, command: `npm run ${name}`, kind: 'service' })
    } else if (WEB_NAME_RE.test(name) || SERVER_VALUE_RE.test(raw)) {
      suggestions.push({ id: `web:${name}`, name, command: `npm run ${name}`, kind: 'web' })
    }
  }
  return suggestions
}

export function toggleAutoStartId(ids: readonly string[], id: string, enabled: boolean): string[] {
  if (enabled) return ids.includes(id) ? [...ids] : [...ids, id]
  return ids.filter((entry) => entry !== id)
}
