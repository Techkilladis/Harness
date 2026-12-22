import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUiaSidecar, resolveUiaSidecarPath } from './uia-sidecar'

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

  it.skipIf(process.platform !== 'win32' || !existsSync(join(process.cwd(), 'resources', 'bin', 'harness-uia.exe')))(
    'pings the compiled resources/bin/harness-uia.exe sidecar',
    async () => {
      const sidecar = createUiaSidecar()
      try {
        expect(await sidecar.ping()).toBe(true)
      } finally {
        sidecar.dispose()
      }
    },
  )
})
