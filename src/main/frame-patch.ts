// Minimal byte-preserving HTML Frame patcher for Canvas data-id and text write-back (P4.3, P4.5).
// Mutates only the targeted opening tag attribute or text node without disturbing any other byte.
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import type {
  CanvasStyleProperty,
  FrameDeletePatchResult,
  FrameFilePatchResult,
  FrameRestorePatchResult,
  FrameStylePatchResult,
  FrameTextPatchResult,
} from '../shared/canvas'
import { DESIGN_DIR_NAME, resolveCanvasAsset } from './canvas'

export interface FramePatchTarget {
  selector: string
  dataId?: string
  newDataId?: string
}

export interface FrameTextPatchTarget extends FramePatchTarget {
  text: string
}

export interface FrameStylePatchTarget extends FramePatchTarget {
  property: CanvasStyleProperty
  value: string | null
}

export interface FrameRestoreTarget {
  offset: number
  html: string
  dataId?: string
}

export type FramePatchResult =
  | { status: 'unchanged' | 'patched'; html: string; dataId: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameTextResult =
  | { status: 'unchanged' | 'patched'; html: string; dataId: string; previousText: string; text: string }
  | { status: 'error'; reason: 'missing' | 'duplicate' | 'no-text'; message: string }

export type FrameStyleResult =
  | { status: 'unchanged' | 'patched'; html: string; dataId: string; property: CanvasStyleProperty; previousValue: string | null; value: string | null }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameDeleteResult =
  | { status: 'patched'; html: string; dataId?: string; offset: number; deletedHtml: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameRestoreResult =
  | { status: 'patched'; html: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

interface StyleAttrSpan {
  /** Offset including leading whitespace immediately before `style`. */
  attrStart: number
  /** Offset immediately after the closing quote (or unquoted value). */
  attrEnd: number
  valueStart: number
  valueEnd: number
  value: string
  quoted: boolean
}

interface ParsedElement {
  tag: string
  id?: string
  dataId?: string
  classes: Set<string>
  parent: ParsedElement | null
  nthOfType: number
  /** Offset of `<` in the opening tag. */
  openTagStart: number
  /** Exact offset before `>` or `/>` (preserving whitespace before `/>`). */
  insertAt: number
  /** Offset immediately after `>` or `/>` of the opening tag. */
  openTagCloseEnd: number
  /** Offset immediately after `>` for non-void, non-self-closing tags. */
  openTagEnd: number | null
  /** Offset of `<` in the matching closing tag, if explicitly closed. */
  closeTagStart: number | null
  /** Offset immediately after `>` in the matching closing tag, if explicitly closed. */
  closeTagEnd: number | null
  selfClosing: boolean
  styleAttr?: StyleAttrSpan
}

interface SelectorPart {
  tag?: string
  id?: string
  dataId?: string
  classes: string[]
  nthOfType?: number
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
])
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title'])

function unescapeCssIdent(value: string): string {
  return value.replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, (_m, seq: string) => {
    if (/^[0-9a-fA-F]/.test(seq)) {
      const code = Number.parseInt(seq, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : seq
    }
    return seq
  })
}

function escapeAttrValue(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function escapeTextContent(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match
  })
}

function splitSelectorChain(selector: string): string[] {
  const parts: string[] = []
  let start = 0
  let inBracket = false
  let quote: string | null = null
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '[') inBracket = true
    else if (ch === ']') inBracket = false
    else if (ch === '>' && !inBracket) {
      parts.push(selector.slice(start, i).trim())
      start = i + 1
    }
  }
  const tail = selector.slice(start).trim()
  if (tail) parts.push(tail)
  return parts.filter(Boolean)
}

