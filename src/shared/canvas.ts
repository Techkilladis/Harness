// Design Canvas (Phase 4.1): standalone HTML frames in `design/` rendered as sandboxed iframes.

import type { FrozenTree } from './annotations'

export type StageMode = 'app' | 'canvas'
export type CanvasMode = 'interact' | 'select'

export const CANVAS_PROTOCOL = 'harness-canvas'
export const DEFAULT_FRAME_WIDTH = 1440
export const DEFAULT_FRAME_HEIGHT = 900
export const MIN_FRAME_WIDTH = 100
export const MAX_FRAME_WIDTH = 10000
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
  /** The wheel turned over a Frame in Interact mode; `clientX`/`clientY` are in the Frame's own pixels. */
  | {
      type: 'harness:frame-wheel'
      frame: string
      deltaY: number
      clientX: number
      clientY: number
    }
  /** A right-button drag inside a Frame in Interact mode. `x`/`y` are screen pixels, as the Frame moves with the board. */
  | {
      type: 'harness:frame-pan'
      frame: string
      phase: 'start' | 'move' | 'end'
      x: number
      y: number
    }
  | {
      type: 'harness:frame-select'
      frame: string
      startX: number
      startY: number
      x: number
      y: number
      shiftKey: boolean
    }

/** How far the right button must move before it pans the board instead of opening a menu. */
export const PAN_THRESHOLD = 4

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
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameOpResult =
  | { status: 'ok'; name: string; file: string; frames: CanvasFrame[] }
  | { status: 'error'; message: string }

