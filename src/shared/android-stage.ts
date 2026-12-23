// Pure types, parsers, and scrcpy v3 protocol helpers for the Android Stage (P2.11).
import type { ConsoleLogLevel } from './console'
import type { RunCommand } from './run-commands'

export const SCRCPY_SERVER_VERSION = '3.1'
export const SCRCPY_REMOTE_PATH = '/data/local/tmp/scrcpy-server.jar'
export const SCRCPY_LOCAL_PORT = 27183

export type AndroidDeviceKind = 'device' | 'emulator' | 'avd'
export type AndroidDeviceState = 'device' | 'offline' | 'unauthorized' | 'avd'

export interface AndroidDeviceInfo {
  id: string
  kind: AndroidDeviceKind
  label: string
  state: AndroidDeviceState
  model?: string
  avdName?: string
}

export interface SavedAndroidTarget {
  deviceId: string
  kind: AndroidDeviceKind
  avdName?: string
  packageName?: string
}

export type AndroidStageStatus = 'idle' | 'booting' | 'connecting' | 'streaming' | 'error' | 'disconnected'

export type AndroidStageEvent =
  | {
      type: 'status'
      status: AndroidStageStatus
      device?: AndroidDeviceInfo
      reason?: string
      videoWidth?: number
      videoHeight?: number
    }
  | {
      type: 'log'
      level: ConsoleLogLevel
      tag: string
      text: string
    }
  | {
      type: 'crash'
      error: string
      packageName?: string
    }

export type AndroidInputEvent =
  | {
      type: 'touch'
      action: 'down' | 'move' | 'up'
      nx: number
      ny: number
      width: number
      height: number
    }
  | {
      type: 'key'
      action: 'down' | 'up'
      keyCode: number
    }
  | {
      type: 'text'
      text: string
    }

export interface ScrcpyVideoPacket {
  pts: bigint
  isConfig: boolean
  isKeyFrame: boolean
  data: Uint8Array
}

// Android KeyEvent constants (subset for interactive Stage forwarding).
const KEY_MAP: Record<string, number> = {
  Backspace: 67,
  Tab: 61,
  Enter: 66,
  Escape: 111,
  Space: 62,
  ' ': 62,
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Delete: 112,
  Home: 122,
  End: 123,
  PageUp: 92,
  PageDown: 93,
}

const LOGCAT_BRIEF_RE = /^([VDIWEFA])\/([^(\r\n]+?)\(\s*\d+\):\s?(.*)$/
const LOGCAT_THREADTIME_RE = /^\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s+\d+\s+([VDIWEFA])\s+([^:\r\n]+?)\s*:\s?(.*)$/
const FATAL_RE = /FATAL EXCEPTION:\s*(.+)/i
const ANR_RE = /ANR in\s+([^\s(]+)(?:\s*\(([^)]*)\))?/i

/** Parses `adb devices -l` output into device/emulator entries. */
export function parseAdbDevices(output: string): AndroidDeviceInfo[] {
  const devices: AndroidDeviceInfo[] = []
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('List of devices') || line.startsWith('* daemon')) continue
    const parts = line.split(/\s+/)
    const id = parts[0]
    const rawState = parts[1]
    if (!id || !rawState) continue
    if (rawState !== 'device' && rawState !== 'offline' && rawState !== 'unauthorized') continue
    const isEmulator = id.startsWith('emulator-')
    const modelPart = parts.find((p) => p.startsWith('model:'))
    const model = modelPart ? modelPart.slice('model:'.length).replace(/_/g, ' ') : undefined
    const label = model || id
    devices.push({
      id,
      kind: isEmulator ? 'emulator' : 'device',
      label,
      state: rawState,
      ...(model ? { model } : {}),
    })
  }
  return devices
}

/** Parses `emulator -list-avds` output into AVD entries. */
export function parseAvdList(output: string): AndroidDeviceInfo[] {
  const avds: AndroidDeviceInfo[] = []
  for (const raw of output.split(/\r?\n/)) {
    const name = raw.trim()
    if (!name || name.startsWith('INFO') || name.startsWith('WARNING')) continue
    avds.push({
      id: `avd:${name}`,
      kind: 'avd',
      label: name,
      state: 'avd',
      avdName: name,
    })
  }
  return avds
}

/** Combines live adb devices with installed AVDs, omitting AVDs already booted as emulators. */
export function mergeAndroidDevices(
  adbDevices: readonly AndroidDeviceInfo[],
  avds: readonly AndroidDeviceInfo[],
  runningAvdNames: ReadonlySet<string> = new Set(),
): AndroidDeviceInfo[] {
  const activeNames = new Set(runningAvdNames)
  for (const dev of adbDevices) {
    if (dev.avdName) activeNames.add(dev.avdName)
  }
  return [...adbDevices, ...avds.filter((avd) => !activeNames.has(avd.avdName ?? avd.label))]
}