function parseSimpleSelector(raw: string): SelectorPart {
  const part: SelectorPart = { classes: [] }
  const nthMatch = /:nth-of-type\((\d+)\)/i.exec(raw)
  let rest = raw
  if (nthMatch) {
    part.nthOfType = Number(nthMatch[1])
    rest = rest.replace(nthMatch[0], '')
  }
  const attrRe = /\[data-id\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\]]+))\]/gi
  for (const match of rest.matchAll(attrRe)) {
    const rawValue = match[1] ?? match[2]
    part.dataId = rawValue !== undefined ? rawValue.replace(/\\(.)/g, '$1') : match[3]?.trim()
  }
  rest = rest.replace(attrRe, '')

  const tokenRe = /([#.])?((?:\\.|[a-zA-Z0-9_-])+)/g
  for (const match of rest.matchAll(tokenRe)) {
    const prefix = match[1]
    const ident = unescapeCssIdent(match[2]!)
    if (!prefix) part.tag = ident.toLowerCase()
    else if (prefix === '#') part.id = ident
    else if (prefix === '.') part.classes.push(ident)
  }
  return part
}

function matchesSimple(el: ParsedElement, part: SelectorPart): boolean {
  if (part.tag && el.tag !== part.tag) return false
  if (part.id && el.id !== part.id) return false
  if (part.dataId !== undefined && el.dataId !== part.dataId) return false
  if (part.nthOfType !== undefined && el.nthOfType !== part.nthOfType) return false
  for (const cls of part.classes) {
    if (!el.classes.has(cls)) return false
  }
  return true
}

function matchesChain(el: ParsedElement, chain: readonly SelectorPart[]): boolean {
  let current: ParsedElement | null = el
  for (let i = chain.length - 1; i >= 0; i--) {
    if (!current || !matchesSimple(current, chain[i]!)) return false
    current = current.parent
  }
  return true
}

function parseElements(html: string): ParsedElement[] {
  const elements: ParsedElement[] = []
  const stack: ParsedElement[] = []
  const childTagCounts = new WeakMap<ParsedElement, Map<string, number>>()
  const rootTagCounts = new Map<string, number>()

  let i = 0
  const len = html.length
  while (i < len) {
    const lt = html.indexOf('<', i)
    if (lt === -1) break
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      i = end === -1 ? len : end + 3
      continue
    }
    if (html.startsWith('<!', lt) || html.startsWith('<?', lt)) {
      const end = html.indexOf('>', lt + 2)
      i = end === -1 ? len : end + 1
      continue
    }
    if (html[lt + 1] === '/') {
      const gt = html.indexOf('>', lt + 2)
      if (gt === -1) break
      const closeTag = html.slice(lt + 2, gt).trim().toLowerCase()
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s]!.tag === closeTag) {
          stack[s]!.closeTagStart = lt
          stack[s]!.closeTagEnd = gt + 1
          stack.length = s
          break
        }
      }
      i = gt + 1
      continue
    }

    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(html.slice(lt))
    if (!nameMatch) {
      i = lt + 1
      continue
    }
    const tag = nameMatch[1]!.toLowerCase()
    let cursor = lt + nameMatch[0].length
    let id: string | undefined
    let dataId: string | undefined
    let styleAttr: StyleAttrSpan | undefined
    const classes = new Set<string>()
    let selfClosing = false
    let tagEnd = -1
    let insertAt = -1

    while (cursor < len) {
      const wsStart = cursor
      while (cursor < len && /\s/.test(html[cursor]!)) cursor++
      if (cursor >= len) break
      if (html[cursor] === '>') {
        tagEnd = cursor
        insertAt = cursor
        break
      }
      if (html[cursor] === '/' && html[cursor + 1] === '>') {
        selfClosing = true
        tagEnd = cursor + 1
        // Place before the whitespace preceding `/>` (e.g. `<input ... />` -> `<input ... data-id="x" />`).
        let beforeSlash = cursor
        while (beforeSlash > lt && /\s/.test(html[beforeSlash - 1]!)) beforeSlash--
        insertAt = beforeSlash
        break
      }
      const attrStart = cursor
      while (cursor < len && !/[\s=/>]/.test(html[cursor]!)) cursor++
      const attrName = html.slice(attrStart, cursor).toLowerCase()
      while (cursor < len && /\s/.test(html[cursor]!)) cursor++
      let attrValue = ''
      let valueStart = cursor
      let valueEnd = cursor
      let quoted = false
      if (html[cursor] === '=') {
        cursor++
        while (cursor < len && /\s/.test(html[cursor]!)) cursor++
        const q = html[cursor]
        if (q === '"' || q === "'") {
          quoted = true
          cursor++
          valueStart = cursor
          while (cursor < len && html[cursor] !== q) cursor++
          valueEnd = cursor
          attrValue = html.slice(valueStart, valueEnd)
          if (cursor < len) cursor++
        } else {
          valueStart = cursor
          while (cursor < len && !/[\s>]/.test(html[cursor]!)) cursor++
          valueEnd = cursor
          attrValue = html.slice(valueStart, valueEnd)
        }
      } else if (cursor === attrStart) {
        cursor++
      }

      if (attrName === 'id') id = attrValue
      else if (attrName === 'data-id') dataId = attrValue
      else if (attrName === 'style') {
        styleAttr = { attrStart: wsStart, attrEnd: cursor, valueStart, valueEnd, value: attrValue, quoted }
      } else if (attrName === 'class') {
        for (const cls of attrValue.split(/\s+/)) {
          if (cls) classes.add(cls)
        }
      }
    }

    if (tagEnd === -1) break
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null
    const counts = parent ? (childTagCounts.get(parent) ?? new Map<string, number>()) : rootTagCounts
    if (parent && !childTagCounts.has(parent)) childTagCounts.set(parent, counts)
    const nthOfType = (counts.get(tag) ?? 0) + 1
    counts.set(tag, nthOfType)

    const isVoidOrSelfClosing = selfClosing || VOID_TAGS.has(tag)
    const el: ParsedElement = {
      tag,
      id,
      dataId,
      classes,
      parent,
      nthOfType,
      openTagStart: lt,
      insertAt,
      openTagCloseEnd: tagEnd + 1,
      openTagEnd: isVoidOrSelfClosing ? null : tagEnd + 1,
      closeTagStart: null,
      closeTagEnd: null,
      selfClosing,
      styleAttr,
    }
    elements.push(el)
    if (!isVoidOrSelfClosing) stack.push(el)

    i = tagEnd + 1
    if (!selfClosing && RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'gi')
      closeRe.lastIndex = i
      const closeMatch = closeRe.exec(html)
      if (closeMatch) {
        el.closeTagStart = closeMatch.index
        el.closeTagEnd = closeMatch.index + closeMatch[0].length
        i = closeMatch.index + closeMatch[0].length
        stack.pop()
      } else {
        i = len
      }
    }
  }
  return elements
}

