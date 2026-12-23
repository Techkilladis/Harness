// Main-process helpers for the Design Canvas: frame listing, safe asset resolution, README/pointer setup, and watching.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import {
  autoPlaceFrames,
  CANVAS_POINTER_LINE,
  MAX_FRAME_WIDTH,
  MIN_FRAME_WIDTH,
  parseDesignTokens,
  parseFrameWidth,
  patchFrameWidth,
  roundPosition,
  sanitizeFrameName,
  type CanvasFrame,
  type DesignToken,
  type FrameOpResult,
  type FramePosition,
} from '../shared/canvas'

export const DESIGN_DIR_NAME = 'design'
export const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'] as const

export const DESIGN_README_CONTENT = `# Design Frames

This folder holds standalone HTML design frames rendered on the Harness Canvas.

- Each \`*.html\` file in this folder is a Frame (no build step required).
- Declare a Frame's width with \`<meta name="harness:frame" content="width=390">\` (defaults to \`1440\`). Height fits the content automatically.
- Link shared CSS custom properties from \`tokens.css\`: \`<link rel="stylesheet" href="tokens.css">\`.
- Frame positions live in \`board.json\` and are committed alongside the Frames.
`

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

export function getCanvasMimeType(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function sanitizePositions(value: unknown): Record<string, FramePosition> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, FramePosition> = {}
  for (const [name, pos] of Object.entries(value as Record<string, unknown>)) {
    const p = pos as Partial<FramePosition> | null
    if (p && typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      out[name] = { x: p.x, y: p.y }
    }
  }
  return out
}

