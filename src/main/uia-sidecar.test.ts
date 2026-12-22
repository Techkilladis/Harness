import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUiaSidecar, parseUiaElementHitResult, resolveUiaSidecarPath } from './uia-sidecar'

const tempDirs: string[] = []
function makeTemp(): string {
  const dir = join(tmpdir(), `harness-uia-test-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  mkdirSync(dir, { recursive: true })
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  delete process.env.HARNESS_UIA_PATH
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('UIA sidecar path resolution and bridge', () => {
  it('prefers resourcesPath/bin/harness-uia.exe for packaged builds and falls back to cwd/resources/bin', () => {
    const resDir = makeTemp()
    const binDir = join(resDir, 'bin')
    mkdirSync(binDir, { recursive: true })
    const packagedExe = join(binDir, 'harness-uia.exe')
    writeFileSync(packagedExe, '')

    expect(resolveUiaSidecarPath({ resourcesPath: resDir, cwd: makeTemp() })).toBe(packagedExe)
    expect(resolveUiaSidecarPath({ resourcesPath: makeTemp(), cwd: makeTemp() })).toBeNull()
  })

  it('handles missing sidecar executable gracefully', async () => {
    const sidecar = createUiaSidecar({ exePath: null })
    expect(await sidecar.ping()).toBe(false)
    expect(await sidecar.elementFromPoint({ x: 10, y: 10 })).toBeNull()
    sidecar.dispose()
  })

  it('rejects malformed or incomplete sidecar responses at the trust boundary', async () => {
    expect(parseUiaElementHitResult(null)).toBeNull()
    expect(parseUiaElementHitResult({ ok: false, element: {} })).toBeNull()
    expect(parseUiaElementHitResult({ ok: true, element: { automationId: '', controlType: '', name: '', rect: { x: 0, y: 0, width: 10, height: 10 }, ancestorPath: [] } })).toBeNull()
    expect(parseUiaElementHitResult({ ok: true, element: { automationId: '', controlType: 'Button', name: 'Ok', rect: { x: 0, y: 0, width: Number.NaN, height: 10 }, ancestorPath: [] } })).toBeNull()
    expect(parseUiaElementHitResult({ ok: true, element: { automationId: '', controlType: 'Button', name: 'Ok', rect: { x: 0, y: 0, width: 10, height: 10 }, ancestorPath: 'bad' } })).toBeNull()
    expect(parseUiaElementHitResult({ ok: true, element: { automationId: '', controlType: 'Button', name: 'Ok', rect: { x: 0, y: 0, width: 10, height: 10 }, ancestorPath: [{ automationId: '', controlType: 'Window', name: 'W', rect: { x: 'bad' } }] } })).toBeNull()

    const valid = parseUiaElementHitResult({
      ok: true,
      element: {
        automationId: 'SaveBtn',
        controlType: 'Button',
        name: 'Save',
        rect: { x: 10, y: 20, width: 80, height: 30 },
        ancestorPath: [{ automationId: 'MainWin', controlType: 'Window', name: 'Main', rect: { x: 0, y: 0, width: 400, height: 300 } }],
      },
      windowRect: { x: 'ignored' },
    })
    expect(valid?.element.controlType).toBe('Button')
    expect(valid?.windowRect).toBeUndefined()

    // Non-JSON stdout from a non-sidecar process triggers timeout and resolves safely.
    const badProc = createUiaSidecar({ exePath: process.execPath, timeoutMs: 80 })
    try {
      expect(await badProc.ping()).toBe(false)
      expect(await badProc.elementFromPoint({ x: 0, y: 0 })).toBeNull()
    } finally {
      badProc.dispose()
    }
  })

  it.skipIf(process.platform !== 'win32' || !existsSync(join(process.cwd(), 'resources', 'bin', 'harness-uia.exe')))(
    'pings and queries elementFromPoint({ x: 0, y: 0 }) against resources/bin/harness-uia.exe',
    async () => {
      const sidecar = createUiaSidecar()
      try {
        expect(await sidecar.ping()).toBe(true)
        const hit = await sidecar.elementFromPoint({ x: 0, y: 0 })
        expect(hit).not.toBeNull()
        expect(hit?.element.controlType).toBeTruthy()
        expect(Array.isArray(hit?.element.ancestorPath)).toBe(true)
        expect(hit?.element.rect.width).toBeGreaterThanOrEqual(0)
      } finally {
        sidecar.dispose()
      }
    },
  )

  it.skipIf(
    process.platform !== 'win32' ||
      !existsSync(join(process.cwd(), 'release', 'win-unpacked', 'resources', 'bin', 'harness-uia.exe')),
  )('pings and queries release/win-unpacked/resources/bin/harness-uia.exe when packaged', async () => {
    const exePath = join(process.cwd(), 'release', 'win-unpacked', 'resources', 'bin', 'harness-uia.exe')
    const sidecar = createUiaSidecar({ exePath })
    try {
      expect(await sidecar.ping()).toBe(true)
      const hit = await sidecar.elementFromPoint({ x: 0, y: 0 })
      expect(hit).not.toBeNull()
      expect(hit?.element.controlType).toBeTruthy()
    } finally {
      sidecar.dispose()
    }
  })
})
