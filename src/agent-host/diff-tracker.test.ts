import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createTurnDiffTracker } from './diff-tracker'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-diff-test-'))
  tempDirs.push(dir)
  return dir
}

function initGitRepo(dir: string): void {
  execFileSync('git', ['-C', dir, 'init'])
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@example.com'])
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'Test'])
  writeFileSync(join(dir, 'hello.txt'), 'line 1\nline 2\n', 'utf8')
  execFileSync('git', ['-C', dir, 'add', 'hello.txt'])
  execFileSync('git', ['-C', dir, 'commit', '-m', 'init'])
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('createTurnDiffTracker', () => {
  it('captures modified and new files via hidden git refs without touching branch, index or working tree', async () => {
    const repo = makeTempDir()
    initGitRepo(repo)
    const headBefore = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const indexPath = join(repo, '.git', 'index')
    const indexBefore = readFileSync(indexPath)

    const tracker = createTurnDiffTracker(repo, 'panel-1')
    await tracker.beginTurn()

    // Simulate both an edit and a shell command creating a new file.
    writeFileSync(join(repo, 'hello.txt'), 'line 1\nline two\nline 3\n', 'utf8')
    writeFileSync(join(repo, 'created.txt'), 'hello from shell\n', 'utf8')

    const result = await tracker.endTurn('turn-1')
    expect(result).not.toBeNull()
    expect(result!.source).toBe('git')
    expect(result!.files.map((f) => f.path).sort()).toEqual(['created.txt', 'hello.txt'])

    const hello = result!.files.find((f) => f.path === 'hello.txt')!
    expect(hello.added).toBe(2)
    expect(hello.deleted).toBe(1)
    expect(hello.patch).toContain('-line 2')
    expect(hello.patch).toContain('+line two')

    const created = result!.files.find((f) => f.path === 'created.txt')!
    expect(created.added).toBe(1)
    expect(created.deleted).toBe(0)
    expect(created.patch).toContain('+hello from shell')

    // User's HEAD, index, and working tree must be untouched by snapshots.
    const headAfter = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const indexAfter = readFileSync(indexPath)
    expect(headAfter).toBe(headBefore)
    expect(Buffer.compare(indexAfter, indexBefore)).toBe(0)
    expect(readFileSync(join(repo, 'hello.txt'), 'utf8')).toBe('line 1\nline two\nline 3\n')
    expect(readFileSync(join(repo, 'created.txt'), 'utf8')).toBe('hello from shell\n')

    // Hidden refs exist under refs/harness/.
    const refs = execFileSync('git', ['-C', repo, 'for-each-ref', 'refs/harness/'], { encoding: 'utf8' })
    expect(refs).toContain('refs/harness/panel-1/turn-1-before')
    expect(refs).toContain('refs/harness/panel-1/turn-1-after')
  }, 20_000)

  it('returns null when nothing changed in a git repo', async () => {
    const repo = makeTempDir()
    initGitRepo(repo)

    const tracker = createTurnDiffTracker(repo, 'panel-1')
    await tracker.beginTurn()
    const result = await tracker.endTurn('turn-1')
    expect(result).toBeNull()
  })

  it('falls back to edit tool calls outside a git repository', async () => {
    const dir = makeTempDir()
    const tracker = createTurnDiffTracker(dir, 'panel-1')
    await tracker.beginTurn()
    tracker.recordToolEdit('tc-1', 'notes.txt', { content: 'first\nsecond\n' })
    tracker.completeToolEdit('tc-1', false)
    tracker.recordToolEdit('tc-2', 'app.ts', { old_string: 'const a = 1', new_string: 'const a = 2' })
    tracker.completeToolEdit('tc-2', false)

    const result = await tracker.endTurn('turn-1')
    expect(result).not.toBeNull()
    expect(result!.source).toBe('tools')
    expect(result!.files.map((f) => f.path)).toEqual(['notes.txt', 'app.ts'])

    const app = result!.files.find((f) => f.path === 'app.ts')!
    expect(app.added).toBe(1)
    expect(app.deleted).toBe(1)
    expect(app.patch).toContain('-const a = 1')
    expect(app.patch).toContain('+const a = 2')
  })

  it('handles Antigravity PascalCase Content/Path and overwrites outside a git repository', async () => {
    const dir = makeTempDir()
    const filePath = join(dir, 'suriya.txt')
    const tracker = createTurnDiffTracker(dir, 'panel-1')

    // Turn 1: create file
    await tracker.beginTurn()
    tracker.recordToolEdit('tc-1', 'suriya.txt', { Content: 'hello world', Path: filePath })
    writeFileSync(filePath, 'hello world', 'utf8')
    tracker.completeToolEdit('tc-1', false)

    const turn1 = await tracker.endTurn('turn-1')
    expect(turn1).not.toBeNull()
    expect(turn1!.files[0]!.added).toBe(1)
    expect(turn1!.files[0]!.deleted).toBe(0)
    expect(turn1!.files[0]!.patch).toContain('+hello world')

    // Turn 2: overwrite existing file
    await tracker.beginTurn()
    const next = 'def fib(n):\n    return n\n'
    tracker.recordToolEdit('tc-2', 'suriya.txt', { Content: next, Overwrite: true, Path: filePath })
    writeFileSync(filePath, next, 'utf8')
    tracker.completeToolEdit('tc-2', false)

    const turn2 = await tracker.endTurn('turn-2')
    expect(turn2).not.toBeNull()
    expect(turn2!.files[0]!.added).toBe(2)
    expect(turn2!.files[0]!.deleted).toBe(1)
    expect(turn2!.files[0]!.patch).toContain('-hello world')
    expect(turn2!.files[0]!.patch).toContain('+def fib(n):')
  })

  it('ignores denied or failed edit tool calls outside a git repository', async () => {
    const dir = makeTempDir()
    const tracker = createTurnDiffTracker(dir, 'panel-1')
    await tracker.beginTurn()
    tracker.recordToolEdit('tc-1', 'suriya.txt', { Content: 'nope' })
    tracker.completeToolEdit('tc-1', true)

    const result = await tracker.endTurn('turn-1')
    expect(result).toBeNull()
  })

  it('handles Antigravity Content fallback when the file is not on disk (replayed transcripts)', async () => {
    const dir = makeTempDir()
    const tracker = createTurnDiffTracker(dir, 'panel-1')
    await tracker.beginTurn()
    tracker.recordToolEdit('tc-1', 'suriya.txt', { Content: 'hello world' })
    tracker.completeToolEdit('tc-1', false)

    const result = await tracker.endTurn('turn-1')
    expect(result).not.toBeNull()
    expect(result!.files[0]!.added).toBe(1)
    expect(result!.files[0]!.deleted).toBe(0)
    expect(result!.files[0]!.patch).toContain('+hello world')
  })
})