function readBoardFile(designDir: string): Record<string, unknown> {
  const boardPath = join(designDir, 'board.json')
  if (!existsSync(boardPath)) return {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(boardPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Recover cleanly from malformed board.json
  }
  return {}
}

function readBoardPositions(designDir: string): Record<string, FramePosition> {
  return sanitizePositions(readBoardFile(designDir).positions)
}

/** Merges rounded frame positions into `<project>/design/board.json`, preserving unknown top-level keys. */
export function updateBoardPositions(projectFolder: string, updates: Record<string, FramePosition>): void {
  const designDir = join(projectFolder, DESIGN_DIR_NAME)
  mkdirSync(designDir, { recursive: true })
  const base = readBoardFile(designDir)
  const positions = sanitizePositions(base.positions)
  for (const [name, pos] of Object.entries(sanitizePositions(updates))) {
    positions[name] = roundPosition(pos)
  }
  writeBoardPositions(designDir, base, positions)
}

function writeBoardPositions(designDir: string, base: Record<string, unknown>, positions: Record<string, FramePosition>): void {
  writeFileSync(join(designDir, 'board.json'), `${JSON.stringify({ ...base, positions }, null, 2)}\n`, 'utf8')
}

function mutateBoardPosition(designDir: string, mutate: (positions: Record<string, FramePosition>) => boolean): void {
  const base = readBoardFile(designDir)
  const positions = sanitizePositions(base.positions)
  if (mutate(positions)) writeBoardPositions(designDir, base, positions)
}

function formatFsError(action: string, name: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return `Failed to ${action} "${name}": ${message}`
}

function resolveTopLevelFrame(projectFolder: string, frameName: string): { designDir: string; path: string; name: string } | null {
  const asset = resolveCanvasAsset(projectFolder, `/${encodeURIComponent(frameName)}`)
  if (!asset || !asset.isFrame || !asset.frameName) return null
  return { designDir: join(projectFolder, DESIGN_DIR_NAME), path: asset.path, name: asset.frameName }
}

/** Duplicates a Frame `.html` file inside `<project>/design/` under a unique `*-copy.html` name. */
export function duplicateCanvasFrame(projectFolder: string, frameName: string): FrameOpResult {
  const source = resolveTopLevelFrame(projectFolder, frameName)
  if (!source) return { status: 'error', message: `Frame "${frameName}" not found in design/.` }
  const stem = source.name.replace(/\.html$/i, '')
  let candidate = `${stem}-copy.html`
  let index = 2
  while (existsSync(join(source.designDir, candidate))) {
    candidate = `${stem}-copy-${index}.html`
    index += 1
  }
  try {
    writeFileSync(join(source.designDir, candidate), readFileSync(source.path))
  } catch (error) {
    return { status: 'error', message: formatFsError('duplicate', source.name, error) }
  }
  return {
    status: 'ok',
    name: candidate,
    file: `${DESIGN_DIR_NAME}/${candidate}`,
    frames: listCanvasFrames(projectFolder),
  }
}

/** Renames a Frame `.html` file inside `<project>/design/` and moves its `board.json` position entry. */
export function renameCanvasFrame(projectFolder: string, frameName: string, rawNewName: string): FrameOpResult {
  const source = resolveTopLevelFrame(projectFolder, frameName)
  if (!source) return { status: 'error', message: `Frame "${frameName}" not found in design/.` }
  const nextName = sanitizeFrameName(rawNewName)
  if (!nextName) return { status: 'error', message: `Invalid Frame name "${rawNewName}".` }
  if (nextName === source.name) {
    return {
      status: 'ok',
      name: source.name,
      file: `${DESIGN_DIR_NAME}/${source.name}`,
      frames: listCanvasFrames(projectFolder),
    }
  }
  const sameInsensitive = nextName.toLowerCase() === source.name.toLowerCase()
  const destPath = join(source.designDir, nextName)
  if (!sameInsensitive) {
    const existing = readdirSync(source.designDir).some((entry) => entry.toLowerCase() === nextName.toLowerCase())
    if (existing) return { status: 'error', message: `A Frame named "${nextName}" already exists.` }
  }
  try {
    renameSync(source.path, destPath)
  } catch (error) {
    return { status: 'error', message: formatFsError('rename', source.name, error) }
  }
  mutateBoardPosition(source.designDir, (positions) => {
    if (!(source.name in positions)) return false
    positions[nextName] = positions[source.name]!
    delete positions[source.name]
    return true
  })
  return {
    status: 'ok',
    name: nextName,
    file: `${DESIGN_DIR_NAME}/${nextName}`,
    frames: listCanvasFrames(projectFolder),
  }
}

/** Sends a Frame `.html` file to the Recycle Bin via `trashItem` and removes its `board.json` position entry. */
export async function deleteCanvasFrame(
  projectFolder: string,
  frameName: string,
  trashItem: (targetPath: string) => Promise<void>,
): Promise<FrameOpResult> {
  const source = resolveTopLevelFrame(projectFolder, frameName)
  if (!source) return { status: 'error', message: `Frame "${frameName}" not found in design/.` }
  try {
    await trashItem(source.path)
  } catch (error) {
    return { status: 'error', message: formatFsError('delete', source.name, error) }
  }
  mutateBoardPosition(source.designDir, (positions) => {
    if (!(source.name in positions)) return false
    delete positions[source.name]
    return true
  })
  return {
    status: 'ok',
    name: source.name,
    file: `${DESIGN_DIR_NAME}/${source.name}`,
    frames: listCanvasFrames(projectFolder),
  }
}

/** Updates `<meta name="harness:frame" content="width=...">` inside a Frame file byte-preservingly. */
export function setCanvasFrameWidth(projectFolder: string, frameName: string, width: number): FrameOpResult {
  const source = resolveTopLevelFrame(projectFolder, frameName)
  if (!source) return { status: 'error', message: `Frame "${frameName}" not found in design/.` }
  if (!Number.isFinite(width) || Math.round(width) < MIN_FRAME_WIDTH || Math.round(width) > MAX_FRAME_WIDTH) {
    return { status: 'error', message: `Width must be between ${MIN_FRAME_WIDTH} and ${MAX_FRAME_WIDTH}px.` }
  }
  const nextWidth = Math.round(width)
  try {
    const current = readFileSync(source.path, 'utf8')
    const updated = patchFrameWidth(current, nextWidth)
    if (updated !== current) writeFileSync(source.path, updated, 'utf8')
  } catch (error) {
    return { status: 'error', message: formatFsError('resize', source.name, error) }
  }
  return {
    status: 'ok',
    name: source.name,
    file: `${DESIGN_DIR_NAME}/${source.name}`,
    frames: listCanvasFrames(projectFolder),
  }
}

export function readDesignTokens(projectFolder: string): DesignToken[] {
  const tokensPath = join(projectFolder, DESIGN_DIR_NAME, 'tokens.css')
  if (!existsSync(tokensPath)) return []
  try {
    return parseDesignTokens(readFileSync(tokensPath, 'utf8'))
  } catch {
    return []
  }
}

export function listCanvasFrames(projectFolder: string): CanvasFrame[] {
  const designDir = join(projectFolder, DESIGN_DIR_NAME)
  if (!existsSync(designDir)) return []
  let hasTokensCss = false
  let tokensMtime = 0
  try {
    tokensMtime = Math.floor(statSync(join(designDir, 'tokens.css')).mtimeMs)
    hasTokensCss = true
  } catch {
    // tokens.css is optional
  }
  const existingPositions = readBoardPositions(designDir)

  const entries = readdirSync(designDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.html'))
    .sort((a, b) => a.name.localeCompare(b.name))

  const parsed: { name: string; file: string; width: number; version: number; hasTokensCss: boolean }[] = []
  for (const entry of entries) {
    const fullPath = join(designDir, entry.name)
    try {
      const html = readFileSync(fullPath, 'utf8')
      const stat = statSync(fullPath)
      parsed.push({
        name: entry.name,
        file: `${DESIGN_DIR_NAME}/${entry.name}`,
        width: parseFrameWidth(html),
        version: Math.max(Math.floor(stat.mtimeMs), tokensMtime),
        hasTokensCss,
      })
    } catch {
      // Skip files that disappeared or became unreadable mid-scan.
    }
  }

  const positions = autoPlaceFrames(parsed, existingPositions)
  return parsed.map((frame) => {
    const pos = positions[frame.name] ?? { x: 0, y: 0 }
    return { ...frame, x: pos.x, y: pos.y }
  })
}

export interface ResolvedCanvasAsset {
  path: string
  isFrame: boolean
  frameName?: string
}

/** Resolves a `harness-canvas://frame/<path>` pathname strictly within `<project>/design/`. */
export function resolveCanvasAsset(projectFolder: string, requestPathname: string): ResolvedCanvasAsset | null {
  const designDir = resolve(projectFolder, DESIGN_DIR_NAME)
  let decoded: string
  try {
    decoded = decodeURIComponent(requestPathname)
  } catch {
    return null
  }
  const relative = decoded.replace(/^\/+/, '')
  if (!relative || relative.includes('\0')) return null
  const target = resolve(designDir, relative)
  if (!target.startsWith(`${designDir}${sep}`)) return null
  let realTarget: string
  try {
    const realDesignDir = realpathSync(designDir)
    realTarget = realpathSync(target)
    if (!realTarget.startsWith(`${realDesignDir}${sep}`)) return null
    if (!statSync(realTarget).isFile()) return null
  } catch {
    return null
  }
  const isTopLevelHtml =
    extname(target).toLowerCase() === '.html' && resolve(target, '..') === designDir
  return isTopLevelHtml
    ? { path: realTarget, isFrame: true, frameName: relative }
    : { path: realTarget, isFrame: false }
}

/** Creates `design/README.md` on first open. Returns true only if the file was newly written. */
export function ensureCanvasReadme(projectFolder: string): boolean {
  const designDir = join(projectFolder, DESIGN_DIR_NAME)
  const readmePath = join(designDir, 'README.md')
  if (existsSync(readmePath)) return false
  mkdirSync(designDir, { recursive: true })
  writeFileSync(readmePath, DESIGN_README_CONTENT, 'utf8')
  return true
}

function hasPointerLine(content: string): boolean {
  return content.includes(CANVAS_POINTER_LINE) || content.includes('design/README.md')
}

export function findInstructionFilesMissingPointer(projectFolder: string): string[] {
  return INSTRUCTION_FILES.filter((file) => {
    const fullPath = join(projectFolder, file)
    if (!existsSync(fullPath)) return false
    try {
      return !hasPointerLine(readFileSync(fullPath, 'utf8'))
    } catch {
      return false
    }
  })
}

export function addCanvasPointerToInstructionFiles(projectFolder: string, files: readonly string[]): string[] {
  const allowed = new Set<string>(INSTRUCTION_FILES)
  const updated: string[] = []
  for (const file of files) {
    if (!allowed.has(file)) continue
    const fullPath = join(projectFolder, file)
    if (!existsSync(fullPath)) continue
    const current = readFileSync(fullPath, 'utf8')
    if (hasPointerLine(current)) continue
    const separator = current.length === 0 ? '' : current.endsWith('\n') ? '\n' : '\n\n'
    writeFileSync(fullPath, `${current}${separator}${CANVAS_POINTER_LINE}\n`, 'utf8')
    updated.push(file)
  }
  return updated
}

export interface CanvasWatcher {
  watch(projectFolder: string | null): void
  close(): void
}

/** Watches `<project>/design/` for file edits and triggers a debounced reload notification. */
export function createCanvasWatcher(onChange: (filename: string | null) => void, debounceMs = 150): CanvasWatcher {
  let watcher: FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function clearTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function close() {
    clearTimer()
    watcher?.close()
    watcher = null
  }

  function start(projectFolder: string | null) {
    close()
    if (!projectFolder) return
    const designDir = join(projectFolder, DESIGN_DIR_NAME)
    if (!existsSync(designDir)) return
    try {
      watcher = watch(designDir, { recursive: true }, (_event, filename) => {
        const name = filename?.toString() ?? null
        clearTimer()
        timer = setTimeout(() => {
          timer = null
          onChange(name)
        }, debounceMs)
      })
      watcher.on('error', () => close())
    } catch {
      close()
    }
  }

  return { watch: start, close }
}
