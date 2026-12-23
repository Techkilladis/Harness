// Main-process Android Stage controller (P2.11).
// Manages adb/AVD discovery, headless emulator boot (tracking only Harness-started emulators),
// pinned scrcpy-server push + H.264 video/control sockets, and filtered logcat with crash detection.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  hitTestAndroidUiTree,
  parseUiAutomatorXml,
  type AndroidElementHit,
  type AndroidUiTree,
} from '../shared/android-uia'
import {
  buildAdbReverseArgs,
  buildAdbReverseRemoveArgs,
  enrichAndroidHitWithRn,
} from '../shared/react-native-devtools'
import type { RnDevtoolsHost } from './rn-devtools-host'
import {
  buildHeadlessEmulatorArgs,
  buildScrcpyKeyPacket,
  buildScrcpyTextPacket,
  buildScrcpyTouchPacket,
  detectAndroidCrash,
  mergeAndroidDevices,
  parseAdbDevices,
  parseAvdList,
  parseLogcatLine,
  parseScrcpyVideoFrameHeader,
  projectTouchPoint,
  androidKeyCodeLabel,
  SCRCPY_LOCAL_PORT,
  SCRCPY_REMOTE_PATH,
  SCRCPY_SERVER_VERSION,
  type AndroidDeviceInfo,
  type AndroidInputEvent,
  type AndroidStageEvent,
  type AndroidStageStatus,
  type ScrcpyVideoPacket,
} from '../shared/android-stage'
import type { CapturedRecordingInputEvent } from '../shared/recording'

export const ANDROID_UIA_LOOKUP_THROTTLE_MS = 750

export function resolveScrcpyServerPath(): string {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resources) {
    const packaged = join(resources, 'bin', 'scrcpy-server.jar')
    if (existsSync(packaged)) return packaged
  }
  return join(process.cwd(), 'resources', 'bin', 'scrcpy-server.jar')
}

export interface AndroidLogcatHandle {
  stop(): void
}

export interface AndroidScrcpySession {
  sendControl(packet: Uint8Array): void
  close(): void
}

export interface AndroidBridge {
  execAdb(args: string[]): Promise<{ code: number; stdout: string; stderr: string }>
  listAvds(): Promise<string[]>
  /** Spawns a headless emulator and returns a stop callback; Harness only stops emulators it booted. */
  bootAvdHeadless(avdName: string): { stop(serial?: string): void }
  startScrcpy(
    serial: string,
    serverJarPath: string,
    port: number,
    callbacks: {
      onVideoMeta(width: number, height: number): void
      onVideoPacket(packet: ScrcpyVideoPacket): void
      onClose(reason?: string): void
    },
  ): Promise<AndroidScrcpySession>
  startLogcat(
    serial: string,
    packageName: string | null,
    onLine: (line: string) => void,
  ): AndroidLogcatHandle
}

export interface AndroidStageControllerOptions {
  bridge?: AndroidBridge
  scrcpyServerPath?: string
  port?: number
  rnDevtools?: RnDevtoolsHost
  bootTimeoutMs?: number
  bootPollMs?: number
  lookupThrottleMs?: number
  now?: () => number
  isRecordingActive?: () => boolean
  onEvent(event: AndroidStageEvent): void
  onVideoPacket?(packet: ScrcpyVideoPacket): void
  onRecordingInput?(event: CapturedRecordingInputEvent): void
}

export interface AndroidStageController {
  listDevices(): Promise<AndroidDeviceInfo[]>
  attach(device: AndroidDeviceInfo, options?: { packageName?: string | null }): Promise<void>
  sendInput(event: AndroidInputEvent): boolean
  freeze(): Promise<void>
  elementAt(nx: number, ny: number): Promise<AndroidElementHit | null>
  detach(): void
  getActive(): AndroidDeviceInfo | null
  dispose(): void
}

function runCommand(cmd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('error', (err) => resolve({ code: 1, stdout, stderr: err.message }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

function connectSocket(port: number, retries = 25, delayMs = 200): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    let attempts = 0
    const tryConnect = () => {
      attempts += 1
      const socket = net.connect({ host: '127.0.0.1', port })
      socket.once('connect', () => resolve(socket))
      socket.once('error', (err) => {
        socket.destroy()
        if (attempts >= retries) {
          reject(err)
          return
        }
        setTimeout(tryConnect, delayMs)
      })
    }
    tryConnect()
  })
}