/** Arguments to boot an installed AVD headlessly (no emulator window). */
export function buildHeadlessEmulatorArgs(avdName: string): string[] {
  return ['-avd', avdName, '-no-window', '-no-audio', '-no-boot-anim']
}

/** Suggests Gradle Run Commands (`kind: 'android'`) from discovered build.gradle(.kts) paths. */
export function suggestAndroidRunCommands(gradlePaths: readonly string[], platform: string = 'win32'): RunCommand[] {
  const wrapper = platform === 'win32' ? 'gradlew.bat' : './gradlew'
  const seen = new Set<string>()
  const commands: RunCommand[] = []
  for (const relPath of gradlePaths) {
    const normalized = relPath.replace(/\\/g, '/')
    const dir = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/')) : ''
    // Prefer android/ or app/ Gradle root; skip nested app/build.gradle if android/build.gradle exists.
    const isAndroidApp = /(?:^|\/)android\/app\/build\.gradle(?:\.kts)?$/i.test(normalized)
    const isApp = /^app\/build\.gradle(?:\.kts)?$/i.test(normalized)
    const isRoot = /^build\.gradle(?:\.kts)?$/i.test(normalized)
    const isAndroidRoot = /^android\/build\.gradle(?:\.kts)?$/i.test(normalized)
    if (!isAndroidApp && !isApp && !isRoot && !isAndroidRoot) continue
    const projectDir = isAndroidApp ? 'android' : isApp ? '' : dir
    const key = projectDir || '.'
    if (seen.has(key)) continue
    seen.add(key)
    const label = projectDir ? `Android (${projectDir})` : 'Android'
    const cmd = projectDir ? `cd "${projectDir}" && ${wrapper} installDebug` : `${wrapper} installDebug`
    commands.push({
      id: `android:${key}`,
      name: label,
      command: cmd,
      kind: 'android',
    })
  }
  return commands
}

/** Extracts `applicationId` from a build.gradle or build.gradle.kts file. */
export function extractAndroidPackageName(gradleContent: string): string | null {
  const match = gradleContent.match(/\bapplicationId\s*(?:=|\s)\s*["']([^"']+)["']/)
  return match?.[1]?.trim() || null
}

function logcatLevelFromChar(ch: string): ConsoleLogLevel {
  if (ch === 'E' || ch === 'F' || ch === 'A') return 'error'
  if (ch === 'W') return 'warn'
  return 'info'
}

/** Parses one line of `adb logcat -v brief` or `-v threadtime`. */
export function parseLogcatLine(line: string): { level: ConsoleLogLevel; tag: string; text: string } | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('--------- beginning of')) return null
  const match = trimmed.match(LOGCAT_BRIEF_RE) ?? trimmed.match(LOGCAT_THREADTIME_RE)
  if (!match) return null
  return {
    level: logcatLevelFromChar(match[1]!),
    tag: match[2]!.trim(),
    text: match[3]!.trim(),
  }
}

/** Detects Android FATAL EXCEPTION or ANR crash lines, optionally scoped to `packageName`. */
export function detectAndroidCrash(
  line: string,
  packageName?: string | null,
): { kind: 'fatal' | 'anr'; summary: string } | null {
  const fatal = line.match(FATAL_RE)
  if (fatal) {
    return { kind: 'fatal', summary: `FATAL EXCEPTION: ${fatal[1]!.trim()}` }
  }
  const anr = line.match(ANR_RE)
  if (anr) {
    const target = anr[1]!.trim()
    if (packageName && target !== packageName && !target.startsWith(`${packageName}:`)) return null
    const detail = anr[2]?.trim()
    return { kind: 'anr', summary: `ANR in ${target}${detail ? ` (${detail})` : ''}` }
  }
  return null
}

export function normalizeSavedAndroidTarget(value: unknown): SavedAndroidTarget | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Partial<SavedAndroidTarget>
  if (typeof data.deviceId !== 'string' || !data.deviceId) return null
  if (data.kind !== 'device' && data.kind !== 'emulator' && data.kind !== 'avd') return null
  return {
    deviceId: data.deviceId,
    kind: data.kind,
    ...(typeof data.avdName === 'string' && data.avdName ? { avdName: data.avdName } : {}),
    ...(typeof data.packageName === 'string' && data.packageName ? { packageName: data.packageName } : {}),
  }
}

export function mapBrowserKeyToAndroidKeyCode(key: string): number | null {
  return KEY_MAP[key] ?? null
}

const REVERSE_KEY_MAP = Object.fromEntries(
  Object.entries(KEY_MAP)
    .filter(([k]) => k !== ' ')
    .map(([k, code]) => [code, k]),
) as Record<number, string>

