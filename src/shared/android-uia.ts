// Pure Android uiautomator XML parser, selector/outerHtml formatting, and hit-testing (P2.13).
import type {
  AnnotationGesture,
  FrozenTree,
  Rect,
  ResolvedTarget,
  TreeNode,
  TreeSurface,
  ViewportSize,
} from './annotations'
import { resolveGesture, resolveTarget } from './annotations'

export interface AndroidElementAncestor {
  resourceId: string
  className: string
  text: string
  rect: Rect
}

export interface AndroidElementInfo extends AndroidElementAncestor {
  ancestorPath: AndroidElementAncestor[]
}

export interface AndroidUiNode extends AndroidElementAncestor {
  id: number
  parentId?: number | null
  depth: number
  order: number
  /** Where its parent draws it among its siblings; missing on Android versions that don't report it. */
  drawingOrder?: number
  /** It shows or does something itself, rather than only laying out others. */
  content?: boolean
}

export interface AndroidUiTree {
  deviceId?: string
  viewport: ViewportSize
  nodes: AndroidUiNode[]
}

export interface AndroidElementCandidate {
  selector: string
  outerHtml: string
  normalizedRect: Rect
  reactPath?: string[]
  source?: string
}

export interface AndroidElementHit extends AndroidElementCandidate {
  element: AndroidElementInfo
  /** Walkable candidates from root ancestor down to the leaf element. */
  ancestors?: AndroidElementCandidate[]
}

