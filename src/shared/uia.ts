// Pure UIA types, selector/ancestor formatting, and frozen-tree target resolution (P2.10).
import type {
  AnnotationGesture,
  FrozenTree,
  Rect,
  ResolvedTarget,
  TreeNode,
  ViewportSize,
} from './annotations'
import { resolveGesture } from './annotations'

export interface UiaAncestor {
  automationId: string
  controlType: string
  name: string
  rect?: Rect
}

export interface UiaElementInfo extends UiaAncestor {
  rect: Rect
  ancestorPath: UiaAncestor[]
}

export interface UiaNode extends UiaAncestor {
  id: number
  parentId?: number | null
  rect: Rect
  depth: number
  order: number
}

export interface UiaTree {
  windowTitle: string
  processName: string
  viewport: ViewportSize
  nodes: UiaNode[]
}

/** Formats a concise display label for a UIA element (`Name (ControlType)` or `ControlType`). */
export function formatUiaElementLabel(el: UiaAncestor): string {
  const controlType = el.controlType.trim() || 'Custom'
  const name = el.name.trim()
  return name ? `${name} (${controlType})` : controlType
}

/** Formats a compact, stable selector for a UIA element. */
export function formatUiaSelector(el: UiaAncestor): string {
  const controlType = el.controlType.trim() || 'Custom'
  const automationId = el.automationId.trim()
  if (automationId) return `#${automationId}`
  const name = el.name.trim()
  if (name) return `${controlType}[name="${name.replace(/"/g, '\\"')}"]`
  return controlType
}

/** Formats a single ancestor segment for breadcrumb paths. */
function formatUiaSegment(seg: UiaAncestor): string {
  const controlType = seg.controlType.trim() || 'Custom'
  const automationId = seg.automationId.trim()
  return automationId ? `${controlType}#${automationId}` : controlType
}

/** Formats the UIA ancestor path (and optionally the leaf element) as path segment strings. */
function formatUiaPathParts(ancestors: readonly UiaAncestor[], leaf?: UiaAncestor): string[] {
  const parts = ancestors.map(formatUiaSegment)
  if (leaf) parts.push(formatUiaSegment(leaf))
  return parts
}