export function androidKeyCodeLabel(keyCode: number): string {
  return REVERSE_KEY_MAP[keyCode] ?? `keyCode ${keyCode}`
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

/** Projects a normalized scrcpy touch event into clamped integer device pixel coordinates. */
export function projectTouchPoint(event: Extract<AndroidInputEvent, { type: 'touch' }>): {
  nx: number
  ny: number
  width: number
  height: number
  x: number
  y: number
} {
  const width = Math.max(1, Math.round(event.width))
  const height = Math.max(1, Math.round(event.height))
  const nx = clamp01(event.nx)
  const ny = clamp01(event.ny)
  return {
    nx,
    ny,
    width,
    height,
    x: Math.round(nx * width),
    y: Math.round(ny * height),
  }
}

/** Encodes a scrcpy v3 INJECT_TOUCH_EVENT (type 2, 32 bytes big-endian). */
export function buildScrcpyTouchPacket(event: Extract<AndroidInputEvent, { type: 'touch' }>): Uint8Array {
  const buf = new ArrayBuffer(32)
  const view = new DataView(buf)
  const actionByte = event.action === 'down' ? 0 : event.action === 'up' ? 1 : 2
  const { width, height, x, y } = projectTouchPoint(event)
  const pressure = event.action === 'up' ? 0 : 0xffff

  view.setUint8(0, 2) // SC_CONTROL_MSG_TYPE_INJECT_TOUCH_EVENT
  view.setUint8(1, actionByte)
  view.setBigInt64(2, -1n, false) // POINTER_ID_MOUSE
  view.setInt32(10, x, false)
  view.setInt32(14, y, false)
  view.setUint16(18, width, false)
  view.setUint16(20, height, false)
  view.setUint16(22, pressure, false)
  // AMOTION_EVENT_BUTTON_PRIMARY only on press/release; move carries actionButton = 0.
  view.setUint32(24, event.action === 'move' ? 0 : 1, false)
  view.setUint32(28, event.action === 'up' ? 0 : 1, false)
  return new Uint8Array(buf)
}

/** Encodes a scrcpy v3 INJECT_KEYCODE (type 0, 14 bytes big-endian). */
export function buildScrcpyKeyPacket(event: Extract<AndroidInputEvent, { type: 'key' }>): Uint8Array {
  const buf = new ArrayBuffer(14)
  const view = new DataView(buf)
  view.setUint8(0, 0) // SC_CONTROL_MSG_TYPE_INJECT_KEYCODE
  view.setUint8(1, event.action === 'down' ? 0 : 1)
  view.setInt32(2, event.keyCode, false)
  view.setInt32(6, 0, false) // repeat
  view.setInt32(10, 0, false) // metastate
  return new Uint8Array(buf)
}

/** Encodes a scrcpy v3 INJECT_TEXT (type 1, 5 + UTF-8 byte length). */
export function buildScrcpyTextPacket(event: Extract<AndroidInputEvent, { type: 'text' }>): Uint8Array {
  const textBytes = new TextEncoder().encode(event.text)
  const out = new Uint8Array(5 + textBytes.length)
  const view = new DataView(out.buffer)
  view.setUint8(0, 1) // SC_CONTROL_MSG_TYPE_INJECT_TEXT
  view.setUint32(1, textBytes.length, false)
  out.set(textBytes, 5)
  return out
}

/** Parses the 12-byte scrcpy v3 video packet header (8-byte pts/flags + 4-byte size). */
export function parseScrcpyVideoFrameHeader(header: Uint8Array): {
  pts: bigint
  packetSize: number
  isConfig: boolean
  isKeyFrame: boolean
} {
  if (header.length < 12) {
    throw new RangeError(`Expected 12-byte scrcpy video header, got ${header.length}`)
  }
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  const ptsAndFlags = view.getBigUint64(0, false)
  const isConfig = (ptsAndFlags & (1n << 63n)) !== 0n
  const isKeyFrame = (ptsAndFlags & (1n << 62n)) !== 0n
  const pts = ptsAndFlags & ((1n << 62n) - 1n)
  const packetSize = view.getUint32(8, false)
  return { pts, packetSize, isConfig, isKeyFrame }
}

export function androidTargetUrl(device: Pick<AndroidDeviceInfo, 'id' | 'label'>): string {
  const name = device.id.trim() || device.label.trim() || 'android'
  return `android://${encodeURIComponent(name)}`
}

export type AndroidRestartAction = 'none' | 'notify' | 'restart'

export function findRestartableAndroidCommand(
  commands: readonly RunCommand[],
  states: Record<string, { status: string } | undefined>,
  activeTargetId: string | null,
): RunCommand | null {
  const isLive = (cmd: RunCommand) => {
    const status = states[cmd.id]?.status
    return status === 'running' || status === 'attached'
  }
  const active = activeTargetId
    ? commands.find((cmd) => cmd.id === activeTargetId && cmd.kind === 'android' && isLive(cmd))
    : undefined
  return active ?? commands.find((cmd) => cmd.kind === 'android' && isLive(cmd)) ?? null
}

export function decideAndroidRestartAction(
  commands: readonly RunCommand[],
  states: Record<string, { status: string } | undefined>,
  activeTargetId: string | null,
  autoRestart: boolean | undefined,
): AndroidRestartAction {
  if (!findRestartableAndroidCommand(commands, states, activeTargetId)) return 'none'
  return autoRestart ? 'restart' : 'notify'
}
