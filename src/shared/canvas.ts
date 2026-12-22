// Design Canvas (Phase 4.1): standalone HTML frames in `design/` rendered as sandboxed iframes.

import type { FrozenTree } from './annotations'

export type StageMode = 'app' | 'canvas'
export type CanvasMode = 'interact' | 'select'

export const CANVAS_PROTOCOL = 'harness-canvas'
export const DEFAULT_FRAME_WIDTH = 1440
export const DEFAULT_FRAME_HEIGHT = 900
export const BOARD_COLUMNS = 3
export const BOARD_GAP_X = 64
export const BOARD_GAP_Y = 80
export const CANVAS_POINTER_LINE = 'Design frames live in `design/` — see `design/README.md`.'

export interface FramePosition {
  x: number
  y: number
}

export interface CanvasBoard {
  positions?: Record<string, FramePosition>
}

export interface CanvasFrame {
  name: string
  file: string
  width: number
  version: number
  x: number
  y: number
  hasTokensCss: boolean
}

export interface DesignToken {
  name: string
  value: string
}

export type CanvasStyleProperty = 'color' | 'background-color'

export interface CanvasOpenResult {
  frames: CanvasFrame[]
  readmeCreated: boolean
  instructionFiles: string[]
  hasTokensCss: boolean
  tokens: DesignToken[]
}

export type CanvasBridgeMessage =
  | {
      type: 'harness:frame-size'
      frame: string
      height: number
    }
  | {
      type: 'harness:frame-tree'
      frame: string
      requestId: string
      tree: FrozenTree
    }

export interface CanvasFreezeRequest {
  type: 'harness:freeze-request'
  frame: string
  requestId: string
}

export type FrameFilePatchResult =
  | { status: 'unchanged' | 'patched'; dataId: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameTextPatchResult =
  | { status: 'unchanged' | 'patched'; dataId: string; previousText: string; text: string }
  | { status: 'error'; reason: 'missing' | 'duplicate' | 'no-text'; message: string }

export type FrameStylePatchResult =
  | { status: 'unchanged' | 'patched'; dataId: string; property: CanvasStyleProperty; previousValue: string | null; value: string | null }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameDeletePatchResult =
  | { status: 'patched'; dataId?: string; offset: number; html: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameRestorePatchResult =
  | { status: 'patched'; dataId?: string }
  | { status: 'error'; reason: 'missing' | 'invalid-offset'; message: string }

// Discriminated union so future edit kinds (text, colour, delete) share the same undo/redo stack.
export type CanvasHistoryEntry =
  | {
      kind: 'move'
      frame: string
      from: FramePosition
      to: FramePosition
    }
  | {
      kind: 'text'
      frame: string
      file: string
      dataId: string
      from: string
      to: string
    }
  | {
      kind: 'style'
      frame: string
      file: string
      dataId: string
      property: CanvasStyleProperty
      from: string | null
      to: string | null
    }
  | {
      kind: 'delete'
      frame: string
      file: string
      selector: string
      dataId?: string
      offset: number
      html: string
    }

export interface CanvasHistory {
  past: CanvasHistoryEntry[]
  future: CanvasHistoryEntry[]
}

export function roundPosition(pos: FramePosition): FramePosition {
  return { x: Math.round(pos.x) || 0, y: Math.round(pos.y) || 0 }
}

export function createCanvasHistory(): CanvasHistory {
  return { past: [], future: [] }
}

export function pushCanvasHistory(history: CanvasHistory, entry: CanvasHistoryEntry): CanvasHistory {
  if (entry.kind === 'move' && entry.from.x === entry.to.x && entry.from.y === entry.to.y) {
    return history
  }
  if (entry.kind === 'text' && entry.from === entry.to) {
    return history
  }
  if (entry.kind === 'style' && entry.from === entry.to) {
    return history
  }
  return { past: [...history.past, entry], future: [] }
}

export function undoCanvasHistory(history: CanvasHistory): { history: CanvasHistory; entry: CanvasHistoryEntry | null } {
  if (history.past.length === 0) return { history, entry: null }
  const entry = history.past[history.past.length - 1]!
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, entry] },
    entry,
  }
}

export function redoCanvasHistory(history: CanvasHistory): { history: CanvasHistory; entry: CanvasHistoryEntry | null } {
  if (history.future.length === 0) return { history, entry: null }
  const entry = history.future[history.future.length - 1]!
  return {
    history: { past: [...history.past, entry], future: history.future.slice(0, -1) },
    entry,
  }
}

const META_TAG_RE = /<meta\b[^>]*>/gi
const NAME_ATTR_RE = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const CONTENT_ATTR_RE = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i
const WIDTH_RE = /\bwidth\s*=\s*(\d+)/i