/** Formats the UIA ancestor path (and optionally the leaf element) as a readable breadcrumb. */
export function formatUiaAncestorPath(ancestors: readonly UiaAncestor[], leaf?: UiaAncestor): string {
  return formatUiaPathParts(ancestors, leaf).join(' > ')
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Formats a compact XML-like summary for Annotation outerHtml. */
export function formatUiaOuterHtml(el: UiaAncestor): string {
  const tag = (el.controlType.trim() || 'Custom').replace(/[^A-Za-z0-9_.-]/g, '') || 'Custom'
  const attrs: string[] = []
  if (el.automationId.trim()) attrs.push(`AutomationId="${escapeXmlAttr(el.automationId.trim())}"`)
  if (el.name.trim()) attrs.push(`Name="${escapeXmlAttr(el.name.trim())}"`)
  return attrs.length > 0 ? `<${tag} ${attrs.join(' ')} />` : `<${tag} />`
}

/** Builds the ordered ancestor chain from root down to the parent of `node`. */
export function getUiaNodeAncestors(tree: UiaTree, node: UiaNode): UiaAncestor[] {
  const byId = new Map<number, UiaNode>()
  for (const n of tree.nodes) byId.set(n.id, n)
  const ancestors: UiaAncestor[] = []
  let parentId = node.parentId
  const seen = new Set<number>()
  while (parentId != null && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = byId.get(parentId)
    if (!parent) break
    ancestors.push({
      automationId: parent.automationId,
      controlType: parent.controlType,
      name: parent.name,
    })
    parentId = parent.parentId
  }
  ancestors.reverse()
  return ancestors
}

/** Converts a recorded or live UIA JSON tree into the shared FrozenTree used by resolveGesture. */
export function uiaTreeToFrozenTree(tree: UiaTree): FrozenTree {
  const url = `windows://${encodeURIComponent(tree.processName.trim() || tree.windowTitle.trim() || 'window')}`
  const nodes: TreeNode[] = tree.nodes.map((n) => ({
    id: n.id,
    parentId: n.parentId ?? null,
    tag: n.controlType.trim().toLowerCase() || 'custom',
    selector: formatUiaSelector(n),
    ...(n.name.trim() ? { text: n.name.trim() } : {}),
    outerHtml: formatUiaOuterHtml(n),
    rect: n.rect,
    depth: n.depth,
    order: n.order,
  }))
  return {
    url,
    viewport: tree.viewport,
    nodes,
  }
}

export interface UiaResolvedTarget extends ResolvedTarget {
  element?: UiaElementInfo
  ancestorPath?: string
}

/** Resolves a gesture against a recorded UIA tree using the shared Annotation target contract. */
export function resolveUiaGesture(tree: UiaTree, gesture: AnnotationGesture): UiaResolvedTarget {
  const frozen = uiaTreeToFrozenTree(tree)
  const resolved = resolveGesture(frozen, gesture)
  if (!resolved.node) return resolved
  const uiaNode = tree.nodes.find((n) => n.id === resolved.node!.id)
  if (!uiaNode) return resolved
  const ancestors = getUiaNodeAncestors(tree, uiaNode)
  const element: UiaElementInfo = {
    automationId: uiaNode.automationId,
    controlType: uiaNode.controlType,
    name: uiaNode.name,
    rect: uiaNode.rect,
    ancestorPath: ancestors,
  }
  return {
    ...resolved,
    element,
    ancestorPath: formatUiaAncestorPath(ancestors, element),
  }
}

export interface WindowsElementCandidate {
  selector: string
  outerHtml: string
  uiaPath: string[]
  /** Element bounds normalized to [0..1] of the target window. */
  normalizedRect: Rect
}

export interface WindowsElementHit extends WindowsElementCandidate {
  element: UiaElementInfo
  /** Walkable candidates from root ancestor down to the leaf element (when ancestor rects are present). */
  ancestors?: WindowsElementCandidate[]
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function normalizeRectToWindow(rect: Rect, windowBounds: Rect): Rect {
  const winW = Math.max(1, windowBounds.width)
  const winH = Math.max(1, windowBounds.height)
  const x = clamp01((rect.x - windowBounds.x) / winW)
  const y = clamp01((rect.y - windowBounds.y) / winH)
  const width = Math.min(1 - x, clamp01(rect.width / winW))
  const height = Math.min(1 - y, clamp01(rect.height / winH))
  return { x, y, width, height }
}

function toCandidate(
  item: UiaAncestor,
  rect: Rect,
  uiaPath: string[],
  windowBounds: Rect,
): WindowsElementCandidate {
  return {
    selector: formatUiaSelector(item),
    outerHtml: formatUiaOuterHtml(item),
    uiaPath,
    normalizedRect: normalizeRectToWindow(rect, windowBounds),
  }
}

/** Converts a live UIA ElementFromPoint result into a renderer-ready WindowsElementHit. */
export function uiaElementToHit(el: UiaElementInfo, windowBounds: Rect): WindowsElementHit {
  const uiaPath = formatUiaPathParts(el.ancestorPath, el)
  const leaf = toCandidate(el, el.rect, uiaPath, windowBounds)
  const hasAncestorRects = el.ancestorPath.length > 0 && el.ancestorPath.every((a) => a.rect !== undefined)
  const ancestors = hasAncestorRects
    ? [
        ...el.ancestorPath.map((a, idx) => toCandidate(a, a.rect!, uiaPath.slice(0, idx + 1), windowBounds)),
        leaf,
      ]
    : undefined
  return {
    ...leaf,
    ...(ancestors ? { ancestors } : {}),
    element: el,
  }
}
