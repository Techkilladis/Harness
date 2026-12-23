// Main-process bridge to the .NET UI Automation sidecar exe (P2.10).
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { Rect } from '../shared/annotations'
import type { CapturedRecordingInputEvent } from '../shared/recording'
import { formatUiaElementLabel, formatUiaSelector, type UiaAncestor, type UiaElementInfo } from '../shared/uia'

export interface UiaElementHitResult {
  element: UiaElementInfo
  windowRect?: Rect
}

export interface UiaHookInputEvent {
  kind: 'click' | 'key'
  x?: number
  y?: number
  viewportWidth?: number
  viewportHeight?: number
  button?: 'left' | 'right'
  key?: string
  element?: UiaElementInfo
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRect(value: unknown): Rect | null {
  if (!isRecord(value)) return null
  const { x, y, width, height } = value
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    typeof height !== 'number' ||
    !Number.isFinite(height)
  ) {
    return null
  }
  return { x, y, width, height }
}

function parseUiaAncestor(value: unknown): UiaAncestor | null {
  if (!isRecord(value)) return null
  if (typeof value.controlType !== 'string' || !value.controlType) return null
  if (typeof value.automationId !== 'string' || typeof value.name !== 'string') return null
  if (value.rect !== undefined) {
    const rect = parseRect(value.rect)
    if (!rect) return null
    return { automationId: value.automationId, controlType: value.controlType, name: value.name, rect }
  }
  return { automationId: value.automationId, controlType: value.controlType, name: value.name }
}

function parseUiaElementInfo(value: unknown): UiaElementInfo | null {
  const base = parseUiaAncestor(value)
  if (!base || !isRecord(value)) return null
  const rect = parseRect(value.rect)
  if (!rect || !Array.isArray(value.ancestorPath)) return null
  const ancestorPath: UiaAncestor[] = []
  for (const item of value.ancestorPath) {
    const parsed = parseUiaAncestor(item)
    if (!parsed) return null
    ancestorPath.push(parsed)
  }
  return {
    automationId: base.automationId,
    controlType: base.controlType,
    name: base.name,
    rect,
    ancestorPath,
  }
}

/** Validates and extracts a sidecar element-from-point JSON response at the trust boundary. */
export function parseUiaElementHitResult(resp: unknown): UiaElementHitResult | null {
  if (!isRecord(resp) || resp.ok !== true) return null
  const element = parseUiaElementInfo(resp.element)
  if (!element) return null
  const windowRect = parseRect(resp.windowRect)
  return {
    element,
    ...(windowRect ? { windowRect } : {}),
  }
}