function countDataIds(elements: readonly ParsedElement[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const el of elements) {
    if (el.dataId !== undefined) counts.set(el.dataId, (counts.get(el.dataId) ?? 0) + 1)
  }
  return counts
}

function generateDataId(existing: ReadonlyMap<string, number>): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = `el-${randomBytes(4).toString('hex')}`
    if (!existing.has(candidate)) return candidate
  }
  return `el-${Date.now()}`
}

type ResolvedElementResult =
  | { status: 'ok'; element: ParsedElement; dataIdCounts: Map<string, number> }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

function resolveFrameElement(elements: readonly ParsedElement[], target: FramePatchTarget): ResolvedElementResult {
  const dataIdCounts = countDataIds(elements)

  if (target.dataId !== undefined) {
    const count = dataIdCounts.get(target.dataId) ?? 0
    if (count === 0) {
      return { status: 'error', reason: 'missing', message: `Element with data-id="${target.dataId}" not found.` }
    }
    if (count > 1) {
      return { status: 'error', reason: 'duplicate', message: `Duplicate data-id="${target.dataId}" found (${count} elements).` }
    }
    const element = elements.find((el) => el.dataId === target.dataId)!
    return { status: 'ok', element, dataIdCounts }
  }

  const chain = splitSelectorChain(target.selector).map(parseSimpleSelector)
  if (chain.length === 0) {
    return { status: 'error', reason: 'missing', message: 'Empty element selector.' }
  }
  const matched = elements.find((el) => matchesChain(el, chain))
  if (!matched) {
    return { status: 'error', reason: 'missing', message: `Element "${target.selector}" not found in Frame.` }
  }
  if (matched.dataId !== undefined) {
    const count = dataIdCounts.get(matched.dataId) ?? 0
    if (count > 1) {
      return { status: 'error', reason: 'duplicate', message: `Duplicate data-id="${matched.dataId}" found (${count} elements).` }
    }
  }
  return { status: 'ok', element: matched, dataIdCounts }
}

