// Main-process bridge to the .NET UI Automation sidecar exe (P2.10).
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { Rect } from '../shared/annotations'
import type { UiaElementInfo } from '../shared/uia'

export interface UiaElementHitResult {
  element: UiaElementInfo
  windowRect?: Rect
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

/** Creates a persistent JSON-lines stdio client for `harness-uia.exe`. */
export function createUiaSidecar(options: { exePath?: string | null; timeoutMs?: number } = {}): UiaSidecar {
  const timeoutMs = options.timeoutMs ?? 3000
  let proc: ChildProcessByStdio<Writable, Readable, null> | null = null
  let nextId = 1
  const pending = new Map<number, (value: Record<string, unknown>) => void>()

  const resolveExe = () => (options.exePath !== undefined ? options.exePath : resolveUiaSidecarPath())

  const ensureProc = (): ChildProcessByStdio<Writable, Readable, null> | null => {
    if (process.platform !== 'win32') return null
    if (proc && !proc.killed) return proc
    const exe = resolveExe()
    if (!exe) return null
    const child = spawn(exe, [], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    })
    proc = child
    const rl = createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>
        const id = typeof msg.id === 'number' ? msg.id : -1
        const resolver = pending.get(id)
        if (resolver) {
          pending.delete(id)
          resolver(msg)
        }
      } catch {
        // Ignore malformed stdout lines.
      }
    })
    const clearPending = () => {
      for (const resolver of pending.values()) resolver({ ok: false, error: 'uia sidecar exited' })
      pending.clear()
      proc = null
    }
    child.on('error', clearPending)
    child.on('exit', clearPending)
    return child
  }

  const send = (payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const child = ensureProc()
    if (!child) return Promise.resolve({ ok: false, error: 'uia sidecar unavailable' })
    const id = nextId++
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) resolve({ ok: false, error: 'uia sidecar timeout' })
      }, timeoutMs)
      pending.set(id, (msg) => {
        clearTimeout(timer)
        resolve(msg)
      })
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
      if (!resp.ok || !resp.element || typeof resp.element !== 'object') return null
      return {
        element: resp.element as UiaElementInfo,
        ...(resp.windowRect && typeof resp.windowRect === 'object'
          ? { windowRect: resp.windowRect as Rect }
          : {}),
      }
    },

    dispose() {
      for (const resolver of pending.values()) resolver({ ok: false, error: 'disposed' })
      pending.clear()
      if (proc && !proc.killed) proc.kill()
      proc = null
    },
  }
}
