import { describe, expect, it } from 'vitest'
import {
  decideWindowsRestartAction,
  findRestartableWindowsCommand,
  findWindowsCaptureSourceId,
  hasWindowDrifted,
  isStageTooSmall,
  pickReattachWindow,
  suggestWindowsRunCommands,
  windowBoundsToScreen,
  windowsTargetUrl,
  type WindowsWindowInfo,
} from './windows-stage'
import type { RunCommand } from './run-commands'

const sampleWindow = (overrides: Partial<WindowsWindowInfo> = {}): WindowsWindowInfo => ({
  hwnd: '0x1001',
  pid: 4242,
  processName: 'HarnessFixture',
  title: 'Harness WPF Fixture',
  bounds: { x: 100, y: 120, width: 640, height: 480 },
  minSize: { width: 320, height: 240 },
  minimized: false,
  ...overrides,
})

describe('windows-stage helpers', () => {
  it('detects when the Stage viewport is smaller than the window minimum size', () => {
    expect(isStageTooSmall({ x: 0, y: 0, width: 300, height: 400 }, { width: 320, height: 240 })).toBe(true)
    expect(isStageTooSmall({ x: 0, y: 0, width: 500, height: 200 }, { width: 320, height: 240 })).toBe(true)
    expect(isStageTooSmall({ x: 0, y: 0, width: 320, height: 240 }, { width: 320, height: 240 })).toBe(false)
    expect(isStageTooSmall({ x: 0, y: 0, width: 0, height: 0 }, { width: 320, height: 240 })).toBe(false)
  })

  it('detects when the target window drifted beyond tolerance', () => {
    const target = { x: 100, y: 120, width: 640, height: 480 }
    expect(hasWindowDrifted({ ...target }, target, 2)).toBe(false)
    expect(hasWindowDrifted({ ...target, x: 102, y: 118 }, target, 2)).toBe(false)
    expect(hasWindowDrifted({ ...target, x: 110 }, target, 2)).toBe(true)
    expect(hasWindowDrifted({ ...target, width: 650 }, target, 2)).toBe(true)
  })

  it('picks a re-attach window by process name and title (case-insensitive)', () => {
    const a = sampleWindow({ hwnd: '0x1', processName: 'HarnessFixture', title: 'Other Window' })
    const b = sampleWindow({ hwnd: '0x2', processName: 'HarnessFixture', title: 'Harness WPF Fixture' })
    expect(pickReattachWindow([a, b], { processName: 'harnessfixture', title: 'harness wpf fixture' })).toEqual(b)
    expect(pickReattachWindow([a], { processName: 'harnessfixture', title: 'Renamed' })).toEqual(a)
    expect(pickReattachWindow([a, b], { processName: 'MissingApp', title: 'Nope' })).toBeNull()
  })

  it('suggests Windows Run Commands from *.csproj paths', () => {
    const cmds = suggestWindowsRunCommands(['App/HarnessFixture.csproj'])
    expect(cmds).toEqual([
      {
        id: 'windows:HarnessFixture',
        name: 'HarnessFixture',
        command: 'dotnet run --project "App/HarnessFixture.csproj"',
        kind: 'windows',
      },
    ])
  })

  it('converts viewport bounds to rounded screen coordinates', () => {
    expect(
      windowBoundsToScreen(
        { x: 200, y: 100, width: 1200, height: 800 },
        { x: 320.4, y: 48.6, width: 879.2, height: 751.4 },
      ),
    ).toEqual({ x: 520, y: 149, width: 879, height: 751 })
  })

  it('builds a stable windows:// target URL from processName and title', () => {
    expect(windowsTargetUrl({ processName: 'HarnessFixture', title: 'Harness WPF Fixture' })).toBe(
      'windows://HarnessFixture',
    )
    expect(windowsTargetUrl({ processName: '', title: 'My App Window' })).toBe('windows://My%20App%20Window')
    expect(windowsTargetUrl({ processName: '  ', title: '' })).toBe('windows://window')
  })

  it('finds a restartable Windows Run Command when live, preferring activeTargetId', () => {
    const winA: RunCommand = { id: 'win-a', name: 'WinA', command: 'dotnet run a', kind: 'windows' }
    const winB: RunCommand = { id: 'win-b', name: 'WinB', command: 'dotnet run b', kind: 'windows' }
    const web: RunCommand = { id: 'web', name: 'Web', command: 'npm run dev', kind: 'web' }

    // Prefers activeTargetId when it is a live windows command.
    expect(
      findRestartableWindowsCommand(
        [winA, winB, web],
        { 'win-a': { status: 'running' }, 'win-b': { status: 'attached' }, web: { status: 'running' } },
        'win-b',
      ),
    ).toEqual(winB)

    // Falls back to another live windows command when activeTargetId is web or stopped.
    expect(
      findRestartableWindowsCommand(
        [winA, winB, web],
        { 'win-a': { status: 'running' }, 'win-b': { status: 'stopped' }, web: { status: 'running' } },
        'win-b',
      ),
    ).toEqual(winA)
    expect(
      findRestartableWindowsCommand(
        [winA, web],
        { 'win-a': { status: 'running' }, web: { status: 'running' } },
        'web',
      ),
    ).toEqual(winA)

    // Bare picker window / no windows commands -> null.
    expect(findRestartableWindowsCommand([], {}, null)).toBeNull()
    expect(findRestartableWindowsCommand([winA], { 'win-a': { status: 'stopped' } }, 'win-a')).toBeNull()

    // Web-only command -> null.
    expect(findRestartableWindowsCommand([web], { web: { status: 'running' } }, 'web')).toBeNull()
  })

  it('decides the turn-diff Windows restart action from live command and autoRestart', () => {
    const win: RunCommand = { id: 'win', name: 'Win', command: 'dotnet run', kind: 'windows' }
    const web: RunCommand = { id: 'web', name: 'Web', command: 'npm run dev', kind: 'web' }

    expect(decideWindowsRestartAction([win], { win: { status: 'running' } }, 'win', false)).toBe('notify')
    expect(decideWindowsRestartAction([win], { win: { status: 'attached' } }, 'win', true)).toBe('restart')
    expect(decideWindowsRestartAction([win], { win: { status: 'stopped' } }, 'win', true)).toBe('none')
    expect(decideWindowsRestartAction([web], { web: { status: 'running' } }, 'web', true)).toBe('none')
    expect(decideWindowsRestartAction([], {}, null, true)).toBe('none')
  })

  it('matches desktopCapturer window source by decimal HWND first, then title fallback', () => {
    const sources = [
      { id: 'window:100:0', name: 'Other Window' },
      { id: 'window:4660:0', name: 'Renamed WPF Window' },
      { id: 'window:999:0', name: 'Harness WPF Fixture - Extra' },
    ]
    expect(findWindowsCaptureSourceId(sources, { hwnd: '0x1234', title: 'Harness WPF Fixture' })).toBe('window:4660:0')
    expect(findWindowsCaptureSourceId(sources, { hwnd: '0x9999', title: 'Harness WPF Fixture' })).toBe('window:999:0')
    expect(findWindowsCaptureSourceId(sources, { hwnd: '0x9999', title: 'Not Found' })).toBeNull()
  })
})