/** Finds the byte range of the first non-whitespace direct text node (or empty inner span if no child tags). */
function findFirstTextRange(html: string, el: ParsedElement): { start: number; end: number } | null {
  if (el.selfClosing || VOID_TAGS.has(el.tag) || el.openTagEnd === null) return null
  const limit = el.closeTagStart ?? html.length
  let cursor = el.openTagEnd
  let textStart = -1
  let sawChildTag = false

  while (cursor < limit) {
    const lt = html.indexOf('<', cursor)
    if (lt !== -1 && lt < limit) {
      if (html.startsWith('<!--', lt)) {
        if (textStart !== -1) {
          const seg = html.slice(textStart, lt)
          if (/\S/.test(seg)) {
            const leading = seg.search(/\S/)
            const trailing = seg.length - seg.trimEnd().length
            return { start: textStart + leading, end: lt - trailing }
          }
          textStart = -1
        }
        const commentEnd = html.indexOf('-->', lt + 4)
        cursor = commentEnd === -1 || commentEnd + 3 > limit ? limit : commentEnd + 3
        continue
      }
      // Treat `<` not followed by a tag start (e.g. `a < b`) as literal text.
      const nextCh = html[lt + 1] ?? ''
      if (!/[a-zA-Z/!?]/.test(nextCh)) {
        if (textStart === -1) textStart = cursor
        cursor = lt + 1
        continue
      }
    }

    const segStart = textStart !== -1 ? textStart : cursor
    const segEnd = lt === -1 || lt > limit ? limit : lt
    if (segEnd > segStart) {
      const seg = html.slice(segStart, segEnd)
      if (/\S/.test(seg)) {
        const leading = seg.search(/\S/)
        const trailing = seg.length - seg.trimEnd().length
        return { start: segStart + leading, end: segEnd - trailing }
      }
    }
    if (lt === -1 || lt >= limit) break
    sawChildTag = true
    break
  }

  if (!sawChildTag && el.closeTagStart !== null) {
    return { start: el.openTagEnd, end: el.closeTagStart }
  }
  return null
}

function insertDataId(html: string, element: ParsedElement, dataId: string): string {
  const insertion = ` data-id="${escapeAttrValue(dataId)}"`
  return `${html.slice(0, element.insertAt)}${insertion}${html.slice(element.insertAt)}`
}

function withFrameFile<T extends { status: string; html?: string }>(
  projectFolder: string,
  frameFile: string,
  patch: (current: string) => T,
): T | { status: 'error'; reason: 'missing'; message: string } {
  const framePath = resolveFrameFilePath(projectFolder, frameFile)
  if (!framePath) {
    return { status: 'error', reason: 'missing', message: `Frame "${frameFile}" not found in design/.` }
  }
  const result = patch(readFileSync(framePath, 'utf8'))
  if (result.status === 'patched' && result.html !== undefined) {
    writeFileSync(framePath, result.html, 'utf8')
  }
  return result
}

