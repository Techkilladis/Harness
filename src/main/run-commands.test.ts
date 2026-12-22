import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunCommandEvent } from '../shared/run-commands'
import { createRunCommandManager } from './run-commands'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-runcmd-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('createRunCommandManager', () => {
  it('suggests Run Commands from package.json in the project folder', async () => {
    const folder = makeTempDir()
    writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({ scripts: { dev: 'vite', test: 'vitest', api: 'node api.js' } }),
    )
    const manager = createRunCommandManager({ onEvent: () => undefined })
    expect(await manager.suggest(folder)).toEqual([
      { id: 'web:dev', name: 'dev', command: 'npm run dev', kind: 'web' },
      { id: 'service:api', name: 'api', command: 'npm run api', kind: 'service' },
    ])
  })

  it('starts a command, emits detected URLs, and stops only processes Harness started', async () => {
    const folder = makeTempDir()
    const events: RunCommandEvent[] = []
    const killed: number[] = []
    const manager = createRunCommandManager({
      onEvent: (event) => events.push(event),
      killTree: async (pid) => {
        killed.push(pid)
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        } else {
          try {
            process.kill(pid)
          } catch {
            // already exited
          }
        }
      },
    })

    const cmd = {
      id: 'web:dev',
      name: 'dev',
      command: `node -e "console.log('ready on http://127.0.0.1:4321/'); setInterval(() => {}, 1000)"`,
      kind: 'web' as const,
    }
    const state = await manager.start(folder, cmd)
    expect(state.status).toBe('running')
    expect(typeof state.pid).toBe('number')

    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'url' && e.commandId === 'web:dev' && e.url === 'http://127.0.0.1:4321/')).toBe(
        true,
      )
      expect(
        events.some(
          (e) =>
            e.type === 'log' &&
            e.commandId === 'web:dev' &&
            e.commandName === 'dev' &&
            e.stream === 'stdout' &&
            e.text.includes('ready on http://127.0.0.1:4321/'),
        ),
      ).toBe(true)
    })

    const attached = await manager.attach(folder, 'service:api', 'http://127.0.0.1:9000/')
    expect(attached).toEqual({ id: 'service:api', status: 'attached', url: 'http://127.0.0.1:9000/' })

    await manager.stopAll(folder)

    expect(killed).toEqual([state.pid!])
    const states = manager.getStates(folder)
    expect(states.find((s) => s.id === 'web:dev')?.status).toBe('stopped')
    // Attached apps are left running.
    expect(states.find((s) => s.id === 'service:api')?.status).toBe('attached')
  })

  it('does not kill an attached command when stop is called on it', async () => {
    const folder = makeTempDir()
    const killTree = vi.fn(async () => undefined)
    const manager = createRunCommandManager({ onEvent: () => undefined, killTree })

    await manager.attach(folder, 'web:dev', 'http://127.0.0.1:5173/')
    await manager.stop(folder, 'web:dev')

    expect(killTree).not.toHaveBeenCalled()
    expect(manager.getStates(folder).find((s) => s.id === 'web:dev')?.status).toBe('stopped')
  })
})