const INVALID_FRAME_NAME_RE = /[<>:"/\\|?*\x00-\x1f]/
const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** Validates a Frame filename (appending `.html` when omitted) and rejects traversal or invalid characters. */
export function sanitizeFrameName(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') return null
  if (INVALID_FRAME_NAME_RE.test(trimmed)) return null
  const withExt = trimmed.toLowerCase().endsWith('.html') ? trimmed : `${trimmed}.html`
  if (withExt.length <= 5 || withExt.startsWith('.')) return null
  const base = withExt.slice(0, -5)
  if (base.endsWith('.') || base.endsWith(' ') || WINDOWS_RESERVED_NAME_RE.test(withExt)) return null
  return withExt
}

/** Formats attached Frame chips into a Markdown block appended to the prompt. */
export function formatPromptWithFrames(prompt: string, frameFiles: readonly string[]): string {
  if (frameFiles.length === 0) return prompt
  const block = `## Frames (${frameFiles.length})\n\n${frameFiles.map((file) => `- \`${file}\``).join('\n')}`
  return prompt.trim() ? `${prompt}\n\n${block}` : block
}

/** Updates `<meta name="harness:frame" content="width=...">` byte-preservingly, or inserts it when missing. */
export function patchFrameWidth(html: string, width: number): string {
  const nextWidth = Math.round(width)
  for (const match of html.matchAll(META_TAG_RE)) {
    const tag = match[0]
    const tagStart = match.index ?? 0
    const nameMatch = NAME_ATTR_RE.exec(tag)
    const name = (nameMatch?.[1] ?? nameMatch?.[2] ?? nameMatch?.[3] ?? '').trim().toLowerCase()
    if (name !== 'harness:frame') continue
    const contentMatch = CONTENT_ATTR_RE.exec(tag)
    if (contentMatch && contentMatch.index !== undefined) {
      const rawContent = contentMatch[1] ?? contentMatch[2] ?? contentMatch[3] ?? ''
      const updatedContent = WIDTH_RE.test(rawContent)
        ? rawContent.replace(WIDTH_RE, `width=${nextWidth}`)
        : rawContent.trim()
          ? `${rawContent.trim()}; width=${nextWidth}`
          : `width=${nextWidth}`
      const quote = contentMatch[1] !== undefined ? '"' : contentMatch[2] !== undefined ? "'" : '"'
      const replacementAttr = `content=${quote}${updatedContent}${quote}`
      const nextTag = `${tag.slice(0, contentMatch.index)}${replacementAttr}${tag.slice(contentMatch.index + contentMatch[0].length)}`
      return `${html.slice(0, tagStart)}${nextTag}${html.slice(tagStart + tag.length)}`
    }
    const insertAt = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1
    const nextTag = `${tag.slice(0, insertAt).trimEnd()} content="width=${nextWidth}"${tag.slice(insertAt)}`
    return `${html.slice(0, tagStart)}${nextTag}${html.slice(tagStart + tag.length)}`
  }

  const metaTag = `<meta name="harness:frame" content="width=${nextWidth}">`
  const headOpenMatch = /<head\b[^>]*>/i.exec(html)
  if (headOpenMatch && headOpenMatch.index !== undefined) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length
    return `${html.slice(0, insertAt)}\n  ${metaTag}${html.slice(insertAt)}`
  }
  const doctypeMatch = /^<!doctype[^>]*>\s*/i.exec(html)
  if (doctypeMatch) {
    const insertAt = doctypeMatch[0].length
    return `${html.slice(0, insertAt)}${metaTag}\n${html.slice(insertAt)}`
  }
  return `${metaTag}\n${html}`
}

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

export type ManualCanvasEdit = Exclude<CanvasHistoryEntry, { kind: 'move' }>

export function formatManualEditsLabel(frame: string, count: number): string {
  return `${count} manual ${count === 1 ? 'edit' : 'edits'} to ${frame} since your last prompt`
}

export function formatManualEditSummary(edit: ManualCanvasEdit): string {
  if (edit.kind === 'text') {
    return `text on [data-id="${edit.dataId}"]: ${JSON.stringify(edit.from)} -> ${JSON.stringify(edit.to)}`
  }
  if (edit.kind === 'style') {
    return `style ${edit.property} on [data-id="${edit.dataId}"]: ${edit.from ?? '(unset)'} -> ${edit.to ?? '(unset)'}`
  }
  const target = edit.dataId ? `[data-id="${edit.dataId}"]` : edit.selector
  return `deleted ${target}`
}

export function formatPromptWithManualEdits(prompt: string, edits: readonly ManualCanvasEdit[]): string {
  if (edits.length === 0) return prompt
  const grouped = new Map<string, ManualCanvasEdit[]>()
  for (const edit of edits) {
    const list = grouped.get(edit.file)
    if (list) list.push(edit)
    else grouped.set(edit.file, [edit])
  }
  const sections: string[] = [`## Manual Canvas edits (${edits.length})`]
  for (const [file, list] of grouped) {
    sections.push(`### \`${file}\`\n${list.map((edit) => `- ${formatManualEditSummary(edit)}`).join('\n')}`)
  }
  const block = sections.join('\n\n')
  return prompt.trim() ? `${prompt}\n\n${block}` : block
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
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const COLOR_FN_RE = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([\s\S]*\)$/i
const VAR_REF_RE = /^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([\s\S]+))?\s*\)$/i
const CSS_NAMED_COLORS = new Set([
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black', 'blanchedalmond', 'blue',
  'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral', 'cornflowerblue', 'cornsilk',
  'crimson', 'currentcolor', 'cyan', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey',
  'darkkhaki', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue',
  'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite',
  'gold', 'goldenrod', 'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred', 'indigo', 'ivory',
  'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral', 'lightcyan',
  'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon', 'lightseagreen',
  'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime', 'limegreen', 'linen',
  'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid', 'mediumpurple', 'mediumseagreen',
  'mediumslateblue', 'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue', 'mintcream',
  'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange', 'orangered', 'orchid',
  'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff', 'peru', 'pink', 'plum',
  'powderblue', 'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown',
  'seagreen', 'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow', 'springgreen',
  'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'transparent', 'turquoise', 'violet', 'wheat', 'white', 'whitesmoke',
  'yellow', 'yellowgreen',
])

function isColorValue(value: string, allTokens: ReadonlyMap<string, string>, seen = new Set<string>()): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (HEX_COLOR_RE.test(trimmed) || COLOR_FN_RE.test(trimmed)) return true
  if (CSS_NAMED_COLORS.has(trimmed.toLowerCase())) return true
  const varMatch = VAR_REF_RE.exec(trimmed)
  if (!varMatch) return false
  const refName = varMatch[1]!
  const fallback = varMatch[2]
  if (seen.has(refName)) return false
  const nextSeen = new Set(seen)
  nextSeen.add(refName)
  const target = allTokens.get(refName)
  if (target !== undefined && isColorValue(target, allTokens, nextSeen)) return true
  return fallback !== undefined && isColorValue(fallback, allTokens, nextSeen)
}