function isFiniteNonNeg(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** Validates and extracts an async low-level hook input event emitted by the UIA sidecar. */
export function parseUiaInputEvent(msg: unknown): UiaHookInputEvent | null {
  if (!isRecord(msg) || msg.event !== 'input') return null
  if (msg.kind !== 'click' && msg.kind !== 'key') return null

  const viewportWidth =
    isFiniteNonNeg(msg.viewportWidth) && msg.viewportWidth > 0 ? msg.viewportWidth : undefined
  const viewportHeight =
    isFiniteNonNeg(msg.viewportHeight) && msg.viewportHeight > 0 ? msg.viewportHeight : undefined
  const element = msg.element !== undefined && msg.element !== null ? parseUiaElementInfo(msg.element) : null

  if (msg.kind === 'click') {
    if (!isFiniteNonNeg(msg.x) || !isFiniteNonNeg(msg.y)) return null
    const button = msg.button === 'right' ? 'right' : msg.button === 'left' ? 'left' : undefined
    return {
      kind: 'click',
      x: msg.x,
      y: msg.y,
      ...(viewportWidth !== undefined ? { viewportWidth } : {}),
      ...(viewportHeight !== undefined ? { viewportHeight } : {}),
      ...(button ? { button } : {}),
      ...(element ? { element } : {}),
    }
  }

  if (typeof msg.key !== 'string' || !msg.key.trim()) return null
  return {
    kind: 'key',
    key: msg.key,
    ...(viewportWidth !== undefined ? { viewportWidth } : {}),
    ...(viewportHeight !== undefined ? { viewportHeight } : {}),
    ...(element ? { element } : {}),
  }
}

/** Converts a validated UIA hook event into a renderer-ready Recording input event. */
export function toWindowsRecordingInputEvent(event: UiaHookInputEvent): CapturedRecordingInputEvent {
  const selector = event.element ? formatUiaSelector(event.element) : undefined
  let label: string
  if (event.kind === 'click') {
    if (event.element) {
      label = formatUiaElementLabel(event.element)
    } else {
      label = event.button === 'right' ? 'Right click' : 'Click'
    }
  } else {
    const key = event.key ?? 'Key'
    label = selector ? `${key} on ${selector}` : key
  }

  return {
    kind: event.kind,
    label,
    ...(selector ? { selector } : {}),
    ...(typeof event.x === 'number' ? { x: event.x } : {}),
    ...(typeof event.y === 'number' ? { y: event.y } : {}),
    ...(typeof event.viewportWidth === 'number' ? { viewportWidth: event.viewportWidth } : {}),
    ...(typeof event.viewportHeight === 'number' ? { viewportHeight: event.viewportHeight } : {}),
    ...(event.element ? { element: event.element } : {}),
  }
}

export interface UiaSidecar {
  ping(): Promise<boolean>
  elementFromPoint(query: {
    hwnd?: string
    x?: number
    y?: number
    nx?: number
    ny?: number
  }): Promise<UiaElementHitResult | null>
  startHooks(options: { pid: number; hwnd?: string }): Promise<{ ok: boolean; error?: string }>
  stopHooks(): Promise<boolean>
  onInputEvent(listener: (event: UiaHookInputEvent) => void): () => void
  dispose(): void
}

/** Resolves the bundled UIA sidecar (`resources/bin/harness-uia.exe`), env override, or dev build output. */
export function resolveUiaSidecarPath(options: { resourcesPath?: string; cwd?: string } = {}): string | null {
  const override = process.env.HARNESS_UIA_PATH
  if (override && existsSync(override)) return override
  const resourcesPath = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const candidates: string[] = []
  if (resourcesPath) candidates.push(join(resourcesPath, 'bin', 'harness-uia.exe'))
  const cwd = options.cwd ?? process.cwd()
  candidates.push(join(cwd, 'resources', 'bin', 'harness-uia.exe'))
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

/** A newly installed sidecar can take over 3 s to start the first time (3.1 s on a CI runner; 70 ms after that). */
const FIRST_REPLY_TIMEOUT_MS = 10_000

/** Creates a persistent JSON-lines stdio client for `harness-uia.exe`. */
export function createUiaSidecar(
  options: { exePath?: string | null; args?: string[]; timeoutMs?: number } = {},
): UiaSidecar {
  const timeoutMs = options.timeoutMs ?? 3000
  let proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  let nextId = 1
  /** The running sidecar has replied at least once. */
  let started = false
  const pending = new Map<number, (value: Record<string, unknown>) => void>()
  const inputListeners = new Set<(event: UiaHookInputEvent) => void>()

  const resolveExe = () => (options.exePath !== undefined ? options.exePath : resolveUiaSidecarPath())

  const failAllPending = (error: string) => {
    for (const resolver of pending.values()) resolver({ ok: false, error })
    pending.clear()
  }

  const ensureProc = (): ChildProcessByStdio<Writable, Readable, null> | null => {
    if (process.platform !== 'win32') return null
    if (proc && !proc.killed) return proc
    const exe = resolveExe()
    if (!exe) return null
    const child = spawn(exe, options.args ?? [], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    proc = child
    started = false
    // Ignore async EPIPE/EOF errors when the sidecar exits during a write; exit/error handlers fail pending calls.
    child.stdin.on('error', () => {})
    const rl = createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      try {
        const msg: unknown = JSON.parse(line)
        if (!isRecord(msg)) return
        if (msg.event === 'input') {
          const parsed = parseUiaInputEvent(msg)
          if (parsed) {
            for (const listener of inputListeners) listener(parsed)
          }
          return
        }
        const id = typeof msg.id === 'number' ? msg.id : -1
        const resolver = pending.get(id)
        if (resolver) {
          pending.delete(id)
          started = true
          resolver(msg)
        }
      } catch {
        // Ignore malformed stdout lines.
      }
    })
    const onProcEnd = () => {
      failAllPending('uia sidecar exited')
      proc = null
    }
    child.on('error', onProcEnd)
    child.on('exit', onProcEnd)
    return child
  }

  const send = (payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const child = ensureProc()
    if (!child) return Promise.resolve({ ok: false, error: 'uia sidecar unavailable' })
    const id = nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) resolve({ ok: false, error: 'uia sidecar timeout' })
      }, started ? timeoutMs : (options.timeoutMs ?? FIRST_REPLY_TIMEOUT_MS))
      pending.set(id, (msg) => {
        clearTimeout(timer)
        resolve(msg)
      })
      if (child.stdin.destroyed || !child.stdin.writable) {
        clearTimeout(timer)
        pending.delete(id)
        resolve({ ok: false, error: 'uia sidecar stdin closed' })
        return
      }
      try {
        child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`)
      } catch {
        clearTimeout(timer)
        pending.delete(id)
        resolve({ ok: false, error: 'uia sidecar write failed' })
      }
    })
  }

  return {
    async ping() {
      const resp = await send({ cmd: 'ping' })
      return resp.ok === true
    },

    async elementFromPoint(query) {
      const resp = await send({ cmd: 'element-from-point', ...query })
      return parseUiaElementHitResult(resp)
    },

    async startHooks(query) {
      const resp = await send({ cmd: 'start-hooks', ...query })
      if (resp.ok === true) return { ok: true }
      return {
        ok: false,
        error: typeof resp.error === 'string' && resp.error ? resp.error : 'failed to start hooks',
      }
    },

    async stopHooks() {
      if (!proc || proc.killed) return true
      const resp = await send({ cmd: 'stop-hooks' })
      return resp.ok === true
    },

    onInputEvent(listener) {
      inputListeners.add(listener)
      return () => {
        inputListeners.delete(listener)
      }
    },

    dispose() {
      failAllPending('disposed')
      inputListeners.clear()
      if (proc && !proc.killed) proc.kill()
      proc = null
    },
  }
}
