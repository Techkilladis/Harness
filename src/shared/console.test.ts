import { describe, expect, it } from 'vitest'
import {
  appendConsoleEntries,
  browserConsoleLevel,
  CRASH_LOG_LINES,
  DEFAULT_ATTACH_LOG_LINES,
  formatPromptWithLogs,
  isUncaughtPageError,
  makeAttachedLogChip,
  makeCrashLogChip,
  resolveCrashTargetPanelId,
  splitLogChunk,
  type ConsoleLogEntry,
} from './console'

function entry(id: number, source = 'dev', level: ConsoleLogEntry['level'] = 'info', text = `line ${id}`): ConsoleLogEntry {
  return { id, source, level, text, timestamp: id }
}

describe('console helpers', () => {
  it('splits stdout/stderr chunks into non-empty lines', () => {
    expect(splitLogChunk('hello\r\n\r\nworld\n')).toEqual(['hello', 'world'])
    expect(splitLogChunk('   \n\r')).toEqual([])
  })

  it('keeps only the newest maxLines entries', () => {
    const out = appendConsoleEntries([entry(1), entry(2)], [entry(3), entry(4)], 3)
    expect(out.map((e) => e.id)).toEqual([2, 3, 4])
  })

  it('maps Electron console levels and detects uncaught page errors', () => {
    expect(browserConsoleLevel('error')).toBe('error')
    expect(browserConsoleLevel('warning')).toBe('warn')
    expect(browserConsoleLevel('info')).toBe('info')

    expect(isUncaughtPageError('error', 'Uncaught Error: boom')).toBe(true)
    expect(isUncaughtPageError('error', 'Uncaught (in promise) TypeError: x')).toBe(true)
    expect(isUncaughtPageError('error', 'regular console.error')).toBe(false)
    expect(isUncaughtPageError('info', 'Uncaught Error: not an error level')).toBe(false)
  })

  it('picks the panel that last changed files for crash offers, else the focused one', () => {
    expect(resolveCrashTargetPanelId('p2', 'p1', ['p1', 'p2'])).toBe('p2')
    expect(resolveCrashTargetPanelId('gone', 'p1', ['p1', 'p2'])).toBe('p1')
    expect(resolveCrashTargetPanelId(null, 'p2', ['p1', 'p2'])).toBe('p2')
    expect(resolveCrashTargetPanelId(null, 'gone', ['p1', 'p2'])).toBe('p1')
    expect(resolveCrashTargetPanelId(null, null, [])).toBe(null)
  })

  it('builds attach-logs and crash chips using the last N lines', () => {
    const entries = Array.from({ length: 250 }, (_, i) => entry(i + 1, i % 2 === 0 ? 'dev' : 'browser', 'info', `msg ${i + 1}`))
    const attached = makeAttachedLogChip(entries, DEFAULT_ATTACH_LOG_LINES)
    expect(attached.isCrash).toBe(false)
    expect(attached.label).toContain('50')
    expect(attached.text).toContain('msg 250')
    expect(attached.text).not.toContain('msg 200\n')

    const crash = makeCrashLogChip({
      id: 1,
      source: 'browser',
      error: 'Uncaught Error: boom',
      lines: entries.slice(-CRASH_LOG_LINES),
      timestamp: 999,
    })
    expect(crash.isCrash).toBe(true)
    expect(crash.text).toContain('Uncaught Error: boom')
    expect(crash.text).toContain('msg 51')
    expect(crash.text).not.toContain('msg 50')

    expect(formatPromptWithLogs('Please fix this', [crash])).toContain('Please fix this')
    expect(formatPromptWithLogs('Please fix this', [crash])).toContain('Uncaught Error: boom')
    expect(formatPromptWithLogs('', [attached])).toBe(attached.text)
  })
})
