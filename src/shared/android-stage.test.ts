import { describe, expect, it } from 'vitest'
import {
  androidTargetUrl,
  buildHeadlessEmulatorArgs,
  buildScrcpyKeyPacket,
  buildScrcpyTextPacket,
  buildScrcpyTouchPacket,
  decideAndroidRestartAction,
  detectAndroidCrash,
  extractAndroidPackageName,
  findRestartableAndroidCommand,
  mapBrowserKeyToAndroidKeyCode,
  mergeAndroidDevices,
  normalizeSavedAndroidTarget,
  parseAdbDevices,
  parseAvdList,
  parseLogcatLine,
  parseScrcpyVideoFrameHeader,
  suggestAndroidRunCommands,
} from './android-stage'

describe('android-stage helpers', () => {
  it('parses adb devices -l output for physical devices and emulators', () => {
    const out = [
      '* daemon started successfully',
      'List of devices attached',
      'emulator-5554          device product:sdk_gphone64_x86_64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
      'R5CR1234567            device usb:1-1 product:o1sxxx model:SM_G991B device:o1s transport_id:2',
      'ZX1G222222             unauthorized transport_id:3',
      'OFFLINE001             offline',
    ].join('\n')

    expect(parseAdbDevices(out)).toEqual([
      { id: 'emulator-5554', kind: 'emulator', label: 'sdk gphone64 x86 64', state: 'device', model: 'sdk gphone64 x86 64' },
      { id: 'R5CR1234567', kind: 'device', label: 'SM G991B', state: 'device', model: 'SM G991B' },
      { id: 'ZX1G222222', kind: 'device', label: 'ZX1G222222', state: 'unauthorized' },
      { id: 'OFFLINE001', kind: 'device', label: 'OFFLINE001', state: 'offline' },
    ])
  })

  it('parses emulator -list-avds output and merges with adb devices', () => {
    const avds = parseAvdList('INFO | ignored\nPixel_8_API_35\nMedium_Phone\nWARNING | ignored\n')
    expect(avds).toEqual([
      { id: 'avd:Pixel_8_API_35', kind: 'avd', label: 'Pixel_8_API_35', state: 'avd', avdName: 'Pixel_8_API_35' },
      { id: 'avd:Medium_Phone', kind: 'avd', label: 'Medium_Phone', state: 'avd', avdName: 'Medium_Phone' },
    ])

    const adb = [{ id: 'emulator-5554', kind: 'emulator' as const, label: 'Pixel', state: 'device' as const }]
    const merged = mergeAndroidDevices(adb, avds, new Set(['Pixel_8_API_35']))
    expect(merged.map((d) => d.id)).toEqual(['emulator-5554', 'avd:Medium_Phone'])
  })

  it('builds headless emulator boot arguments with -no-window', () => {
    expect(buildHeadlessEmulatorArgs('Pixel_8_API_35')).toEqual([
      '-avd',
      'Pixel_8_API_35',
      '-no-window',
      '-no-audio',
      '-no-boot-anim',
    ])
  })

  it('suggests Gradle Run Commands from build.gradle paths', () => {
    expect(suggestAndroidRunCommands(['android/app/build.gradle'], 'win32')).toEqual([
      {
        id: 'android:android',
        name: 'Android (android)',
        command: 'cd "android" && gradlew.bat installDebug',
        kind: 'android',
      },
    ])
    expect(suggestAndroidRunCommands(['build.gradle.kts', 'app/build.gradle.kts'], 'linux')).toEqual([
      {
        id: 'android:.',
        name: 'Android',
        command: './gradlew installDebug',
        kind: 'android',
      },
    ])
  })

  it('extracts applicationId from Groovy and Kotlin Gradle files', () => {
    expect(extractAndroidPackageName('applicationId "com.harness.fixture"')).toBe('com.harness.fixture')
    expect(extractAndroidPackageName('applicationId = "com.example.app"')).toBe('com.example.app')
    expect(extractAndroidPackageName('namespace "com.no.app.id"')).toBeNull()
  })

  it('parses logcat brief and threadtime lines', () => {
    expect(parseLogcatLine('--------- beginning of main')).toBeNull()
    expect(parseLogcatLine('E/AndroidRuntime( 1234): FATAL EXCEPTION: main')).toEqual({
      level: 'error',
      tag: 'AndroidRuntime',
      text: 'FATAL EXCEPTION: main',
    })
    expect(parseLogcatLine('W/ReactNativeJS(567): Slow render')).toEqual({
      level: 'warn',
      tag: 'ReactNativeJS',
      text: 'Slow render',
    })
    expect(parseLogcatLine('12-22 22:00:00.123  100  200 I ActivityManager: Displayed com.harness.fixture/.MainActivity')).toEqual({
      level: 'info',
      tag: 'ActivityManager',
      text: 'Displayed com.harness.fixture/.MainActivity',
    })
  })

  it('detects FATAL EXCEPTION and package-filtered ANR lines', () => {
    expect(detectAndroidCrash('E/AndroidRuntime(123): FATAL EXCEPTION: main', 'com.harness.fixture')).toEqual({
      kind: 'fatal',
      summary: 'FATAL EXCEPTION: main',
    })
    expect(
      detectAndroidCrash('E/ActivityManager(500): ANR in com.harness.fixture (com.harness.fixture/.MainActivity)', 'com.harness.fixture'),
    ).toEqual({
      kind: 'anr',
      summary: 'ANR in com.harness.fixture (com.harness.fixture/.MainActivity)',
    })
    expect(detectAndroidCrash('E/ActivityManager(500): ANR in com.other.app', 'com.harness.fixture')).toBeNull()
  })

  it('normalizes SavedAndroidTarget', () => {
    expect(normalizeSavedAndroidTarget({ deviceId: 'emulator-5554', kind: 'emulator', packageName: 'com.harness.fixture' })).toEqual({
      deviceId: 'emulator-5554',
      kind: 'emulator',
      packageName: 'com.harness.fixture',
    })
    expect(normalizeSavedAndroidTarget({ deviceId: '', kind: 'device' })).toBeNull()
    expect(normalizeSavedAndroidTarget({ deviceId: 'x', kind: 'invalid' })).toBeNull()
  })

  it('encodes scrcpy v3 touch, key, and text control packets', () => {
    const touch = buildScrcpyTouchPacket({
      type: 'touch',
      action: 'down',
      nx: 0.5,
      ny: 0.25,
      width: 1080,
      height: 2400,
    })
    expect(touch.byteLength).toBe(32)
    const tv = new DataView(touch.buffer)
    expect(tv.getUint8(0)).toBe(2)
    expect(tv.getUint8(1)).toBe(0)
    expect(tv.getInt32(10, false)).toBe(540)
    expect(tv.getInt32(14, false)).toBe(600)
    expect(tv.getUint16(18, false)).toBe(1080)
    expect(tv.getUint16(20, false)).toBe(2400)
    expect(tv.getUint16(22, false)).toBe(0xffff)
    expect(tv.getUint32(24, false)).toBe(1)

    const move = buildScrcpyTouchPacket({
      type: 'touch',
      action: 'move',
      nx: 0.5,
      ny: 0.5,
      width: 1080,
      height: 2400,
    })
    const mv = new DataView(move.buffer)
    expect(mv.getUint8(1)).toBe(2)
    expect(mv.getUint32(24, false)).toBe(0)
    expect(mv.getUint32(28, false)).toBe(1)

    const key = buildScrcpyKeyPacket({ type: 'key', action: 'up', keyCode: mapBrowserKeyToAndroidKeyCode('Enter')! })
    expect(key.byteLength).toBe(14)
    const kv = new DataView(key.buffer)
    expect(kv.getUint8(0)).toBe(0)
    expect(kv.getUint8(1)).toBe(1)
    expect(kv.getInt32(2, false)).toBe(66)

    const text = buildScrcpyTextPacket({ type: 'text', text: 'hi' })
    expect(text.byteLength).toBe(7)
    expect(text[0]).toBe(1)
    expect(new DataView(text.buffer).getUint32(1, false)).toBe(2)
    expect(String.fromCharCode(text[5]!, text[6]!)).toBe('hi')
  })

  it('parses 12-byte scrcpy v3 video frame headers', () => {
    const buf = new ArrayBuffer(12)
    const view = new DataView(buf)
    // Set keyframe bit (bit 62) + pts = 1234
    view.setBigUint64(0, (1n << 62n) | 1234n, false)
    view.setUint32(8, 4096, false)
    expect(parseScrcpyVideoFrameHeader(new Uint8Array(buf))).toEqual({
      pts: 1234n,
      packetSize: 4096,
      isConfig: false,
      isKeyFrame: true,
    })

    view.setBigUint64(0, 1n << 63n, false)
    view.setUint32(8, 32, false)
    expect(parseScrcpyVideoFrameHeader(new Uint8Array(buf))).toEqual({
      pts: 0n,
      packetSize: 32,
      isConfig: true,
      isKeyFrame: false,
    })

    expect(() => parseScrcpyVideoFrameHeader(new Uint8Array(4))).toThrow(RangeError)
  })

  it('formats android target URLs and decides restart action for live Android Run Commands', () => {
    expect(androidTargetUrl({ id: 'emulator-5554', label: 'Pixel 8' })).toBe('android://emulator-5554')
    expect(androidTargetUrl({ id: 'avd:Medium Phone', label: 'Medium Phone' })).toBe('android://avd%3AMedium%20Phone')

    const commands = [
      { id: 'web:dev', name: 'Web', command: 'npm run dev', kind: 'web' as const },
      { id: 'android:app', name: 'Android', command: './gradlew installDebug', kind: 'android' as const },
    ]
    expect(findRestartableAndroidCommand(commands, { 'android:app': { status: 'stopped' } }, 'android:app')).toBeNull()
    expect(decideAndroidRestartAction(commands, { 'android:app': { status: 'stopped' } }, 'android:app', false)).toBe('none')

    const running = { 'android:app': { status: 'running' } }
    expect(findRestartableAndroidCommand(commands, running, 'android:app')?.id).toBe('android:app')
    expect(decideAndroidRestartAction(commands, running, 'android:app', false)).toBe('notify')
    expect(decideAndroidRestartAction(commands, running, 'android:app', true)).toBe('restart')

    const attached = { 'android:app': { status: 'attached' } }
    expect(findRestartableAndroidCommand(commands, attached, null)?.id).toBe('android:app')
    expect(decideAndroidRestartAction(commands, attached, null, false)).toBe('notify')
  })
})