function createSystemAndroidBridge(): AndroidBridge {
  return {
    execAdb: (args) => runCommand('adb', args),

    async listAvds() {
      const res = await runCommand('emulator', ['-list-avds'])
      if (res.code !== 0) return []
      return parseAvdList(res.stdout).map((d) => d.avdName ?? d.label)
    },

    bootAvdHeadless(avdName) {
      const child = spawn('emulator', buildHeadlessEmulatorArgs(avdName), {
        stdio: 'ignore',
        windowsHide: true,
      })
      return {
        stop(serial) {
          if (serial) void runCommand('adb', ['-s', serial, 'emu', 'kill'])
          if (!child.killed) child.kill()
        },
      }
    },

    async startScrcpy(serial, serverJarPath, port, callbacks) {
      const pushRes = await runCommand('adb', ['-s', serial, 'push', serverJarPath, SCRCPY_REMOTE_PATH])
      if (pushRes.code !== 0) {
        throw new Error(pushRes.stderr.trim() || 'Failed to push scrcpy-server.jar')
      }

      const fwdRes = await runCommand('adb', ['-s', serial, 'forward', `tcp:${port}`, 'localabstract:scrcpy'])
      if (fwdRes.code !== 0) {
        throw new Error(fwdRes.stderr.trim() || 'Failed to forward scrcpy socket')
      }

      const serverProc: ChildProcess = spawn(
        'adb',
        [
          '-s',
          serial,
          'shell',
          `CLASSPATH=${SCRCPY_REMOTE_PATH}`,
          'app_process',
          '/',
          'com.genymobile.scrcpy.Server',
          SCRCPY_SERVER_VERSION,
          'tunnel_forward=true',
          'audio=false',
          'control=true',
          'video_codec=h264',
          'send_dummy_byte=true',
          'send_device_meta=true',
          'send_frame_meta=true',
        ],
        { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
      )

      const videoSocket = await connectSocket(port)
      const controlSocket = await connectSocket(port)

      // Parse scrcpy v3 forward video stream: 1 dummy byte + 64-byte device name + 12-byte codec/size meta + packets.
      let buf = Buffer.alloc(0)
      let stage: 'dummy' | 'meta' | 'header' | 'payload' = 'dummy'
      let expectedPayload = 0
      let lastHeader: ReturnType<typeof parseScrcpyVideoFrameHeader> | null = null

      videoSocket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk])
        while (true) {
          if (stage === 'dummy') {
            if (buf.length < 1) break
            buf = buf.subarray(1)
            stage = 'meta'
          } else if (stage === 'meta') {
            // 64-byte device name + 4-byte codec id + 4-byte width + 4-byte height = 76 bytes.
            if (buf.length < 76) break
            const width = buf.readUInt32BE(68)
            const height = buf.readUInt32BE(72)
            buf = buf.subarray(76)
            callbacks.onVideoMeta(width, height)
            stage = 'header'
          } else if (stage === 'header') {
            if (buf.length < 12) break
            lastHeader = parseScrcpyVideoFrameHeader(buf.subarray(0, 12))
            expectedPayload = lastHeader.packetSize
            buf = buf.subarray(12)
            stage = 'payload'
          } else {
            if (buf.length < expectedPayload) break
            const data = new Uint8Array(buf.subarray(0, expectedPayload))
            buf = buf.subarray(expectedPayload)
            if (lastHeader) {
              callbacks.onVideoPacket({
                pts: lastHeader.pts,
                isConfig: lastHeader.isConfig,
                isKeyFrame: lastHeader.isKeyFrame,
                data,
              })
            }
            stage = 'header'
          }
        }
      })

      let closed = false
      const closeOnce = (reason?: string) => {
        if (closed) return
        closed = true
        videoSocket.destroy()
        controlSocket.destroy()
        if (!serverProc.killed) serverProc.kill()
        void runCommand('adb', ['-s', serial, 'forward', '--remove', `tcp:${port}`])
        callbacks.onClose(reason)
      }

      videoSocket.on('error', (err) => closeOnce(err.message))
      videoSocket.on('close', () => closeOnce())
      controlSocket.on('error', () => undefined)
      serverProc.on('exit', () => closeOnce('scrcpy server exited'))

      return {
        sendControl(packet) {
          if (closed || controlSocket.destroyed || !controlSocket.writable) return
          try {
            controlSocket.write(packet)
          } catch {
            // socket closed between check and write
          }
        },
        close() {
          closeOnce()
        },
      }
    },

    startLogcat(serial, packageName, onLine) {
      let stopped = false
      let child: ChildProcess | null = null

      const start = async () => {
        const args = ['-s', serial, 'logcat', '-v', 'brief']
        // shortcut: binds pidof once at attach; upgrade to re-query PID if app starts/restarts later.
        if (packageName) {
          const pidRes = await runCommand('adb', ['-s', serial, 'shell', 'pidof', packageName])
          const pid = pidRes.stdout.trim().split(/\s+/)[0]
          if (pid && /^\d+$/.test(pid)) {
            args.push('--pid', pid)
          }
        }
        if (stopped) return
        child = spawn('adb', args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
        if (!child.stdout) return
        const rl = createInterface({ input: child.stdout })
        rl.on('line', (line) => {
          if (!stopped) onLine(line)
        })
      }

      void start()

      return {
        stop() {
          stopped = true
          if (child && !child.killed) child.kill()
          child = null
        },
      }
    },
  }
}

