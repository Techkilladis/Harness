// Minimal byte-preserving HTML Frame patcher for Canvas data-id write-back (P4.3).
// Inserts ` data-id="..."` inside the target opening tag without disturbing any other byte.
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { DESIGN_DIR_NAME, resolveCanvasAsset } from './canvas'

export interface FramePatchTarget {
  selector: string
  dataId?: string
  newDataId?: string
}

export type FramePatchResult =
  | { status: 'unchanged' | 'patched'; html: string; dataId: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

export type FrameFilePatchResult =
  | { status: 'unchanged' | 'patched'; dataId: string }
  | { status: 'error'; reason: 'missing' | 'duplicate'; message: string }

interface ParsedElement {
  tag: string
  id?: string
  dataId?: string
  classes: Set<string>
  parent: ParsedElement | null
  nthOfType: number
  /** Exact offset before `>` or `/>` (preserving whitespace before `/>`). */
  insertAt: number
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
  const attrRe = /\[data-id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+))\]/gi
  for (const match of rest.matchAll(attrRe)) {
    part.dataId = match[1] ?? match[2] ?? match[3]?.trim()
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
    const classes = new Set<string>()
    let selfClosing = false
    let tagEnd = -1
    let insertAt = -1

    while (cursor < len) {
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
      if (html[cursor] === '=') {
        cursor++
        while (cursor < len && /\s/.test(html[cursor]!)) cursor++
        const q = html[cursor]
        if (q === '"' || q === "'") {
          cursor++
          const valStart = cursor
          while (cursor < len && html[cursor] !== q) cursor++
          attrValue = html.slice(valStart, cursor)
          if (cursor < len) cursor++
        } else {
          const valStart = cursor
          while (cursor < len && !/[\s>]/.test(html[cursor]!)) cursor++
          attrValue = html.slice(valStart, cursor)
        }
      } else if (cursor === attrStart) {
        cursor++
      }

      if (attrName === 'id') id = attrValue
      else if (attrName === 'data-id') dataId = attrValue
      else if (attrName === 'class') {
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

    const el: ParsedElement = { tag, id, dataId, classes, parent, nthOfType, insertAt }
    elements.push(el)
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(el)

    i = tagEnd + 1
    if (!selfClosing && RAW_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'gi')
      closeRe.lastIndex = i
      const closeMatch = closeRe.exec(html)
      if (closeMatch) {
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

/** Ensures the targeted element has a unique `data-id`, inserting one byte-preservingly if missing. */
export function patchFrameAddDataId(html: string, target: FramePatchTarget): FramePatchResult {
  const elements = parseElements(html)
  const dataIdCounts = countDataIds(elements)

  if (target.dataId !== undefined) {
    const count = dataIdCounts.get(target.dataId) ?? 0
    if (count === 0) {
      return { status: 'error', reason: 'missing', message: `Element with data-id="${target.dataId}" not found.` }
    }
    if (count > 1) {
      return { status: 'error', reason: 'duplicate', message: `Duplicate data-id="${target.dataId}" found (${count} elements).` }
    }
    return { status: 'unchanged', html, dataId: target.dataId }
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
    return { status: 'unchanged', html, dataId: matched.dataId }
  }

  const dataId = target.newDataId ?? generateDataId(dataIdCounts)
  if (dataIdCounts.has(dataId)) {
    return { status: 'error', reason: 'duplicate', message: `data-id="${dataId}" already exists in Frame.` }
  }
  const insertion = ` data-id="${escapeAttrValue(dataId)}"`
  return {
    status: 'patched',
    html: `${html.slice(0, matched.insertAt)}${insertion}${html.slice(matched.insertAt)}`,
    dataId,
  }
}

/** Re-reads the Frame file inside `<project>/design/` and patches a `data-id` in place if missing. */
export function patchFrameFileDataId(
  projectFolder: string,
  frameFile: string,
  target: FramePatchTarget,
): FrameFilePatchResult {
  const relative = frameFile.replace(/\\/g, '/').replace(/^\/+/, '')
  const assetPath = relative.startsWith(`${DESIGN_DIR_NAME}/`) ? relative.slice(DESIGN_DIR_NAME.length + 1) : relative
  const asset = resolveCanvasAsset(projectFolder, `/${assetPath}`)
  if (!asset || !asset.isFrame) {
    return { status: 'error', reason: 'missing', message: `Frame "${frameFile}" not found in design/.` }
  }
  const current = readFileSync(asset.path, 'utf8')
  const result = patchFrameAddDataId(current, target)
  if (result.status === 'error') return result
  if (result.status === 'patched') writeFileSync(asset.path, result.html, 'utf8')
  return { status: result.status, dataId: result.dataId }
}