export function normalizeStageMode(mode: unknown): StageMode {
  return mode === 'canvas' ? 'canvas' : 'app'
}

const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g
const CSS_CUSTOM_PROP_RE = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;{}]+?)\s*(?:;|\})/g

/** Parses CSS custom properties (`--token: value`) from `design/tokens.css`, deduplicating by last declaration. */
export function parseDesignTokens(css: string): DesignToken[] {
  const cleaned = css.replace(CSS_COMMENT_RE, '')
  const map = new Map<string, string>()
  for (const match of cleaned.matchAll(CSS_CUSTOM_PROP_RE)) {
    const name = match[1]!
    const value = match[2]!.trim()
    if (name && value) map.set(name, value)
  }
  return [...map.entries()].map(([name, value]) => ({ name, value }))
}

/** Parses `<meta name="harness:frame" content="width=390">`, defaulting to 1440. */
export function parseFrameWidth(html: string): number {
  for (const [tag] of html.matchAll(META_TAG_RE)) {
    const nameMatch = NAME_ATTR_RE.exec(tag)
    const name = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').trim().toLowerCase()
    if (name !== 'harness:frame') continue
    const contentMatch = CONTENT_ATTR_RE.exec(tag)
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? ''
    const widthMatch = WIDTH_RE.exec(content)
    const width = widthMatch ? Number(widthMatch[1]) : NaN
    if (Number.isFinite(width) && width > 0) return Math.round(width)
  }
  return DEFAULT_FRAME_WIDTH
}

/** Builds the custom privileged URL for a frame or asset inside `<project>/design/`. */
export function frameUrl(name: string, version: number): string {
  return `${CANVAS_PROTOCOL}://frame/${encodeURIComponent(name)}?v=${version}`
}

/** Injects the height ResizeObserver and optional freeze/hit-test postMessage bridge. */
export function injectFrameBridge(html: string, frameName: string, snapshotScript?: string): string {
  const escaped = JSON.stringify(frameName)
  const freezeHandler = snapshotScript
    ? `window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.type!=='harness:freeze-request'||d.frame!==n)return;var tree=${snapshotScript};parent.postMessage({type:'harness:frame-tree',frame:n,requestId:d.requestId,tree:tree},'*');});`
    : ''
  // Measure body (not documentElement, which clamps to the iframe viewport height).
  const script = `<script>(function(){var n=${escaped},last=0;function report(){var b=document.body;if(!b)return;var h=Math.ceil(Math.max(b.scrollHeight,b.offsetHeight,b.getBoundingClientRect().height));if(h>0&&h!==last){last=h;parent.postMessage({type:'harness:frame-size',frame:n,height:h},'*');}}if(typeof ResizeObserver==='function'){var ro=new ResizeObserver(report);if(document.body)ro.observe(document.body);}window.addEventListener('load',report);report();${freezeHandler}})();</script>`
  const lower = html.toLowerCase()
  const bodyClose = lower.lastIndexOf('</body>')
  if (bodyClose !== -1) return `${html.slice(0, bodyClose)}${script}${html.slice(bodyClose)}`
  const htmlClose = lower.lastIndexOf('</html>')
  if (htmlClose !== -1) return `${html.slice(0, htmlClose)}${script}${html.slice(htmlClose)}`
  return `${html}${script}`
}

/** Keeps existing valid positions and auto-places unpositioned frames in a grid without overlapping. */
export function autoPlaceFrames(
  frames: readonly { name: string; width: number; height?: number }[],
  existingPositions: Record<string, FramePosition>,
): Record<string, FramePosition> {
  const positions: Record<string, FramePosition> = {}
  let startX = 0
  let startY = 0
  let hasExisting = false

  for (const frame of frames) {
    const existing = existingPositions[frame.name]
    if (existing && Number.isFinite(existing.x) && Number.isFinite(existing.y)) {
      positions[frame.name] = { x: existing.x, y: existing.y }
      const rightEdge = existing.x + frame.width + BOARD_GAP_X
      startX = hasExisting ? Math.max(startX, rightEdge) : rightEdge
      startY = hasExisting ? Math.min(startY, existing.y) : existing.y
      hasExisting = true
    }
  }

  let col = 0
  let cursorX = startX
  let cursorY = startY
  let rowHeight = 0

  for (const frame of frames) {
    if (positions[frame.name]) continue
    const h = frame.height && frame.height > 0 ? frame.height : DEFAULT_FRAME_HEIGHT
    positions[frame.name] = { x: cursorX, y: cursorY }
    cursorX += frame.width + BOARD_GAP_X
    rowHeight = Math.max(rowHeight, h)
    col += 1
    if (col >= BOARD_COLUMNS) {
      col = 0
      cursorX = startX
      cursorY += rowHeight + BOARD_GAP_Y
      rowHeight = 0
    }
  }

  return positions
}
