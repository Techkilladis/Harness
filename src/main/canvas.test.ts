import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CANVAS_POINTER_LINE } from '../shared/canvas'
import {
  addCanvasPointerToInstructionFiles,
  deleteCanvasFrame,
  duplicateCanvasFrame,
  ensureCanvasReadme,
  findInstructionFilesMissingPointer,
  getCanvasMimeType,
  listCanvasFrames,
  renameCanvasFrame,
  resolveCanvasAsset,
  setCanvasFrameWidth,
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
    updateBoardPositions(root, { 'home.html': { x: 100.6, y: -0.2 } })
    const raw = readFileSync(join(root, 'design', 'board.json'), 'utf8')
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

describe('frame management file operations', () => {
  it('duplicates a frame with incrementing -copy names', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'home.html'), '<meta name="harness:frame" content="width=390"><h1>Home</h1>')

    const first = duplicateCanvasFrame(root, 'home.html')
    expect(first.status).toBe('ok')
    if (first.status !== 'ok') return
    expect(first.name).toBe('home-copy.html')
    expect(first.file).toBe('design/home-copy.html')
    expect(readFileSync(join(design, 'home-copy.html'), 'utf8')).toBe(readFileSync(join(design, 'home.html'), 'utf8'))

    const second = duplicateCanvasFrame(root, 'home.html')
    expect(second.status).toBe('ok')
    if (second.status !== 'ok') return
    expect(second.name).toBe('home-copy-2.html')
    expect(second.frames.map((f) => f.name)).toEqual(['home-copy-2.html', 'home-copy.html', 'home.html'])
  })

  it('renames a frame on disk, moves its board.json position, and rejects collisions or invalid names', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'home.html'), '<h1>Home</h1>')
    writeFileSync(join(design, 'other.html'), '<h1>Other</h1>')
    writeFileSync(join(design, 'board.json'), JSON.stringify({ keep: true, positions: { 'home.html': { x: 100, y: 40 } } }))

    expect(renameCanvasFrame(root, 'home.html', '../escape.html').status).toBe('error')
    expect(renameCanvasFrame(root, 'home.html', 'OTHER.html').status).toBe('error')

    const renamed = renameCanvasFrame(root, 'home.html', 'landing')
    expect(renamed.status).toBe('ok')
    if (renamed.status !== 'ok') return
    expect(renamed.name).toBe('landing.html')
    expect(renamed.file).toBe('design/landing.html')
    expect(readFileSync(join(design, 'landing.html'), 'utf8')).toBe('<h1>Home</h1>')
    expect(JSON.parse(readFileSync(join(design, 'board.json'), 'utf8'))).toEqual({
      keep: true,
      positions: { 'landing.html': { x: 100, y: 40 } },
    })
  })

  it('deletes a frame via trashItem and removes its board.json position', async () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    const homePath = join(design, 'home.html')
    writeFileSync(homePath, '<h1>Home</h1>')
    writeFileSync(join(design, 'board.json'), JSON.stringify({ positions: { 'home.html': { x: 10, y: 20 } } }))

    const trashed: string[] = []
    const res = await deleteCanvasFrame(root, 'home.html', async (targetPath) => {
      trashed.push(targetPath)
    })
    expect(res.status).toBe('ok')
    expect(trashed).toHaveLength(1)
    expect(trashed[0]!.toLowerCase()).toContain('home.html')
    expect(JSON.parse(readFileSync(join(design, 'board.json'), 'utf8'))).toEqual({ positions: {} })

    const failed = await deleteCanvasFrame(root, 'home.html', async () => {
      throw new Error('Recycle Bin unavailable')
    })
    expect(failed.status).toBe('error')
    if (failed.status === 'error') expect(failed.message).toContain('Recycle Bin unavailable')
  })

  it('sets frame width inside the file and rejects out-of-range widths', () => {
    const root = makeProject()
    const design = join(root, 'design')
    mkdirSync(design)
    writeFileSync(join(design, 'home.html'), '<html><head><meta name="harness:frame" content="width=1440"></head><body>Hi</body></html>')

    expect(setCanvasFrameWidth(root, 'home.html', 20).status).toBe('error')
    expect(setCanvasFrameWidth(root, 'home.html', 20000).status).toBe('error')

    const res = setCanvasFrameWidth(root, 'home.html', 390)
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') return
    expect(res.frames.find((f) => f.name === 'home.html')?.width).toBe(390)
    expect(readFileSync(join(design, 'home.html'), 'utf8')).toContain('content="width=390"')
  })
})
