// Console drawer log entries, crash reports, and prompt log chips (P2.7).

export type ConsoleLogLevel = 'info' | 'warn' | 'error'

export interface ConsoleLogEntry {
  id: number
  source: string
  level: ConsoleLogLevel
  text: string
  timestamp: number
}

export interface CrashReport {
  id: number
  source: string
  error: string
  lines: ConsoleLogEntry[]
  timestamp: number
}

export interface AttachedLogChip {
  id: string
  label: string
  text: string
  isCrash: boolean
}

export const MAX_CONSOLE_LINES = 500
export const DEFAULT_ATTACH_LOG_LINES = 50
export const CRASH_LOG_LINES = 200

const UNCAUGHT_ERROR_RE = /^Uncaught\b/i

export function splitLogChunk(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
}

export function appendConsoleEntries(
  existing: readonly ConsoleLogEntry[],
  incoming: readonly ConsoleLogEntry[],
  maxLines = MAX_CONSOLE_LINES,
): ConsoleLogEntry[] {
  if (incoming.length === 0) return existing as ConsoleLogEntry[]
  const combined = [...existing, ...incoming]
  return combined.length > maxLines ? combined.slice(-maxLines) : combined
}

/** Maps Electron's console-message level to ConsoleLogLevel. */
export function browserConsoleLevel(level: string): ConsoleLogLevel {
  if (level === 'error') return 'error'
  if (level === 'warning' || level === 'warn') return 'warn'
  return 'info'
}

export function isUncaughtPageError(level: ConsoleLogLevel, message: string): boolean {
  return level === 'error' && UNCAUGHT_ERROR_RE.test(message.trim())
}

/** Offers a crash chip to the panel whose turn last changed files, else the focused panel. */
export function resolveCrashTargetPanelId(
  lastChangedPanelId: string | null,
  focusedPanelId: string | null,
  panelIds: readonly string[],
): string | null {
  if (lastChangedPanelId && panelIds.includes(lastChangedPanelId)) return lastChangedPanelId
  if (focusedPanelId && panelIds.includes(focusedPanelId)) return focusedPanelId
  return panelIds[0] ?? null
}

function formatEntryLine(entry: ConsoleLogEntry): string {
  return `[${entry.source}]${entry.level === 'info' ? '' : ` [${entry.level}]`} ${entry.text}`
}

export function makeAttachedLogChip(
  entries: readonly ConsoleLogEntry[],
  count = DEFAULT_ATTACH_LOG_LINES,
  id = `logs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
): AttachedLogChip {
  const slice = entries.slice(-count)
  const label = `Console logs (${slice.length} ${slice.length === 1 ? 'line' : 'lines'})`
  const body = slice.map(formatEntryLine).join('\n')
  return {
    id,
    label,
    text: `## ${label}\n\`\`\`text\n${body}\n\`\`\``,
    isCrash: false,
  }
}

export function makeCrashLogChip(crash: CrashReport): AttachedLogChip {
  const slice = crash.lines.slice(-CRASH_LOG_LINES)
  const linesText = slice.map(formatEntryLine).join('\n')
  const tail = slice.length > 0 ? `\n\n\`\`\`text\n${linesText}\n\`\`\`` : ''
  return {
    id: `crash-${crash.id}`,
    label: `Crash: ${crash.source} (${slice.length} ${slice.length === 1 ? 'line' : 'lines'})`,
    text: `## App crash (${crash.source})\n${crash.error}${tail}`,
    isCrash: true,
  }
}

export function formatPromptWithLogs(prompt: string, logs: readonly AttachedLogChip[]): string {
  if (logs.length === 0) return prompt
  const blocks = logs.map((chip) => chip.text).join('\n\n')
  return prompt.trim() ? `${prompt}\n\n${blocks}` : blocks
}
