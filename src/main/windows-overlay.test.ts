import { describe, expect, it, vi } from 'vitest'
import {
  createWindowsOverlayController,
  type Win32Bridge,
} from './windows-overlay'
import type { WindowsStageEvent, WindowsWindowInfo } from '../shared/windows-stage'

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

describe('createWindowsOverlayController', () => {
  it('syncs window bounds and emits tracking status', async () => {
    const events: WindowsStageEvent[] = []
    const bridge: Win32Bridge = {
      list: vi.fn(async () => [sampleWindow()]),
      sync: vi.fn(async () => ({ ok: true as const })),
      dispose: vi.fn(),
    }
    const captureMirror = vi.fn(async () => 'data:image/png;base64,abc')
    const controller = createWindowsOverlayController({
      bridge,
      captureMirror,
      onEvent: (event) => events.push(event),
    })

    const win = sampleWindow()
    controller.attach(win)
    await controller.sync({
      bounds: { x: 200, y: 100, width: 640, height: 480 },
      ownerHwnd: '0x9999',
      harnessFocused: true,
      minimized: false,
      visible: true,
    })

    expect(bridge.sync).toHaveBeenCalledWith({
      hwnd: win.hwnd,
      ownerHwnd: '0x9999',
      bounds: { x: 200, y: 100, width: 640, height: 480 },
      harnessFocused: true,
      minimized: false,
      visible: true,
    })
    expect(events.at(-1)).toEqual({ type: 'status', status: 'tracking', window: win })
    expect(captureMirror).not.toHaveBeenCalled()
  })

  it('falls back to view-only mirror with too-small status when Stage is smaller than minSize', async () => {
    const events: WindowsStageEvent[] = []
    const bridge: Win32Bridge = {
      list: vi.fn(async () => []),
      sync: vi.fn(async () => ({ ok: true as const })),
      dispose: vi.fn(),
    }
    const captureMirror = vi.fn(async () => 'data:image/png;base64,mirror')
    const controller = createWindowsOverlayController({
      bridge,
      captureMirror,
      onEvent: (event) => events.push(event),
    })

    const win = sampleWindow({ minSize: { width: 400, height: 300 } })
    controller.attach(win)
    await controller.sync({
      bounds: { x: 200, y: 100, width: 300, height: 250 },
      ownerHwnd: '0x9999',
      harnessFocused: true,
      minimized: false,
      visible: true,
    })

    expect(bridge.sync).not.toHaveBeenCalled()
    expect(captureMirror).toHaveBeenCalledWith(win)
    expect(events.at(-1)).toEqual({
      type: 'status',
      status: 'too-small',
      window: win,
      mirrorDataUrl: 'data:image/png;base64,mirror',
    })
  })

  it('emits unexpected closed event and clears target when window disappears', async () => {
    const events: WindowsStageEvent[] = []
    const bridge: Win32Bridge = {
      list: vi.fn(async () => []),
      sync: vi.fn(async () => ({ ok: false as const, reason: 'closed' as const })),
      dispose: vi.fn(),
    }
    const controller = createWindowsOverlayController({
      bridge,
      captureMirror: vi.fn(async () => null),
      onEvent: (event) => events.push(event),
    })

    const win = sampleWindow()
    controller.attach(win)
    await controller.sync({
      bounds: { x: 200, y: 100, width: 640, height: 480 },
      ownerHwnd: '0x9999',
      harnessFocused: true,
      minimized: false,
      visible: true,
    })

    expect(controller.getActive()).toBeNull()
    expect(events).toEqual([
      { type: 'status', status: 'tracking', window: win },
      { type: 'closed', window: win, unexpected: true },
      { type: 'status', status: 'closed', window: win },
    ])
  })

  it('falls back to mirror-fallback if Win32 sync throws or reports an error', async () => {
    const events: WindowsStageEvent[] = []
    const bridge: Win32Bridge = {
      list: vi.fn(async () => []),
      sync: vi.fn(async () => ({ ok: false as const, reason: 'SetWindowPos failed' })),
      dispose: vi.fn(),
    }
    const controller = createWindowsOverlayController({
      bridge,
      captureMirror: vi.fn(async () => 'data:image/png;base64,fallback'),
      onEvent: (event) => events.push(event),
    })

    const win = sampleWindow()
    controller.attach(win)
    await controller.sync({
      bounds: { x: 200, y: 100, width: 640, height: 480 },
      ownerHwnd: '0x9999',
      harnessFocused: true,
      minimized: false,
      visible: true,
    })

    expect(events.at(-1)).toEqual({
      type: 'status',
      status: 'mirror-fallback',
      window: win,
      mirrorDataUrl: 'data:image/png;base64,fallback',
      reason: 'SetWindowPos failed',
    })
  })

  it('freeze() captures a mirror of the active window and returns null when idle', async () => {
    const captureMirror = vi.fn(async () => 'data:image/png;base64,frozen')
    const controller = createWindowsOverlayController({
      bridge: {
        list: vi.fn(async () => []),
        sync: vi.fn(async () => ({ ok: true as const })),
        dispose: vi.fn(),
      },
      captureMirror,
      onEvent: () => undefined,
    })

    expect(await controller.freeze()).toBeNull()
    expect(captureMirror).not.toHaveBeenCalled()

    const win = sampleWindow()
    controller.attach(win)
    expect(await controller.freeze()).toBe('data:image/png;base64,frozen')
    expect(captureMirror).toHaveBeenCalledWith(win)
  })
})
