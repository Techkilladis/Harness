import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStageWatcher, shouldIgnoreWatchPath } from './stage-watcher'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('shouldIgnoreWatchPath', () => {
  it('ignores VCS, dependency, build and hidden harness directories', () => {
    expect(shouldIgnoreWatchPath('.git/index')).toBe(true)
    expect(shouldIgnoreWatchPath('node_modules/pkg/index.js')).toBe(true)
    expect(shouldIgnoreWatchPath('web\\dist\\app.js')).toBe(true)
    expect(shouldIgnoreWatchPath('.harness/tmp/frame.png')).toBe(true)
    expect(shouldIgnoreWatchPath('__pycache__/app.cpython-312.pyc')).toBe(true)
    expect(shouldIgnoreWatchPath('')).toBe(true)
    expect(shouldIgnoreWatchPath(null)).toBe(true)
  })

  it('allows normal source files', () => {
    expect(shouldIgnoreWatchPath('static/style.css')).toBe(false)
    expect(shouldIgnoreWatchPath('templates/login.html')).toBe(false)
    expect(shouldIgnoreWatchPath('src/App.tsx')).toBe(false)
  })
})

describe('createStageWatcher', () => {
  it('debounces rapid file changes into a single callback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-watch-'))
    tempDirs.push(dir)
    const onChange = vi.fn()
    const watcher = createStageWatcher(onChange, 80)
    watcher.watch(dir)

    writeFileSync(join(dir, 'a.css'), 'body { color: red; }')
    writeFileSync(join(dir, 'b.css'), 'body { color: yellow; }')
    await new Promise((resolve) => setTimeout(resolve, 250))

    watcher.close()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('ignores changes inside .git and node_modules', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-watch-'))
    tempDirs.push(dir)
    mkdirSync(join(dir, '.git'))
    mkdirSync(join(dir, 'node_modules'))
    const onChange = vi.fn()
    const watcher = createStageWatcher(onChange, 50)
    watcher.watch(dir)

    writeFileSync(join(dir, '.git', 'index'), 'data')
    writeFileSync(join(dir, 'node_modules', 'dep.js'), 'export {}')
    await new Promise((resolve) => setTimeout(resolve, 180))

    watcher.close()
    expect(onChange).not.toHaveBeenCalled()
  })
})