function resolveFrameFilePath(projectFolder: string, frameFile: string): string | null {
  const relative = frameFile.replace(/\\/g, '/').replace(/^\/+/, '')
  const assetPath = relative.startsWith(`${DESIGN_DIR_NAME}/`) ? relative.slice(DESIGN_DIR_NAME.length + 1) : relative
  const asset = resolveCanvasAsset(projectFolder, `/${assetPath}`)
  if (!asset || !asset.isFrame) return null
  return asset.path
}

/** Ensures the targeted element has a unique `data-id`, inserting one byte-preservingly if missing. */
export function patchFrameAddDataId(html: string, target: FramePatchTarget): FramePatchResult {
  const resolved = resolveFrameElement(parseElements(html), target)
  if (resolved.status === 'error') return resolved
  const { element, dataIdCounts } = resolved
  if (element.dataId !== undefined) {
    return { status: 'unchanged', html, dataId: element.dataId }
  }

  const dataId = target.newDataId ?? generateDataId(dataIdCounts)
  if (dataIdCounts.has(dataId)) {
    return { status: 'error', reason: 'duplicate', message: `data-id="${dataId}" already exists in Frame.` }
  }
  return { status: 'patched', html: insertDataId(html, element, dataId), dataId }
}

/** Replaces the targeted element's direct text node (and inserts a `data-id` if missing) byte-preservingly. */
export function patchFrameText(html: string, target: FrameTextPatchTarget): FrameTextResult {
  const resolved = resolveFrameElement(parseElements(html), target)
  if (resolved.status === 'error') return resolved
  const { element, dataIdCounts } = resolved
  const range = findFirstTextRange(html, element)
  if (!range) {
    return { status: 'error', reason: 'no-text', message: `Element <${element.tag}> has no editable text node.` }
  }

  const needsDataId = element.dataId === undefined
  const dataId = needsDataId ? (target.newDataId ?? generateDataId(dataIdCounts)) : element.dataId!
  if (needsDataId && dataIdCounts.has(dataId)) {
    return { status: 'error', reason: 'duplicate', message: `data-id="${dataId}" already exists in Frame.` }
  }

  const rawPrevious = html.slice(range.start, range.end)
  const previousText = decodeHtmlEntities(rawPrevious)
  const textChanged = previousText !== target.text

  if (!textChanged && !needsDataId) {
    return { status: 'unchanged', html, dataId, previousText, text: target.text }
  }

  // Apply the text edit first (higher offset) so element.insertAt remains exact for data-id insertion.
  let next = textChanged
    ? `${html.slice(0, range.start)}${escapeTextContent(target.text)}${html.slice(range.end)}`
    : html
  if (needsDataId) next = insertDataId(next, element, dataId)
  return { status: 'patched', html: next, dataId, previousText, text: target.text }
}

/** Re-reads the Frame file inside `<project>/design/` and patches a `data-id` in place if missing. */
export function patchFrameFileDataId(
  projectFolder: string,
  frameFile: string,
  target: FramePatchTarget,
): FrameFilePatchResult {
  const result = withFrameFile(projectFolder, frameFile, (current) => patchFrameAddDataId(current, target))
  if (result.status === 'error') return result
  return { status: result.status, dataId: result.dataId }
}

/** Re-reads the Frame file inside `<project>/design/` and patches the targeted element's text in place. */
export function patchFrameFileText(
  projectFolder: string,
  frameFile: string,
  target: FrameTextPatchTarget,
): FrameTextPatchResult {
  const result = withFrameFile(projectFolder, frameFile, (current) => patchFrameText(current, target))
  if (result.status === 'error') return result
  return {
    status: result.status,
    dataId: result.dataId,
    previousText: result.previousText,
    text: result.text,
  }
}

interface StyleDecl {
  name: string
  value: string
  raw: string
}

