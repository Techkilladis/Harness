import { describe, expect, it } from 'vitest'
import {
  hasWindowDrifted,
  isStageTooSmall,
  pickReattachWindow,
  suggestWindowsRunCommands,
  windowBoundsToScreen,
  windowsTargetUrl,
  type WindowsWindowInfo,
} from './windows-stage'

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
})
