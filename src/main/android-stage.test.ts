import { describe, expect, it, vi } from 'vitest'
import type { AndroidStageEvent } from '../shared/android-stage'
import { createAndroidStageController, type AndroidBridge } from './android-stage'

function createFakeBridge(overrides: Partial<AndroidBridge> = {}) {
  const stoppedEmulators: string[] = []
  const sentControls: Uint8Array[] = []
  let emitLogcat: ((line: string) => void) | null = null
  let emitVideoMeta: ((w: number, h: number) => void) | null = null

  const bridge: AndroidBridge = {
    execAdb: vi.fn(async (args: string[]) => {
      if (args[0] === 'devices') {
        return {
          code: 0,
          stdout: 'List of devices attached\nemulator-5554 device model:Pixel_8\n',
          stderr: '',
        }
      }
      if (args.includes('sys.boot_completed')) {
        return { code: 0, stdout: '1\n', stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    }),
    listAvds: vi.fn(async () => ['Pixel_8_API_35']),
    bootAvdHeadless: vi.fn((avdName: string) => ({
      stop: () => stoppedEmulators.push(avdName),
    })),
    startScrcpy: vi.fn(async (_serial, _jar, _port, callbacks) => {
      emitVideoMeta = callbacks.onVideoMeta
      return {
        sendControl: (packet: Uint8Array) => sentControls.push(packet),
        close: () => callbacks.onClose('closed'),
      }
    }),
    startLogcat: vi.fn((_serial, _pkg, onLine) => {
      emitLogcat = onLine
      return { stop: vi.fn() }
    }),
    ...overrides,
  }

  return {
    bridge,
    stoppedEmulators,
    sentControls,
    pushLogcat: (line: string) => emitLogcat?.(line),
    pushVideoMeta: (w: number, h: number) => emitVideoMeta?.(w, h),
  }
}

describe('createAndroidStageController', () => {
  it('lists combined adb devices and AVDs', async () => {
    const { bridge } = createFakeBridge()
    const ctrl = createAndroidStageController({ bridge, onEvent: () => undefined })
    const devices = await ctrl.listDevices()
    expect(devices.map((d) => d.id)).toEqual(['emulator-5554', 'avd:Pixel_8_API_35'])
  })

  it('connects scrcpy, forwards input once streaming, and emits filtered logcat + crashes', async () => {
    const events: AndroidStageEvent[] = []
    const fake = createFakeBridge()
    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      onEvent: (e) => events.push(e),
    })

    await ctrl.attach(
      { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device' },
      { packageName: 'com.harness.fixture' },
    )

    // Before video metadata arrives, status is connecting and input is ignored.
    expect(ctrl.sendInput({ type: 'text', text: 'x' })).toBe(false)

    fake.pushVideoMeta(1080, 2400)
    expect(ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.5, ny: 0.5, width: 1080, height: 2400 })).toBe(true)
    expect(fake.sentControls).toHaveLength(1)
    expect(fake.sentControls[0]![0]).toBe(2)

    fake.pushLogcat('I/HarnessApp(123): Ready')
    fake.pushLogcat('E/AndroidRuntime(123): FATAL EXCEPTION: main')
    fake.pushLogcat('E/ActivityManager(500): ANR in com.other.app')
    fake.pushLogcat('E/ActivityManager(500): ANR in com.harness.fixture (Input dispatching timed out)')

    expect(events.filter((e) => e.type === 'crash')).toEqual([
      { type: 'crash', error: 'FATAL EXCEPTION: main', packageName: 'com.harness.fixture' },
      {
        type: 'crash',
        error: 'ANR in com.harness.fixture (Input dispatching timed out)',
        packageName: 'com.harness.fixture',
      },
    ])

    ctrl.detach()
    // Attached (non-Harness-booted) emulators must NOT be stopped on detach.
    expect(fake.stoppedEmulators).toEqual([])
  })

  it('boots AVDs headlessly and stops only Harness-booted emulators on detach/dispose', async () => {
    let devicesCalls = 0
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        if (args[0] === 'devices') {
          devicesCalls += 1
          return {
            code: 0,
            stdout:
              devicesCalls === 1
                ? 'List of devices attached\n'
                : 'List of devices attached\nemulator-5556 device model:Pixel_8_API_35\n',
            stderr: '',
          }
        }
        if (args.includes('sys.boot_completed')) {
          return { code: 0, stdout: '1\n', stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      bootPollMs: 5,
      onEvent: () => undefined,
    })

    await ctrl.attach({
      id: 'avd:Pixel_8_API_35',
      kind: 'avd',
      label: 'Pixel_8_API_35',
      state: 'avd',
      avdName: 'Pixel_8_API_35',
    })

    expect(fake.bridge.bootAvdHeadless).toHaveBeenCalledWith('Pixel_8_API_35')
    expect(ctrl.getActive()?.id).toBe('emulator-5556')

    ctrl.detach()
    expect(fake.stoppedEmulators).toEqual(['Pixel_8_API_35'])
  })
})