export function createAndroidStageController(
  options: AndroidStageControllerOptions,
): AndroidStageController {
  const bridge = options.bridge ?? createSystemAndroidBridge()
  const scrcpyServerPath = options.scrcpyServerPath ?? resolveScrcpyServerPath()
  const port = options.port ?? SCRCPY_LOCAL_PORT
  const bootTimeoutMs = options.bootTimeoutMs ?? 60_000
  const bootPollMs = options.bootPollMs ?? 1_000
  const lookupThrottleMs = options.lookupThrottleMs ?? ANDROID_UIA_LOOKUP_THROTTLE_MS
  const now = options.now ?? Date.now

  let active: AndroidDeviceInfo | null = null
  let activeSerial: string | null = null
  let activeReverse: { serial: string; port: number } | null = null
  let status: AndroidStageStatus = 'idle'
  let scrcpy: AndroidScrcpySession | null = null
  let logcat: AndroidLogcatHandle | null = null
  let frozenTree: AndroidUiTree | 'empty' | null = null
  let lastLookupTree: AndroidUiTree | null = null
  let lastLookupAt = 0
  let inFlightDump: Promise<AndroidUiTree | null> | null = null
  let videoSize: { width: number; height: number } | null = null
  const ownedEmulators = new Map<string, { stop(serial?: string): void }>()
  let attachGeneration = 0

  const emitStatus = (
    nextStatus: AndroidStageStatus,
    extra: Partial<Extract<AndroidStageEvent, { type: 'status' }>> = {},
  ) => {
    status = nextStatus
    options.onEvent({ type: 'status', status: nextStatus, ...extra })
  }

  const teardownSession = () => {
    logcat?.stop()
    logcat = null
    scrcpy?.close()
    scrcpy = null
    if (activeReverse) {
      const { serial, port: revPort } = activeReverse
      activeReverse = null
      void bridge.execAdb(buildAdbReverseRemoveArgs(serial, revPort)).catch(() => undefined)
    }
    options.rnDevtools?.reset()
    frozenTree = null
    lastLookupTree = null
    lastLookupAt = 0
    inFlightDump = null
    videoSize = null
    activeSerial = null
  }

  const dumpUiTree = async (opts: { updateFrozen?: boolean } = {}): Promise<AndroidUiTree | null> => {
    const updateFrozen = opts.updateFrozen ?? true
    const serial = activeSerial
    if (!serial) return null
    if (inFlightDump) return inFlightDump
    const gen = attachGeneration
    const job = (async () => {
      const res = await bridge
        .execAdb(['-s', serial, 'exec-out', 'uiautomator', 'dump', '/dev/tty'])
        .catch(() => ({ code: 1, stdout: '', stderr: '' }))
      if (gen !== attachGeneration) return null
      if (res.code !== 0) {
        if (updateFrozen) frozenTree = 'empty'
        return null
      }
      const tree = parseUiAutomatorXml(res.stdout, serial, videoSize)
      if (tree.nodes.length === 0) {
        if (updateFrozen) frozenTree = 'empty'
        return null
      }
      if (updateFrozen) frozenTree = tree
      lastLookupTree = tree
      return tree
    })()
    inFlightDump = job
    try {
      return await job
    } finally {
      if (inFlightDump === job) inFlightDump = null
    }
  }

  const stopOwnedEmulator = (serial: string | null) => {
    if (!serial) return
    const handle = ownedEmulators.get(serial)
    if (!handle) return
    ownedEmulators.delete(serial)
    handle.stop(serial)
  }

  const waitForBootedEmulator = async (
    beforeIds: ReadonlySet<string>,
    gen: number,
  ): Promise<string | null> => {
    const deadline = Date.now() + bootTimeoutMs
    while (Date.now() < deadline && gen === attachGeneration) {
      const res = await bridge.execAdb(['devices', '-l'])
      if (gen !== attachGeneration) return null
      const devices = parseAdbDevices(res.stdout)
      const fresh = devices.find((d) => d.kind === 'emulator' && d.state === 'device' && !beforeIds.has(d.id))
      if (fresh) {
        const boot = await bridge.execAdb(['-s', fresh.id, 'shell', 'getprop', 'sys.boot_completed'])
        if (gen !== attachGeneration) return null
        if (boot.stdout.trim() === '1') return fresh.id
      }
      await new Promise((r) => setTimeout(r, bootPollMs))
    }
    return null
  }

  return {
    async listDevices() {
      const [adbRes, avdNames] = await Promise.all([
        bridge.execAdb(['devices', '-l']).catch(() => ({ code: 1, stdout: '', stderr: '' })),
        bridge.listAvds().catch(() => [] as string[]),
      ])
      const adbDevices = adbRes.code === 0 ? parseAdbDevices(adbRes.stdout) : []
      const avds = parseAvdList(avdNames.join('\n'))
      return mergeAndroidDevices(adbDevices, avds)
    },

    async attach(device, attachOpts) {
      const gen = ++attachGeneration
      teardownSession()
      active = device
      const packageName = attachOpts?.packageName ?? null

      let serial = device.id
      if (device.kind === 'avd') {
        const avdName = device.avdName ?? device.label
        emitStatus('booting', { device })
        const beforeRes = await bridge.execAdb(['devices', '-l']).catch(() => ({ code: 1, stdout: '', stderr: '' }))
        if (gen !== attachGeneration) return
        const beforeIds = new Set(parseAdbDevices(beforeRes.stdout).map((d) => d.id))
        const emulatorHandle = bridge.bootAvdHeadless(avdName)
        const bootedSerial = await waitForBootedEmulator(beforeIds, gen)
        if (gen !== attachGeneration) {
          emulatorHandle.stop()
          return
        }
        if (!bootedSerial) {
          emulatorHandle.stop()
          emitStatus('error', { device, reason: `Timed out booting AVD "${avdName}"` })
          return
        }
        ownedEmulators.set(bootedSerial, emulatorHandle)
        serial = bootedSerial
        active = { ...device, id: serial, kind: 'emulator', state: 'device' }
      }

      activeSerial = serial
      emitStatus('connecting', { device: active })

      // Expose Harness's React Native devtools host (port 8097) to physical devices and emulators.
      if (options.rnDevtools?.isListening()) {
        const rnPort = options.rnDevtools.getPort()
        const revRes = await bridge.execAdb(buildAdbReverseArgs(serial, rnPort)).catch(() => ({ code: 1, stdout: '', stderr: '' }))
        if (gen !== attachGeneration) {
          if (revRes.code === 0) {
            void bridge.execAdb(buildAdbReverseRemoveArgs(serial, rnPort)).catch(() => undefined)
          }
          return
        }
        if (revRes.code === 0) {
          activeReverse = { serial, port: rnPort }
        }
      }

      logcat = bridge.startLogcat(serial, packageName, (line) => {
        if (gen !== attachGeneration) return
        const parsed = parseLogcatLine(line)
        if (parsed) {
          options.onEvent({ type: 'log', level: parsed.level, tag: parsed.tag, text: parsed.text })
        }
        const crash = detectAndroidCrash(line, packageName)
        if (crash) {
          options.onEvent({
            type: 'crash',
            error: crash.summary,
            ...(packageName ? { packageName } : {}),
          })
        }
      })

      try {
        scrcpy = await bridge.startScrcpy(serial, scrcpyServerPath, port, {
          onVideoMeta(videoWidth, videoHeight) {
            if (gen !== attachGeneration) return
            if (videoWidth > 0 && videoHeight > 0) {
              videoSize = { width: videoWidth, height: videoHeight }
            }
            emitStatus('streaming', { device: active ?? device, videoWidth, videoHeight })
          },
          onVideoPacket(packet) {
            if (gen !== attachGeneration) return
            options.onVideoPacket?.(packet)
          },
          onClose(reason) {
            if (gen !== attachGeneration) return
            emitStatus('disconnected', { device: active ?? device, ...(reason ? { reason } : {}) })
          },
        })
        if (gen !== attachGeneration) {
          scrcpy.close()
          scrcpy = null
        }
      } catch (err) {
        if (gen !== attachGeneration) return
        const reason = err instanceof Error ? err.message : String(err)
        emitStatus('error', { device: active ?? device, reason })
      }
    },

    sendInput(event) {
      if (!scrcpy || status !== 'streaming') return false
      const packet =
        event.type === 'touch'
          ? buildScrcpyTouchPacket(event)
          : event.type === 'key'
            ? buildScrcpyKeyPacket(event)
            : buildScrcpyTextPacket(event)
      scrcpy.sendControl(packet)

      const onRecordingInput = options.onRecordingInput
      const recordingActive = options.isRecordingActive ? options.isRecordingActive() : Boolean(onRecordingInput)
      if (onRecordingInput && recordingActive) {
        const timestampMs = now()
        if (event.type === 'touch' && event.action === 'down') {
          const { nx, ny, width, height, x, y } = projectTouchPoint(event)
          const gen = attachGeneration
          const emitTouch = (tree: AndroidUiTree | null) => {
            if (gen !== attachGeneration) return
            const hit = tree ? hitTestAndroidUiTree(tree, nx, ny) : null
            onRecordingInput({
              kind: 'click',
              x,
              y,
              viewportWidth: width,
              viewportHeight: height,
              timestampMs,
              ...(hit ? { selector: hit.selector, androidElement: hit.element } : {}),
            })
          }
          if (lastLookupAt === 0 || timestampMs - lastLookupAt >= lookupThrottleMs) {
            lastLookupAt = timestampMs
            void dumpUiTree({ updateFrozen: false }).then(emitTouch)
          } else {
            emitTouch(lastLookupTree)
          }
        } else if (event.type === 'key' && event.action === 'down') {
          onRecordingInput({ kind: 'key', label: androidKeyCodeLabel(event.keyCode), timestampMs })
        } else if (event.type === 'text') {
          onRecordingInput({ kind: 'key', label: event.text, timestampMs })
        }
      }
      return true
    },

    async freeze() {
      frozenTree = null
      inFlightDump = null
      await dumpUiTree()
    },

    async elementAt(nx, ny) {
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null
      const enrich = (hit: AndroidElementHit | null): AndroidElementHit | null => {
        if (!hit || !options.rnDevtools) return hit
        return enrichAndroidHitWithRn(hit, options.rnDevtools.matchElement(hit.element))
      }
      if (inFlightDump) {
        const pending = await inFlightDump
        if (!pending) return null
        return enrich(hitTestAndroidUiTree(pending, nx, ny))
      }
      if (frozenTree === 'empty') return null
      const tree = frozenTree ?? (await dumpUiTree())
      if (!tree) return null
      return enrich(hitTestAndroidUiTree(tree, nx, ny))
    },

    detach() {
      attachGeneration += 1
      const serial = activeSerial
      teardownSession()
      stopOwnedEmulator(serial)
      active = null
      if (status !== 'idle') emitStatus('idle')
    },

    getActive: () => active,

    dispose() {
      attachGeneration += 1
      teardownSession()
      for (const [serial, handle] of ownedEmulators.entries()) handle.stop(serial)
      ownedEmulators.clear()
      active = null
    },
  }
}
