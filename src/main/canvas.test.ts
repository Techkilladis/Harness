import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CANVAS_POINTER_LINE } from '../shared/canvas'
import {
  addCanvasPointerToInstructionFiles,
  ensureCanvasReadme,
  findInstructionFilesMissingPointer,
  getCanvasMimeType,
  listCanvasFrames,
  resolveCanvasAsset,
  updateBoardPositions,
} from './canvas'

function makeProject(): string {
  return mkdtempSync(join(tmpdir(), 'harness-canvas-'))
}

describe('listCanvasFrames', () => {
  it('returns empty list when design/ does not exist', () => {
    expect(listCanvasFrames(makeProject())).toEqual([])
  })

  it('lists HTML frames with parsed widths, default 1440, tokens flag, and auto-placement', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'tokens.css'), ':root { --brand: #111; }')
    writeFileSync(join(design, 'home.html'), '<meta name="harness:frame" content="width=1440"><h1>Home</h1>')
    writeFileSync(join(design, 'mobile-login.html'), '<meta name="harness:frame" content="width=390"><h1>Login</h1>')
    writeFileSync(join(design, 'pricing.html'), '<h1>Pricing</h1>')
    writeFileSync(join(design, 'README.md'), '# Design')

    const frames = listCanvasFrames(root)
    expect(frames.map((f) => f.name)).toEqual(['home.html', 'mobile-login.html', 'pricing.html'])
    expect(frames.map((f) => f.width)).toEqual([1440, 390, 1440])
    expect(frames.every((f) => f.hasTokensCss)).toBe(true)
    expect(frames[0]!.x).toBe(0)
    expect(frames[1]!.x).toBeGreaterThan(1440)
  })

  it('reads existing positions from design/board.json', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'home.html'), '<h1>Home</h1>')
    writeFileSync(join(design, 'about.html'), '<meta name="harness:frame" content="width=800"><h1>About</h1>')
    writeFileSync(join(design, 'board.json'), JSON.stringify({ positions: { 'home.html': { x: 200, y: 120 } } }))

    const frames = listCanvasFrames(root)
    const home = frames.find((f) => f.name === 'home.html')!
    const about = frames.find((f) => f.name === 'about.html')!
    expect({ x: home.x, y: home.y }).toEqual({ x: 200, y: 120 })
    expect(about.x).toBeGreaterThan(200 + 1440)
  })

  it('includes tokens.css mtime in frame version so editing shared tokens reloads frames', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    const tokensPath = join(design, 'tokens.css')
    writeFileSync(tokensPath, ':root { --brand: #111; }')
    writeFileSync(join(design, 'home.html'), '<h1>Home</h1>')

    const before = listCanvasFrames(root)[0]!.version
    const future = new Date(before + 10_000)
    utimesSync(tokensPath, future, future)

    const after = listCanvasFrames(root)[0]!.version
    expect(after).toBeGreaterThan(before)
  })
})

describe('resolveCanvasAsset', () => {
  it('resolves frames and relative assets inside design/ only', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'home.html'), '<h1>Home</h1>')
    writeFileSync(join(design, 'tokens.css'), ':root {}')
    writeFileSync(join(root, 'secret.txt'), 'nope')

    const frame = resolveCanvasAsset(root, '/home.html')
    expect(frame?.isFrame).toBe(true)
    expect(frame?.frameName).toBe('home.html')

    const css = resolveCanvasAsset(root, '/tokens.css')
    expect(css?.isFrame).toBe(false)

    expect(resolveCanvasAsset(root, '/../secret.txt')).toBeNull()
    expect(resolveCanvasAsset(root, '/%2e%2e/secret.txt')).toBeNull()
    expect(resolveCanvasAsset(root, '/missing.html')).toBeNull()
  })

  it('rejects symlinks that escape design/', () => {
    const root = makeProject()
    const design = join(root, 'design')
    const outside = join(root, 'outside')
    mkdirSync(design)
    mkdirSync(outside)
    const secretFile = join(outside, 'secret.html')
    writeFileSync(secretFile, '<h1>Secret</h1>')
    const linkDir = join(design, 'escape')
    symlinkSync(outside, linkDir, 'junction')

    expect(resolveCanvasAsset(root, '/escape/secret.html')).toBeNull()
  })

  it('maps common asset extensions to MIME types', () => {
    expect(getCanvasMimeType('tokens.css')).toContain('text/css')
    expect(getCanvasMimeType('home.html')).toContain('text/html')
    expect(getCanvasMimeType('logo.svg')).toBe('image/svg+xml')
    expect(getCanvasMimeType('app.js')).toContain('javascript')
  })
})

describe('README and instruction file pointer line', () => {
  it('creates design/README.md only once', () => {
    const root = makeProject()
    expect(ensureCanvasReadme(root)).toBe(true)
    expect(readFileSync(join(root, 'design', 'README.md'), 'utf8')).toContain('harness:frame')
    expect(ensureCanvasReadme(root)).toBe(false)
  })

  it('detects existing AGENTS/CLAUDE/GEMINI.md missing the pointer and appends idempotently', () => {
    const root = makeProject()
    writeFileSync(join(root, 'AGENTS.md'), '# Agents\n')
    writeFileSync(join(root, 'CLAUDE.md'), `# Claude\n\n${CANVAS_POINTER_LINE}\n`)

    expect(findInstructionFilesMissingPointer(root)).toEqual(['AGENTS.md'])

    const updated = addCanvasPointerToInstructionFiles(root, ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'evil.md'])
    expect(updated).toEqual(['AGENTS.md'])
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain(CANVAS_POINTER_LINE)
    expect(findInstructionFilesMissingPointer(root)).toEqual([])

    // Running again must not duplicate the pointer line.
    expect(addCanvasPointerToInstructionFiles(root, ['AGENTS.md'])).toEqual([])
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8')
    expect(agents.split(CANVAS_POINTER_LINE).length - 1).toBe(1)
  })
})

describe('updateBoardPositions', () => {
  it('creates design/ and writes rounded integer positions to board.json', () => {
    const root = makeProject()
    const written = updateBoardPositions(root, { 'home.html': { x: 100.6, y: -0.2 } })
    const boardPath = join(root, 'design', 'board.json')
    const raw = readFileSync(boardPath, 'utf8')
    expect(raw).toBe(written)
    expect(JSON.parse(raw)).toEqual({
      positions: { 'home.html': { x: 101, y: 0 } },
    })
  })

  it('preserves unknown top-level keys and untouched frame positions', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(
      join(design, 'board.json'),
      JSON.stringify({
        notes: 'keep me',
        positions: { 'home.html': { x: 10, y: 20 }, 'about.html': { x: 500, y: 40 } },
      }),
    )

    updateBoardPositions(root, { 'home.html': { x: 250, y: 80 } })
    expect(JSON.parse(readFileSync(join(design, 'board.json'), 'utf8'))).toEqual({
      notes: 'keep me',
      positions: { 'home.html': { x: 250, y: 80 }, 'about.html': { x: 500, y: 40 } },
    })
  })

  it('recovers from invalid JSON and skips non-finite coordinates', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'board.json'), '{not valid json')

    updateBoardPositions(root, {
      'home.html': { x: 42, y: 24 },
      'bad.html': { x: Number.NaN, y: 10 },
    })
    expect(JSON.parse(readFileSync(join(design, 'board.json'), 'utf8'))).toEqual({
      positions: { 'home.html': { x: 42, y: 24 } },
    })
  })
})
