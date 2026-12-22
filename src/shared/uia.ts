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
}

export interface UiaElementInfo {
  automationId: string
  controlType: string
  name: string
  rect: Rect
  ancestorPath: UiaAncestor[]
}

export interface UiaNode {
  id: number
  parentId?: number | null
  automationId: string
  controlType: string
  name: string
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

/** Formats a compact, stable selector for a UIA element. */
export function formatUiaSelector(el: Pick<UiaElementInfo, 'automationId' | 'controlType' | 'name'>): string {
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

/** Formats the UIA ancestor path (and optionally the leaf element) as a readable breadcrumb. */
export function formatUiaAncestorPath(
  ancestors: readonly UiaAncestor[],
  leaf?: Pick<UiaElementInfo, 'automationId' | 'controlType' | 'name'>,
): string {
  const parts = ancestors.map(formatUiaSegment)
  if (leaf) parts.push(formatUiaSegment(leaf))
  return parts.join(' > ')
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Formats a compact XML-like summary for Annotation outerHtml. */
export function formatUiaOuterHtml(el: Pick<UiaElementInfo, 'automationId' | 'controlType' | 'name'>): string {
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

export interface WindowsElementHit {
  selector: string
  outerHtml: string
  uiaPath: string[]
  /** Element bounds normalized to [0..1] of the target window. */
  normalizedRect: Rect
  element: UiaElementInfo
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** Converts a live UIA ElementFromPoint result into a renderer-ready WindowsElementHit. */
export function uiaElementToHit(el: UiaElementInfo, windowBounds: Rect): WindowsElementHit {
  const winW = Math.max(1, windowBounds.width)
  const winH = Math.max(1, windowBounds.height)
  const nx = clamp01((el.rect.x - windowBounds.x) / winW)
  const ny = clamp01((el.rect.y - windowBounds.y) / winH)
  const nw = clamp01(el.rect.width / winW)
  const nh = clamp01(el.rect.height / winH)
  const uiaPath = [...el.ancestorPath.map(formatUiaSegment), formatUiaSegment(el)]
  return {
    selector: formatUiaSelector(el),
    outerHtml: formatUiaOuterHtml(el),
    uiaPath,
    normalizedRect: { x: nx, y: ny, width: nw, height: nh },
    element: el,
  }
}

/** Maps a live ElementFromPoint result and window bounds into Annotation payload fields. */
export function uiaElementToAnnotationFields(
  el: UiaElementInfo,
  windowBounds: Rect,
  scaleX = 1,
  scaleY = 1,
): {
  selector: string
  outerHtml: string
  source: string
  rect: Rect
} {
  return {
    selector: formatUiaSelector(el),
    outerHtml: formatUiaOuterHtml(el),
    source: formatUiaAncestorPath(el.ancestorPath, el),
    rect: {
      x: Math.round((el.rect.x - windowBounds.x) * scaleX),
      y: Math.round((el.rect.y - windowBounds.y) * scaleY),
      width: Math.max(1, Math.round(el.rect.width * scaleX)),
      height: Math.max(1, Math.round(el.rect.height * scaleY)),
    },
  }
}