function splitStyleDeclarations(raw: string): StyleDecl[] {
  const decls: StyleDecl[] = []
  let start = 0
  let parenDepth = 0
  let quote: string | null = null
  const push = (end: number) => {
    const chunk = raw.slice(start, end).trim()
    if (!chunk) return
    const colon = chunk.indexOf(':')
    if (colon === -1) {
      decls.push({ name: '', value: '', raw: chunk })
      return
    }
    decls.push({
      name: chunk.slice(0, colon).trim().toLowerCase(),
      value: chunk.slice(colon + 1).trim(),
      raw: chunk,
    })
  }
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') parenDepth++
    else if (ch === ')' && parenDepth > 0) parenDepth--
    else if (ch === ';' && parenDepth === 0) {
      push(i)
      start = i + 1
    }
  }
  push(raw.length)
  return decls
}

function applyStyleDeclaration(
  rawAttrValue: string,
  property: CanvasStyleProperty,
  nextValue: string | null,
): { previousValue: string | null; nextAttrValue: string } {
  const decls = splitStyleDeclarations(rawAttrValue)
  const existingIdx = decls.findLastIndex((d) => d.name === property)
  const previousValue = existingIdx !== -1 ? decls[existingIdx]!.value : null
  if (previousValue === nextValue) {
    return { previousValue, nextAttrValue: rawAttrValue }
  }
  if (nextValue === null) {
    const remaining = decls.filter((d) => d.name !== property).map((d) => d.raw)
    return { previousValue, nextAttrValue: remaining.join('; ') }
  }
  const formatted = `${property}: ${nextValue}`
  if (existingIdx !== -1) {
    const nextDecls = decls.map((d, idx) => (idx === existingIdx ? formatted : d.raw))
    return { previousValue, nextAttrValue: nextDecls.join('; ') }
  }
  const trimmed = rawAttrValue.trim()
  if (!trimmed) return { previousValue, nextAttrValue: formatted }
  const sep = trimmed.endsWith(';') ? ' ' : '; '
  return { previousValue, nextAttrValue: `${trimmed}${sep}${formatted}` }
}

/** Updates a single inline CSS property (and inserts a `data-id` if missing) byte-preservingly. */
export function patchFrameStyle(html: string, target: FrameStylePatchTarget): FrameStyleResult {
  const resolved = resolveFrameElement(parseElements(html), target)
  if (resolved.status === 'error') return resolved
  const { element, dataIdCounts } = resolved

  const needsDataId = element.dataId === undefined
  const dataId = needsDataId ? (target.newDataId ?? generateDataId(dataIdCounts)) : element.dataId!
  if (needsDataId && dataIdCounts.has(dataId)) {
    return { status: 'error', reason: 'duplicate', message: `data-id="${dataId}" already exists in Frame.` }
  }

  const normalizedValue = target.value === null ? null : target.value.trim()
  const value = normalizedValue === '' ? null : normalizedValue
  const styleAttr = element.styleAttr
  const decodedExisting = styleAttr ? decodeHtmlEntities(styleAttr.value) : ''
  const { previousValue, nextAttrValue } = applyStyleDeclaration(decodedExisting, target.property, value)
  const styleChanged = previousValue !== value

  if (!styleChanged && !needsDataId) {
    return { status: 'unchanged', html, dataId, property: target.property, previousValue, value }
  }

  let next = html
  // Apply data-id first when modifying an existing style attribute because insertAt >= styleAttr.attrEnd.
  if (styleAttr) {
    if (needsDataId) next = insertDataId(next, element, dataId)
    if (styleChanged) {
      if (!nextAttrValue) {
        next = `${next.slice(0, styleAttr.attrStart)}${next.slice(styleAttr.attrEnd)}`
      } else if (styleAttr.quoted) {
        next = `${next.slice(0, styleAttr.valueStart)}${escapeAttrValue(nextAttrValue)}${next.slice(styleAttr.valueEnd)}`
      } else {
        next = `${next.slice(0, styleAttr.valueStart)}"${escapeAttrValue(nextAttrValue)}"${next.slice(styleAttr.valueEnd)}`
      }
    }
  } else {
    let insertion = needsDataId ? ` data-id="${escapeAttrValue(dataId)}"` : ''
    if (value !== null) {
      insertion += ` style="${escapeAttrValue(`${target.property}: ${value}`)}"`
    }
    next = `${next.slice(0, element.insertAt)}${insertion}${next.slice(element.insertAt)}`
  }
  return { status: 'patched', html: next, dataId, property: target.property, previousValue, value }
}

