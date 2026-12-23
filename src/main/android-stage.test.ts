import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AndroidStageEvent } from '../shared/android-stage'
import type { CapturedRecordingInputEvent } from '../shared/recording'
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

  it('freezes uiautomator dump XML and hit-tests elements without re-dumping until next freeze', async () => {
    const fixtureXml = readFileSync(
      join(process.cwd(), 'test/fixtures/android/uiautomator-fixture.xml'),
      'utf8',
    )
    let dumpCalls = 0
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        if (args.includes('uiautomator')) {
          dumpCalls += 1
          return { code: 0, stdout: fixtureXml, stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      onEvent: () => undefined,
    })

    // Before attach, elementAt returns null cleanly.
    expect(await ctrl.elementAt(0.5, 0.25)).toBeNull()

    await ctrl.attach({ id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device' })
    await ctrl.freeze()
    expect(dumpCalls).toBe(1)

    const hit = await ctrl.elementAt(0.5, 0.25)
    expect(dumpCalls).toBe(1)
    expect(hit?.selector).toBe('#submit_button')
    expect(hit?.element.resourceId).toBe('com.harness.fixture:id/submit_button')
    expect(hit?.element.className).toBe('android.widget.Button')
    expect(hit?.element.text).toBe('Submit')
    expect(hit?.element.rect).toEqual({ x: 96, y: 540, width: 888, height: 140 })

    // Invalid coordinates return null.
    expect(await ctrl.elementAt(Number.NaN, 0.5)).toBeNull()

    // Detach clears cached tree.
    ctrl.detach()
    expect(await ctrl.elementAt(0.5, 0.25)).toBeNull()
  })

  it('dedupes in-flight freeze + elementAt calls and caches empty/failed dumps', async () => {
    const fixtureXml = readFileSync(
      join(process.cwd(), 'test/fixtures/android/uiautomator-fixture.xml'),
      'utf8',
    )
    let dumpCalls = 0
    let resolveDump: ((val: { code: number; stdout: string; stderr: string }) => void) | null = null
    let shouldFail = false
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        if (args.includes('uiautomator')) {
          dumpCalls += 1
          if (shouldFail) return { code: 1, stdout: 'ERROR: could not get idle state', stderr: '' }
          return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
            resolveDump = resolve
          })
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      onEvent: () => undefined,
    })

    await ctrl.attach({ id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device' })
    const freezePromise = ctrl.freeze()
    const hitPromise = ctrl.elementAt(0.5, 0.25)
    expect(dumpCalls).toBe(1)
    resolveDump!({ code: 0, stdout: fixtureXml, stderr: '' })
    await freezePromise
    const hit = await hitPromise
    expect(hit?.selector).toBe('#submit_button')

    // Failed freeze must not re-dump on every subsequent click.
    shouldFail = true
    await ctrl.freeze()
    expect(dumpCalls).toBe(2)
    expect(await ctrl.elementAt(0.5, 0.25)).toBeNull()
    expect(dumpCalls).toBe(2)
  })

  it('sets up adb reverse for RN devtools on attach, enriches elementAt, and removes reverse on detach', async () => {
    const fixtureXml = readFileSync(
      join(process.cwd(), 'test/fixtures/android/uiautomator-fixture.xml'),
      'utf8',
    )
    const adbCalls: string[][] = []
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        adbCalls.push(args)
        if (args.includes('uiautomator')) {
          return { code: 0, stdout: fixtureXml, stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })
    const rnDevtools = {
      start: vi.fn(async () => ({ port: 8097, listening: true })),
      stop: vi.fn(async () => undefined),
      getPort: () => 8097,
      isListening: () => true,
      isConnected: () => true,
      getTree: () => null,
      matchElement: vi.fn(() => ({
        componentPath: ['App', 'Pressable'],
        componentName: 'Pressable',
        source: 'test/fixtures/android-rn/App.tsx:17',
      })),
      reset: vi.fn(),
    }

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      rnDevtools,
      onEvent: () => undefined,
    })

    await ctrl.attach({ id: 'RZ8M12345', kind: 'device', label: 'Galaxy', state: 'device' })
    expect(adbCalls).toContainEqual(['-s', 'RZ8M12345', 'reverse', 'tcp:8097', 'tcp:8097'])

    await ctrl.freeze()
    const hit = await ctrl.elementAt(0.5, 0.25)
    expect(hit?.reactPath).toEqual(['App', 'Pressable'])
    expect(hit?.source).toBe('test/fixtures/android-rn/App.tsx:17')

    ctrl.detach()
    expect(adbCalls).toContainEqual(['-s', 'RZ8M12345', 'reverse', '--remove', 'tcp:8097'])
    expect(rnDevtools.reset).toHaveBeenCalled()
  })

  it('emits recording input events from scrcpy-forwarded input with throttled uiautomator lookups', async () => {
    const fixtureXml = readFileSync(
      join(process.cwd(), 'test/fixtures/android/uiautomator-fixture.xml'),
      'utf8',
    )
    let uiaCalls = 0
    let clock = 1000
    const recorded: CapturedRecordingInputEvent[] = []
    let recordingActive = false
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        if (args.includes('uiautomator')) {
          uiaCalls += 1
          return { code: 0, stdout: fixtureXml, stderr: '' }
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      lookupThrottleMs: 750,
      now: () => clock,
      isRecordingActive: () => recordingActive,
      onEvent: () => undefined,
      onRecordingInput: (event) => recorded.push(event),
    })

    await ctrl.attach({ id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device' })
    fake.pushVideoMeta(1080, 2400)

    // Touches while NOT recording must not trigger uiautomator dumps or emit events.
    ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.5, ny: 0.25, width: 1080, height: 2400 })
    await new Promise((r) => setTimeout(r, 0))
    expect(uiaCalls).toBe(0)
    expect(recorded).toHaveLength(0)

    recordingActive = true

    // First touch down triggers a uiautomator lookup and enriches the event.
    ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.5, ny: 0.25, width: 1080, height: 2400 })
    // Move and up are ignored for recording events.
    ctrl.sendInput({ type: 'touch', action: 'move', nx: 0.5, ny: 0.26, width: 1080, height: 2400 })
    ctrl.sendInput({ type: 'touch', action: 'up', nx: 0.5, ny: 0.26, width: 1080, height: 2400 })
    await new Promise((r) => setTimeout(r, 0))

    expect(uiaCalls).toBe(1)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      kind: 'click',
      x: 540,
      y: 600,
      viewportWidth: 1080,
      viewportHeight: 2400,
      selector: '#submit_button',
    })

    // Rapid second touch within the throttle window reuses cached tree without another dump.
    clock += 200
    ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.5, ny: 0.25, width: 1080, height: 2400 })
    expect(uiaCalls).toBe(1)
    expect(recorded).toHaveLength(2)

    // After throttle window passes, a new lookup runs.
    clock += 800
    ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.5, ny: 0.25, width: 1080, height: 2400 })
    await new Promise((r) => setTimeout(r, 0))
    expect(uiaCalls).toBe(2)
    expect(recorded).toHaveLength(3)

    // Key down and text emit immediately; key up is ignored.
    ctrl.sendInput({ type: 'key', action: 'down', keyCode: 66 })
    ctrl.sendInput({ type: 'key', action: 'up', keyCode: 66 })
    ctrl.sendInput({ type: 'text', text: 'a' })
    expect(recorded.slice(3)).toEqual([
      { kind: 'key', label: 'Enter', timestampMs: 2000 },
      { kind: 'key', label: 'a', timestampMs: 2000 },
    ])

    ctrl.detach()
  })

  it('still emits click coordinates when uiautomator dump fails during recording', async () => {
    const recorded: CapturedRecordingInputEvent[] = []
    const fake = createFakeBridge({
      execAdb: vi.fn(async (args: string[]) => {
        if (args.includes('uiautomator')) {
          return { code: 1, stdout: '', stderr: 'ERROR: could not get idle state' }
        }
        return { code: 0, stdout: '', stderr: '' }
      }),
    })

    const ctrl = createAndroidStageController({
      bridge: fake.bridge,
      scrcpyServerPath: '/fake/scrcpy-server.jar',
      onEvent: () => undefined,
      onRecordingInput: (event) => recorded.push(event),
    })

    await ctrl.attach({ id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device' })
    fake.pushVideoMeta(1080, 2400)
    ctrl.sendInput({ type: 'touch', action: 'down', nx: 0.25, ny: 0.5, width: 1080, height: 2400 })
    await new Promise((r) => setTimeout(r, 0))

    expect(recorded).toMatchObject([
      { kind: 'click', x: 270, y: 1200, viewportWidth: 1080, viewportHeight: 2400 },
    ])
    ctrl.detach()
  })
})