/** Parses colour CSS custom properties (`--token: value`) from `design/tokens.css`, deduplicating by last declaration. */
export function parseDesignTokens(css: string): DesignToken[] {
  const cleaned = css.replace(CSS_COMMENT_RE, '')
  const map = new Map<string, string>()
  for (const match of cleaned.matchAll(CSS_CUSTOM_PROP_RE)) {
    const name = match[1]!
    const value = match[2]!.trim()
    if (name && value) map.set(name, value)
  }
  const out: DesignToken[] = []
  for (const [name, value] of map.entries()) {
    if (isColorValue(value, map)) out.push({ name, value })
  }
  return out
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

/** Injects the height ResizeObserver, wheel and right-drag forwarding and optional freeze/hit-test postMessage bridge. */
export function injectFrameBridge(html: string, frameName: string, snapshotScript?: string): string {
  const escaped = JSON.stringify(frameName)
  const freezeHandler = snapshotScript
    ? `window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.type!=='harness:freeze-request'||d.frame!==n)return;var tree=${snapshotScript};parent.postMessage({type:'harness:frame-tree',frame:n,requestId:d.requestId,tree:tree},'*');});`
    : ''
  // An iframe swallows the wheel, so hand it to the board to zoom. A scrollable area inside the Frame keeps
  // the plain wheel; Ctrl+wheel always zooms.
  const wheelHandler = `function scrolls(t){for(var el=t;el&&el.nodeType===1&&el!==document.body&&el!==document.documentElement;el=el.parentElement){var o=getComputedStyle(el).overflowY;if((o==='auto'||o==='scroll')&&el.scrollHeight>el.clientHeight)return true;}return false;}window.addEventListener('wheel',function(e){if(!e.deltaY)return;if(!e.ctrlKey&&!e.metaKey&&(e.defaultPrevented||scrolls(e.target)))return;e.preventDefault();parent.postMessage({type:'harness:frame-wheel',frame:n,deltaY:e.deltaY,clientX:e.clientX,clientY:e.clientY},'*');},{passive:false});`
  // It swallows the right button too. A right-click that doesn't move stays with the design.
  const panHandler = `var pan=null,panned=false;function sendPan(phase,x,y){parent.postMessage({type:'harness:frame-pan',frame:n,phase:phase,x:x,y:y},'*');}function endPan(e){if(!pan)return;if(panned){sendPan('end',pan.x,pan.y);if(e&&e.stopPropagation)e.stopPropagation();}pan=null;}window.addEventListener('pointerdown',function(e){panned=false;pan=e.button===2?{x:e.screenX,y:e.screenY}:null;if(pan)try{document.documentElement.setPointerCapture(e.pointerId);}catch(_){}},true);window.addEventListener('pointermove',function(e){if(!pan)return;if(!(e.buttons&2)){endPan(e);return;}if(!panned){if(Math.hypot(e.screenX-pan.x,e.screenY-pan.y)<${PAN_THRESHOLD})return;panned=true;sendPan('start',pan.x,pan.y);}pan={x:e.screenX,y:e.screenY};sendPan('move',pan.x,pan.y);e.stopPropagation();},true);window.addEventListener('pointerup',endPan,true);window.addEventListener('pointercancel',endPan,true);window.addEventListener('contextmenu',function(e){if(!panned)return;e.preventDefault();e.stopPropagation();},true);`
  // A document top-layer popup can paint above the board's sibling overlay. Forward its pointer gesture back to Select.
  const selectHandler = `var selecting=false,selectStart=null;window.addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(d&&d.type==='harness:select-mode'&&d.frame===n)selecting=d.enabled===true;});document.addEventListener('pointerdown',function(e){if(!selecting||e.button!==0)return;selectStart={x:e.clientX,y:e.clientY};e.preventDefault();e.stopPropagation();},true);document.addEventListener('pointerup',function(e){if(!selecting||!selectStart||e.button!==0)return;var s=selectStart;selectStart=null;parent.postMessage({type:'harness:frame-select',frame:n,startX:s.x,startY:s.y,x:e.clientX,y:e.clientY,shiftKey:e.shiftKey},'*');e.preventDefault();e.stopPropagation();},true);document.addEventListener('click',function(e){if(!selecting)return;e.preventDefault();e.stopPropagation();},true);`
  // Measure body (not documentElement, which clamps to the iframe viewport height).
  const script = `<script>(function(){var n=${escaped},last=0;function report(){var b=document.body;if(!b)return;var h=Math.ceil(Math.max(b.scrollHeight,b.offsetHeight,b.getBoundingClientRect().height));if(h>0&&h!==last){last=h;parent.postMessage({type:'harness:frame-size',frame:n,height:h},'*');}}if(typeof ResizeObserver==='function'){var ro=new ResizeObserver(report);if(document.body)ro.observe(document.body);}window.addEventListener('load',report);report();${wheelHandler}${panHandler}${selectHandler}${freezeHandler}})();</script>`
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