/** Deletes the targeted element byte-preservingly, returning the exact deleted slice and offset for undo. */
export function patchFrameDelete(html: string, target: FramePatchTarget): FrameDeleteResult {
  const resolved = resolveFrameElement(parseElements(html), target)
  if (resolved.status === 'error') return resolved
  const { element } = resolved
  const start = element.openTagStart
  const isVoidOrSelfClosing = element.selfClosing || VOID_TAGS.has(element.tag)
  const end = isVoidOrSelfClosing ? element.openTagCloseEnd : (element.closeTagEnd ?? element.openTagCloseEnd)
  const deletedHtml = html.slice(start, end)
  return {
    status: 'patched',
    html: `${html.slice(0, start)}${html.slice(end)}`,
    ...(element.dataId !== undefined ? { dataId: element.dataId } : {}),
    offset: start,
    deletedHtml,
  }
}

/** Restores a previously deleted HTML slice at its exact byte offset, refusing duplicate data-id collisions. */
export function patchFrameRestore(html: string, target: FrameRestoreTarget): FrameRestoreResult {
  if (!Number.isInteger(target.offset) || target.offset < 0 || target.offset > html.length) {
    return {
      status: 'error',
      reason: 'missing',
      message: `Cannot restore element: offset ${target.offset} is outside the current Frame.`,
    }
  }
  const existingIds = countDataIds(parseElements(html))
  const incomingIds = countDataIds(parseElements(target.html))
  if (target.dataId !== undefined) incomingIds.set(target.dataId, (incomingIds.get(target.dataId) ?? 0) + 1)
  for (const id of incomingIds.keys()) {
    if (existingIds.has(id)) {
      return {
        status: 'error',
        reason: 'duplicate',
        message: `Cannot restore element: data-id="${id}" already exists in the current Frame.`,
      }
    }
  }
  return {
    status: 'patched',
    html: `${html.slice(0, target.offset)}${target.html}${html.slice(target.offset)}`,
  }
}

/** Re-reads the Frame file inside `<project>/design/` and patches a single style property in place. */
export function patchFrameFileStyle(
  projectFolder: string,
  frameFile: string,
  target: FrameStylePatchTarget,
): FrameStylePatchResult {
  const result = withFrameFile(projectFolder, frameFile, (current) => patchFrameStyle(current, target))
  if (result.status === 'error') return result
  return {
    status: result.status,
    dataId: result.dataId,
    property: result.property,
    previousValue: result.previousValue,
    value: result.value,
  }
}

/** Re-reads the Frame file inside `<project>/design/` and deletes the targeted element in place. */
export function patchFrameFileDelete(
  projectFolder: string,
  frameFile: string,
  target: FramePatchTarget,
): FrameDeletePatchResult {
  const result = withFrameFile(projectFolder, frameFile, (current) => patchFrameDelete(current, target))
  if (result.status === 'error') return result
  return {
    status: result.status,
    ...(result.dataId !== undefined ? { dataId: result.dataId } : {}),
    offset: result.offset,
    html: result.deletedHtml,
  }
}

/** Re-reads the Frame file inside `<project>/design/` and restores a previously deleted element slice. */
export function patchFrameFileRestore(
  projectFolder: string,
  frameFile: string,
  target: FrameRestoreTarget,
): FrameRestorePatchResult {
  const result = withFrameFile(projectFolder, frameFile, (current) => patchFrameRestore(current, target))
  if (result.status === 'error') return result
  return {
    status: result.status,
    ...(target.dataId !== undefined ? { dataId: target.dataId } : {}),
  }
}
