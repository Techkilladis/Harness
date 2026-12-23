import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUiaSidecar, parseUiaElementHitResult, parseUiaInputEvent, resolveUiaSidecarPath, toWindowsRecordingInputEvent, type UiaHookInputEvent } from './uia-sidecar'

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
    { timeout: 20_000 },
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

  it('validates async UIA hook input events at the trust boundary', () => {
    expect(parseUiaInputEvent(null)).toBeNull()
    expect(parseUiaInputEvent({ event: 'other', kind: 'click', x: 1, y: 2 })).toBeNull()
    expect(parseUiaInputEvent({ event: 'input', kind: 'scroll', x: 1, y: 2 })).toBeNull()
    expect(parseUiaInputEvent({ event: 'input', kind: 'click', x: Number.NaN, y: 2 })).toBeNull()
    expect(parseUiaInputEvent({ event: 'input', kind: 'click', x: -1, y: 2 })).toBeNull()
    expect(parseUiaInputEvent({ event: 'input', kind: 'click', x: 1, y: -2 })).toBeNull()
    expect(parseUiaInputEvent({ event: 'input', kind: 'key', key: '' })).toBeNull()
    expect(
      parseUiaInputEvent({ event: 'input', kind: 'click', x: 0, y: 0, viewportWidth: 0, viewportHeight: -10 }),
    ).toEqual({ kind: 'click', x: 0, y: 0 })

    const clickWithBadEl = parseUiaInputEvent({
      event: 'input',
      kind: 'click',
      button: 'left',
      x: 42,
      y: 84,
      viewportWidth: 800,
      viewportHeight: 600,
      element: { bad: true },
    })
    expect(clickWithBadEl).toEqual({
      kind: 'click',
      button: 'left',
      x: 42,
      y: 84,
      viewportWidth: 800,
      viewportHeight: 600,
    })

    const validClick = parseUiaInputEvent({
      event: 'input',
      kind: 'click',
      button: 'right',
      x: 15,
      y: 25,
      viewportWidth: 640,
      viewportHeight: 480,
      element: {
        automationId: 'SaveBtn',
        controlType: 'Button',
        name: 'Save',
        rect: { x: 10, y: 20, width: 60, height: 24 },
        ancestorPath: [],
      },
    })
    expect(validClick?.element?.automationId).toBe('SaveBtn')
    expect(validClick?.button).toBe('right')

    const validKey = parseUiaInputEvent({
      event: 'input',
      kind: 'key',
      key: 'Ctrl+S',
      viewportWidth: 640,
      viewportHeight: 480,
      element: null,
    })
    expect(validKey).toEqual({
      kind: 'key',
      key: 'Ctrl+S',
      viewportWidth: 640,
      viewportHeight: 480,
    })
  })

  it.skipIf(process.platform !== 'win32')(
    'routes async hook input events separately from id-matched responses and reports hook start failures',
    async () => {
      const dir = makeTemp()
      const scriptPath = join(dir, 'fake-uia.cjs')
      writeFileSync(
        scriptPath,
        `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.cmd === 'ping') {
    process.stdout.write(JSON.stringify({ id: msg.id, ok: true, version: '1' }) + '\\n');
  } else if (msg.cmd === 'start-hooks') {
    if (msg.pid === 999999) {
      process.stdout.write(JSON.stringify({ id: msg.id, ok: false, error: 'hook install failed' }) + '\\n');
      return;
    }
    process.stdout.write(JSON.stringify({ id: msg.id, ok: true }) + '\\n');
    process.stdout.write(JSON.stringify({ event: 'input', kind: 'click', x: 'bad' }) + '\\n');
    process.stdout.write(JSON.stringify({ event: 'input', kind: 'click', x: -5, y: 10 }) + '\\n');
    process.stdout.write(JSON.stringify({
      event: 'input',
      kind: 'click',
      button: 'left',
      x: 55,
      y: 77,
      viewportWidth: 500,
      viewportHeight: 400,
      element: {
        automationId: 'RunBtn',
        controlType: 'Button',
        name: 'Run',
        rect: { x: 40, y: 60, width: 60, height: 30 },
        ancestorPath: [{ automationId: 'MainWin', controlType: 'Window', name: 'App' }]
      }
    }) + '\\n');
    process.stdout.write(JSON.stringify({
      event: 'input',
      kind: 'key',
      key: 'Ctrl+S',
      viewportWidth: 500,
      viewportHeight: 400,
      element: null
    }) + '\\n');
  } else if (msg.cmd === 'stop-hooks') {
    process.stdout.write(JSON.stringify({ id: msg.id, ok: true }) + '\\n');
  }
});
`,
      )

      const sidecar = createUiaSidecar({ exePath: process.execPath, args: [scriptPath], timeoutMs: 1000 })
      const received: UiaHookInputEvent[] = []
      const unsub = sidecar.onInputEvent((ev) => received.push(ev))
      try {
        expect(await sidecar.startHooks({ pid: 999999, hwnd: '0x123' })).toEqual({
          ok: false,
          error: 'hook install failed',
        })
        expect(await sidecar.startHooks({ pid: 1234, hwnd: '0x123' })).toEqual({ ok: true })
        expect(await sidecar.ping()).toBe(true)
        expect(received).toHaveLength(2)
        expect(received[0]?.kind).toBe('click')
        expect(received[0]?.element?.automationId).toBe('RunBtn')
        expect(received[1]).toEqual({ kind: 'key', key: 'Ctrl+S', viewportWidth: 500, viewportHeight: 400 })
        // Pause and resume cycle.
        expect(await sidecar.stopHooks()).toBe(true)
        expect(await sidecar.startHooks({ pid: 1234, hwnd: '0x123' })).toEqual({ ok: true })
        expect(await sidecar.stopHooks()).toBe(true)
      } finally {
        unsub()
        sidecar.dispose()
      }
    },
  )

  it.skipIf(process.platform !== 'win32' || !existsSync(join(process.cwd(), 'resources', 'bin', 'harness-uia.exe')))(
    'starts, pauses/resumes, and stops low-level hooks cleanly on resources/bin/harness-uia.exe',
    { timeout: 20_000 },
    async () => {
      const sidecar = createUiaSidecar()
      try {
        expect(await sidecar.ping()).toBe(true)
        const invalid = await sidecar.startHooks({ pid: 0 })
        expect(invalid.ok).toBe(false)
        // Start -> pause (stopHooks) -> resume (startHooks) -> stop (stopHooks).
        expect(await sidecar.startHooks({ pid: process.pid })).toEqual({ ok: true })
        expect(await sidecar.stopHooks()).toBe(true)
        expect(await sidecar.startHooks({ pid: process.pid })).toEqual({ ok: true })
        expect(await sidecar.stopHooks()).toBe(true)
        expect(await sidecar.ping()).toBe(true)
      } finally {
        sidecar.dispose()
      }
    },
  )

  it('waits for a slow first start, as after a fresh install', { timeout: 10_000 }, async () => {
    // Replies later than the 3 s that later calls get.
    const script = "setTimeout(() => console.log(JSON.stringify({ id: 1, ok: true })), 3200); process.stdin.resume()"
    const sidecar = createUiaSidecar({ exePath: process.execPath, args: ['-e', script] })
    try {
      expect(await sidecar.ping()).toBe(true)
    } finally {
      sidecar.dispose()
    }
  })

  it('converts UIA hook input events into CapturedRecordingInputEvent with label and selector', () => {
    const clickEv = toWindowsRecordingInputEvent({
      kind: 'click',
      button: 'left',
      x: 40,
      y: 60,
      viewportWidth: 480,
      viewportHeight: 360,
      element: {
        automationId: 'SaveBtn',
        controlType: 'Button',
        name: 'Save',
        rect: { x: 20, y: 40, width: 60, height: 30 },
        ancestorPath: [{ automationId: 'MainWin', controlType: 'Window', name: 'App' }],
      },
    })
    expect(clickEv).toEqual({
      kind: 'click',
      label: 'Save (Button)',
      selector: '#SaveBtn',
      x: 40,
      y: 60,
      viewportWidth: 480,
      viewportHeight: 360,
      element: {
        automationId: 'SaveBtn',
        controlType: 'Button',
        name: 'Save',
        rect: { x: 20, y: 40, width: 60, height: 30 },
        ancestorPath: [{ automationId: 'MainWin', controlType: 'Window', name: 'App' }],
      },
    })

    const keyEv = toWindowsRecordingInputEvent({
      kind: 'key',
      key: 'Ctrl+S',
      viewportWidth: 480,
      viewportHeight: 360,
      element: {
        automationId: 'NameBox',
        controlType: 'Edit',
        name: 'Name',
        rect: { x: 10, y: 10, width: 100, height: 24 },
        ancestorPath: [],
      },
    })
    expect(keyEv).toMatchObject({
      kind: 'key',
      label: 'Ctrl+S on #NameBox',
      selector: '#NameBox',
      viewportWidth: 480,
      viewportHeight: 360,
    })
  })

  it('swallows async stdin EPIPE/EOF errors when the sidecar exits during a write', async () => {
    const dir = makeTemp()
    const exitScript = join(dir, 'exit-now.cjs')
    writeFileSync(exitScript, 'process.exit(0);\n')
    const sidecar = createUiaSidecar({ exePath: process.execPath, args: [exitScript], timeoutMs: 200 })
    try {
      const results = await Promise.all([sidecar.ping(), sidecar.ping(), sidecar.ping()])
      expect(results).toEqual([false, false, false])
    } finally {
      sidecar.dispose()
    }
  })
})