const BOUNDS_RE = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/
const NODE_TOKEN_RE = /<node\b([^>]*?)(\/?)>|<\/node>/g
const ATTR_RE = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity === 'amp') return '&'
    if (entity === 'lt') return '<'
    if (entity === 'gt') return '>'
    if (entity === 'quot') return '"'
    if (entity === 'apos') return "'"
    if (entity.startsWith('#x')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : match
    }
    return match
  })
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Parses Android uiautomator bounds `"[x1,y1][x2,y2]"` into a Rect. */
export function parseAndroidBounds(bounds: string): Rect | null {
  const match = BOUNDS_RE.exec(bounds.trim())
  if (!match) return null
  const x1 = Number(match[1])
  const y1 = Number(match[2])
  const x2 = Number(match[3])
  const y2 = Number(match[4])
  if (x2 <= x1 || y2 <= y1) return null
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

function shortClassName(className: string): string {
  const trimmed = className.trim()
  if (!trimmed) return 'View'
  const dot = trimmed.lastIndexOf('.')
  return dot >= 0 ? trimmed.slice(dot + 1) || 'View' : trimmed
}

export function shortResourceId(resourceId: string): string {
  const trimmed = resourceId.trim()
  const marker = trimmed.indexOf(':id/')
  return marker >= 0 ? trimmed.slice(marker + 4) : trimmed
}

function formatBoundsAttr(rect: Rect): string {
  return `[${Math.round(rect.x)},${Math.round(rect.y)}][${Math.round(rect.x + rect.width)},${Math.round(rect.y + rect.height)}]`
}

/** A view with something to see or press; the rest is layout, which Android doesn't tell us is see-through or not. */
function isAndroidContent(attrs: Record<string, string>): boolean {
  return (
    Boolean(attrs.text?.trim() || attrs['content-desc']?.trim()) ||
    ['clickable', 'long-clickable', 'checkable'].some((name) => attrs[name] === 'true') ||
    /(Text|Image|Button|Video|Surface|WebView|Switch|Progress|SeekBar)/.test(shortClassName(attrs.class ?? ''))
  )
}

/** A layout this much of the screen or more is a wrapper, not a card or sheet that hides what is behind it. */
const WRAPPER_AREA_RATIO = 0.8

/** Paint order and surface of each node: views are drawn parent first, then children by `drawing-order`. */
function androidLayers(tree: AndroidUiTree): Map<number, { paint: number; surface: TreeSurface }> {
  const children = new Map<number | null, AndroidUiNode[]>()
  for (const node of tree.nodes) {
    const parentId = node.parentId ?? null
    const siblings = children.get(parentId)
    if (siblings) siblings.push(node)
    else children.set(parentId, [node])
  }
  const layers = new Map<number, { paint: number; surface: TreeSurface }>()
  const screen = tree.viewport.width * tree.viewport.height
  /** Returns whether there is content in `node` or below it. */
  const visit = (node: AndroidUiNode): boolean => {
    const layer = { paint: layers.size, surface: 'clear' as TreeSurface }
    layers.set(node.id, layer)
    const below = [...(children.get(node.id) ?? [])].sort((a, b) => (a.drawingOrder ?? 0) - (b.drawingOrder ?? 0))
    const holdsContent = below.map(visit).some(Boolean)
    const isCard = holdsContent && node.rect.width * node.rect.height < screen * WRAPPER_AREA_RATIO
    if (node.content || isCard) layer.surface = 'solid'
    return Boolean(node.content) || holdsContent
  }
  for (const root of children.get(null) ?? []) visit(root)
  return layers
}

/** Parses `uiautomator dump` XML output into an ordered AndroidUiTree. */
export function parseUiAutomatorXml(
  xml: string,
  deviceId?: string,
  viewportOverride?: ViewportSize | null,
): AndroidUiTree {
  const start = xml.indexOf('<hierarchy')
  if (start === -1) return { ...(deviceId ? { deviceId } : {}), viewport: { width: 0, height: 0 }, nodes: [] }
  const end = xml.indexOf('</hierarchy>', start)
  const slice = end === -1 ? xml.slice(start) : xml.slice(start, end + '</hierarchy>'.length)

  const nodes: AndroidUiNode[] = []
  const stack: number[] = []
  let maxRight = 0
  let maxBottom = 0
  let nextId = 1

  NODE_TOKEN_RE.lastIndex = 0
  let token: RegExpExecArray | null
  while ((token = NODE_TOKEN_RE.exec(slice)) !== null) {
    if (token[0] === '</node>') {
      stack.pop()
      continue
    }
    const rawAttrs = token[1] ?? ''
    const selfClosing = token[2] === '/'
    const attrs: Record<string, string> = {}
    ATTR_RE.lastIndex = 0
    let attr: RegExpExecArray | null
    while ((attr = ATTR_RE.exec(rawAttrs)) !== null) {
      attrs[attr[1]!] = decodeXmlEntities(attr[2] ?? attr[3] ?? '')
    }

    const rect = parseAndroidBounds(attrs.bounds ?? '')
    if (!rect) {
      if (!selfClosing) stack.push(-1)
      continue
    }

    const id = nextId++
    const parentId = [...stack].reverse().find((entry) => entry > 0) ?? null
    const depth = stack.filter((entry) => entry > 0).length
    const order = nodes.length

    maxRight = Math.max(maxRight, rect.x + rect.width)
    maxBottom = Math.max(maxBottom, rect.y + rect.height)

    nodes.push({
      id,
      parentId,
      resourceId: attrs['resource-id'] ?? '',
      className: attrs.class ?? '',
      text: attrs.text ?? '',
      rect,
      depth,
      order,
      ...(attrs['drawing-order'] ? { drawingOrder: Number(attrs['drawing-order']) || 0 } : {}),
      ...(isAndroidContent(attrs) ? { content: true } : {}),
    })

    if (!selfClosing) stack.push(id)
  }

  const viewport =
    viewportOverride && viewportOverride.width > 0 && viewportOverride.height > 0
      ? viewportOverride
      : { width: maxRight, height: maxBottom }

  return {
    ...(deviceId ? { deviceId } : {}),
    viewport,
    nodes,
  }
}

/** Formats a concise selector: `#id`, `Class[text="..."]`, or short `Class`. */
export function formatAndroidSelector(el: Pick<AndroidElementAncestor, 'resourceId' | 'className' | 'text'>): string {
  const resId = el.resourceId.trim()
  if (resId) return `#${shortResourceId(resId)}`
  const cls = shortClassName(el.className)
  const text = el.text.trim()
  if (text) return `${cls}[text="${text.replace(/"/g, '\\"')}"]`
  return cls
}

/** Formats a readable Android element label (e.g. `Increment (Button)`), or undefined when unnamed. */
export function formatAndroidElementLabel(el: Pick<AndroidElementAncestor, 'className' | 'text'>): string | undefined {
  const text = el.text.trim()
  return text ? `${text} (${shortClassName(el.className)})` : undefined
}

/** Formats the Android ancestor chain from root down to the target element. */
export function formatAndroidAncestorPath(
  ancestors: readonly Pick<AndroidElementAncestor, 'resourceId' | 'className' | 'text'>[],
  target?: Pick<AndroidElementAncestor, 'resourceId' | 'className' | 'text'>,
): string {
  const chain = target ? [...ancestors, target] : ancestors
  return chain.map((node) => formatAndroidSelector(node)).join(' > ')
}

/** Formats a compact XML element summary capturing resource-id, class, text, and bounds. */
export function formatAndroidOuterHtml(el: AndroidElementAncestor): string {
  const tag = shortClassName(el.className).replace(/[^A-Za-z0-9_.-]/g, '') || 'View'
  const attrs: string[] = []
  if (el.resourceId.trim()) attrs.push(`resource-id="${escapeXmlAttr(el.resourceId.trim())}"`)
  if (el.className.trim()) attrs.push(`class="${escapeXmlAttr(el.className.trim())}"`)
  if (el.text.trim()) attrs.push(`text="${escapeXmlAttr(el.text.trim())}"`)
  attrs.push(`bounds="${formatBoundsAttr(el.rect)}"`)
  return `<${tag} ${attrs.join(' ')} />`
}

/** Builds the ordered ancestor chain from root down to the parent of `node`. */
export function getAndroidNodeAncestors(tree: AndroidUiTree, node: AndroidUiNode): AndroidElementAncestor[] {
  const byId = new Map<number, AndroidUiNode>()
  for (const n of tree.nodes) byId.set(n.id, n)
  const ancestors: AndroidElementAncestor[] = []
  let parentId = node.parentId
  const seen = new Set<number>()
  while (parentId != null && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = byId.get(parentId)
    if (!parent) break
    ancestors.push({
      resourceId: parent.resourceId,
      className: parent.className,
      text: parent.text,
      rect: parent.rect,
    })
    parentId = parent.parentId
  }
  ancestors.reverse()
  return ancestors
}

/** Converts an AndroidUiTree into the shared FrozenTree used by resolveGesture. */
export function androidUiTreeToFrozenTree(tree: AndroidUiTree): FrozenTree {
  const url = `android://${encodeURIComponent(tree.deviceId?.trim() || 'android')}`
  const layers = androidLayers(tree)
  const nodes: TreeNode[] = tree.nodes.map((n) => ({
    id: n.id,
    parentId: n.parentId ?? null,
    tag: shortClassName(n.className).toLowerCase(),
    selector: formatAndroidSelector(n),
    ...(n.text.trim() ? { text: n.text.trim() } : {}),
    outerHtml: formatAndroidOuterHtml(n),
    rect: n.rect,
    depth: n.depth,
    order: n.order,
    ...layers.get(n.id),
  }))
  return { url, viewport: tree.viewport, nodes }
}

export interface AndroidResolvedTarget extends ResolvedTarget {
  element?: AndroidElementInfo
  reactPath?: string[]
  source?: string
}

/** Resolves a gesture against a uiautomator tree using the shared Annotation target contract. */
export function resolveAndroidGesture(tree: AndroidUiTree, gesture: AnnotationGesture): AndroidResolvedTarget {
  const frozen = androidUiTreeToFrozenTree(tree)
  const resolved = resolveGesture(frozen, gesture)
  if (!resolved.node) return resolved
  const node = tree.nodes.find((n) => n.id === resolved.node!.id)
  if (!node) return resolved
  const element: AndroidElementInfo = {
    resourceId: node.resourceId,
    className: node.className,
    text: node.text,
    rect: node.rect,
    ancestorPath: getAndroidNodeAncestors(tree, node),
  }
  return { ...resolved, element }
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function normalizeRectToViewport(rect: Rect, viewport: ViewportSize): Rect {
  const w = Math.max(1, viewport.width)
  const h = Math.max(1, viewport.height)
  const x = clamp01(rect.x / w)
  const y = clamp01(rect.y / h)
  return {
    x,
    y,
    width: Math.min(1 - x, clamp01(rect.width / w)),
    height: Math.min(1 - y, clamp01(rect.height / h)),
  }
}

function toCandidate(item: AndroidElementAncestor, viewport: ViewportSize): AndroidElementCandidate {
  return {
    selector: formatAndroidSelector(item),
    outerHtml: formatAndroidOuterHtml(item),
    normalizedRect: normalizeRectToViewport(item.rect, viewport),
  }
}

/** Converts a hit node and its ancestors into a renderer-ready AndroidElementHit. */
export function androidNodeToHit(tree: AndroidUiTree, node: AndroidUiNode): AndroidElementHit {
  const ancestorPath = getAndroidNodeAncestors(tree, node)
  const element: AndroidElementInfo = {
    resourceId: node.resourceId,
    className: node.className,
    text: node.text,
    rect: node.rect,
    ancestorPath,
  }
  const leaf = toCandidate(element, tree.viewport)
  const ancestors = ancestorPath.length > 0
    ? [...ancestorPath.map((a) => toCandidate(a, tree.viewport)), leaf]
    : undefined
  return {
    ...leaf,
    ...(ancestors ? { ancestors } : {}),
    element,
  }
}

/** Hit-tests normalized [0..1] viewport coordinates against an AndroidUiTree. */
export function hitTestAndroidUiTree(tree: AndroidUiTree, nx: number, ny: number): AndroidElementHit | null {
  if (tree.nodes.length === 0 || tree.viewport.width <= 0 || tree.viewport.height <= 0) return null
  const point = {
    x: clamp01(nx) * tree.viewport.width,
    y: clamp01(ny) * tree.viewport.height,
  }
  const hit = resolveTarget(androidUiTreeToFrozenTree(tree), point)
  if (!hit) return null
  const node = tree.nodes.find((n) => n.id === hit.id)
  if (!node) return null
  return androidNodeToHit(tree, node)
}
