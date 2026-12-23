// Annotations: frozen DOM tree hit-testing, target resolution, delivery, and pin lifecycle (P2.1–P2.5).

export type AnnotationKind = 'element' | 'region' | 'point' | 'frame'
export type AnnotationStatus = 'unsent' | 'sent'

export const DEFAULT_FALLBACK_REGION_SIZE = 48
export const SMALL_REGION_AREA_RATIO = 0.25
export const MAX_ANNOTATION_IMAGES = 6

export interface ViewportSize {
  width: number
  height: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface TreeNode {
  id: number
  parentId?: number | null
  tag: string
  selector: string
  dataId?: string
  /** First non-empty direct text child node, trimmed, when present. */
  text?: string
  outerHtml: string
  rect: Rect
  depth: number
  /** Pre-order DOM index; breaks depth ties in favor of the later (topmost) sibling. */
  order: number
  /** Position in the order the screen is painted: higher is on top. Missing when the source can't tell. */
  paint?: number
  /** What the element puts on screen; "clear" when missing. */
  surface?: TreeSurface
  /** The part of `rect` its scrolling or clipping ancestors leave visible, when that is less than all of it. */
  visible?: Rect
}

/**
 * "solid" hides what is behind it (a background, text, an image); "clear" is see-through layout; "ghost" is
 * see-through or decorative and lets the mouse through, so it is never what the user points at.
 */
export type TreeSurface = 'solid' | 'clear' | 'ghost'

export interface FrozenTree {
  url: string
  viewport: ViewportSize
  nodes: TreeNode[]
}

export interface StageFreezeResult {
  image: string
  tree: FrozenTree
}

export interface OverlayPin {
  id: number
  kind?: AnnotationKind
  status?: AnnotationStatus
  selector: string
  rect: Rect
  url: string
  comment: string
}

interface AnnotationBase {
  selector: string
  rect: Rect
  url: string
  viewport: ViewportSize
  comment: string
}

export interface RawReactSource {
  debugStack?: string
  debugSource?: { fileName: string; lineNumber: number }
}

export type OverlayAnnotationPayload =
  | (AnnotationBase & {
      kind: 'element'
      outerHtml: string
      computedStyles?: Record<string, string>
      reactPath?: string[]
      uiaPath?: string[]
      /** Resolved source location as `file:line`, or Canvas Frame path (`design/*.html`). */
      source?: string
      frame?: string
      dataId?: string
    })
  | (AnnotationBase & {
      kind: 'region'
      elements?: string[]
      frame?: string
    })
  | (AnnotationBase & {
      kind: 'point'
      hintSelector?: string
      frame?: string
    })
  | (AnnotationBase & {
      kind: 'frame'
      frame: string
    })

export type LiveAnnotateSubmission = OverlayAnnotationPayload & {
  /** Data URL of the Stage Snapshot captured for this Annotation. */
  snapshot: string
}

export type LiveAnnotateEvent =
  | { type: 'add'; annotation: LiveAnnotateSubmission }
  | { type: 'detached'; url: string; ids: number[] }
  | { type: 'exit' }

export type AnnotationRecord = LiveAnnotateSubmission & {
  id: number
  timestamp: number
}

export type Annotation = AnnotationRecord & {
  panelId: string
  status?: AnnotationStatus
}

export type AnnotationGesture =
  | { type: 'click'; point: Point; altScrollSteps?: number }
  | { type: 'drag'; start: Point; end: Point }
  | { type: 'point'; point: Point }
  | { type: 'frame'; frame: string }

export interface ResolvedTarget {
  kind: AnnotationKind
  selector: string
  rect: Rect
  node?: TreeNode
  elements?: string[]
  hintSelector?: string
}

function covers({ x, y, width, height }: Rect, point: Point): boolean {
  return point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height
}

function isInside(node: TreeNode, ancestor: TreeNode, byId: ReadonlyMap<number, TreeNode>): boolean {
  let parentId = node.parentId
  while (parentId != null) {
    if (parentId === ancestor.id) return true
    parentId = byId.get(parentId)?.parentId
  }
  return false
}

/**
 * Hit-tests a frozen tree snapshot at a viewport point: what the user sees there wins, so an element in a popup beats
 * whatever the popup covers, however deeply that is nested.
 */
export function resolveTarget(tree: FrozenTree, point: Point): TreeNode | null {
  if (!tree.nodes.some((node) => node.paint !== undefined)) return resolveDeepest(tree, point)
  const stack = tree.nodes
    .filter((node) => (node.visible ? node.visible.width > 0 && node.visible.height > 0 : true) && covers(node.visible ?? node.rect, point))
    .sort((a, b) => (b.paint ?? -1) - (a.paint ?? -1))
  const solidAt = stack.findIndex((node) => node.surface === 'solid')
  const inFront = stack.slice(0, solidAt === -1 ? undefined : solidAt).filter((node) => node.surface !== 'ghost')
  const solid = stack[solidAt]
  if (!solid) return inFront[0] ?? null
  // See-through layout on top of the solid element counts only if it is part of it (a row in a card).
  const byId = new Map(tree.nodes.map((node) => [node.id, node]))
  return inFront.find((node) => isInside(node, solid, byId)) ?? solid
}

/** Without paint order, the deepest element is the best guess (ties by later DOM order). */
function resolveDeepest(tree: FrozenTree, point: Point): TreeNode | null {
  let best: TreeNode | null = null
  for (const node of tree.nodes) {
    if (!covers(node.rect, point)) continue
    if (!best || node.depth > best.depth || (node.depth === best.depth && node.order > best.order)) {
      best = node
    }
  }
  return best
}

export function normalizeRect(start: Point, end: Point): Rect {
  const x = Math.round(Math.min(start.x, end.x))
  const y = Math.round(Math.min(start.y, end.y))
  const width = Math.round(Math.abs(end.x - start.x))
  const height = Math.round(Math.abs(end.y - start.y))
  return { x, y, width, height }
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}

/** Returns a centered square fallback region clamped to the viewport. */
export function fallbackRegionAround(
  point: Point,
  viewport: ViewportSize,
  size = DEFAULT_FALLBACK_REGION_SIZE,
): Rect {
  const width = Math.min(size, Math.max(0, viewport.width))
  const height = Math.min(size, Math.max(0, viewport.height))
  const x = Math.round(Math.min(Math.max(0, point.x - width / 2), Math.max(0, viewport.width - width)))
  const y = Math.round(Math.min(Math.max(0, point.y - height / 2), Math.max(0, viewport.height - height)))
  return { x, y, width, height }
}

/** True when a region covers less than ~25% of the Stage viewport. */
export function isSmallRegion(rect: Rect, viewport: ViewportSize): boolean {
  const viewportArea = viewport.width * viewport.height
  if (viewportArea <= 0 || rect.width <= 0 || rect.height <= 0) return false
  return (rect.width * rect.height) / viewportArea < SMALL_REGION_AREA_RATIO
}

/** False when something else covers the middle of the element (it is behind a popup) or it is clipped away. */
function isShowing(tree: FrozenTree, node: TreeNode, byId: ReadonlyMap<number, TreeNode>): boolean {
  if (node.paint === undefined) return true
  const { x, y, width, height } = node.visible ?? node.rect
  if (width <= 0 || height <= 0) return false
  const hit = resolveTarget(tree, { x: x + width / 2, y: y + height / 2 })
  return !hit || hit.id === node.id || isInside(hit, node, byId) || isInside(node, hit, byId)
}

/** Returns the shallowest visible elements from the frozen tree fully contained inside `rect`. */
export function resolveRegionElements(tree: FrozenTree, rect: Rect): TreeNode[] {
  const byId = new Map(tree.nodes.map((node) => [node.id, node]))
  const contained = tree.nodes.filter((node) => rectContains(rect, node.rect) && isShowing(tree, node, byId))
  return contained.filter((node) => !contained.some((other) => other.id !== node.id && other.depth < node.depth && rectContains(other.rect, node.rect)))
}

function walkUp(tree: FrozenTree, start: TreeNode, steps: number): TreeNode {
  if (steps <= 0) return start
  const byId = new Map(tree.nodes.map((node) => [node.id, node]))
  let current = start
  for (let i = 0; i < steps; i++) {
    if (current.parentId == null) break
    const parent = byId.get(current.parentId)
    if (!parent) break
    current = parent
  }
  return current
}

export function formatRegionLabel(rect: Rect): string {
  return `region (${rect.width}×${rect.height} at ${rect.x},${rect.y})`
}

export function formatPointLabel(point: Point): string {
  return `point (${Math.round(point.x)},${Math.round(point.y)})`
}

export function clampRectToViewport(rect: Rect, viewport: ViewportSize): Rect {
  const x = Math.round(Math.min(Math.max(0, rect.x), Math.max(0, viewport.width)))
  const y = Math.round(Math.min(Math.max(0, rect.y), Math.max(0, viewport.height)))
  const right = Math.round(Math.min(Math.max(0, rect.x + rect.width), Math.max(0, viewport.width)))
  const bottom = Math.round(Math.min(Math.max(0, rect.y + rect.height), Math.max(0, viewport.height)))
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

/** Resolves a click, drag, point, or whole-Frame gesture against a frozen tree snapshot. */
export function resolveGesture(tree: FrozenTree, gesture: AnnotationGesture): ResolvedTarget {
  if (gesture.type === 'frame') {
    return {
      kind: 'frame',
      selector: gesture.frame,
      rect: { x: 0, y: 0, width: tree.viewport.width, height: tree.viewport.height },
    }
  }
  if (gesture.type === 'drag') {
    const rect = clampRectToViewport(normalizeRect(gesture.start, gesture.end), tree.viewport)
    const elements = resolveRegionElements(tree, rect).map((node) => node.selector)
    return { kind: 'region', selector: formatRegionLabel(rect), rect, elements }
  }
  if (gesture.type === 'point') {
    const hit = resolveTarget(tree, gesture.point)
    const x = Math.round(gesture.point.x)
    const y = Math.round(gesture.point.y)
    return {
      kind: 'point',
      selector: formatPointLabel({ x, y }),
      rect: { x, y, width: 0, height: 0 },
      ...(hit ? { hintSelector: hit.selector } : {}),
    }
  }
  const hit = resolveTarget(tree, gesture.point)
  if (!hit) {
    const rect = fallbackRegionAround(gesture.point, tree.viewport)
    return { kind: 'region', selector: formatRegionLabel(rect), rect, elements: [] }
  }
  const target = walkUp(tree, hit, gesture.altScrollSteps ?? 0)
  return { kind: 'element', selector: target.selector, rect: target.rect, node: target }
}

/** Collapses excess whitespace in an element's outerHTML and truncates long markup. */
export function trimOuterHtml(html: string, maxLength = 300): string {
  const collapsed = html.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxLength) return collapsed
  return `${collapsed.slice(0, maxLength - 1)}…`
}

/** Builds the Markdown `## Annotations (n)` block prepended to the user's prompt on Send. */
export function formatAnnotationsPrompt(prompt: string, annotations: readonly Annotation[]): string {
  if (annotations.length === 0) return prompt
  const lines = [`## Annotations (${annotations.length})`]
  for (const annotation of annotations) {
    lines.push('')
    const sourceValue = annotation.kind === 'element' ? (annotation.source ?? annotation.frame) : undefined
    const sourcePart = sourceValue ? ` — ${sourceValue}` : ''
    lines.push(`#${annotation.id} [${annotation.kind}] \`${annotation.selector}\`${sourcePart} — "${annotation.comment}"`)
    if (annotation.kind === 'element') {
      if (annotation.reactPath && annotation.reactPath.length > 0) {
        lines.push(`- React: \`${annotation.reactPath.join(' > ')}\``)
      }
      if (annotation.uiaPath && annotation.uiaPath.length > 0) {
        lines.push(`- UIA: \`${annotation.uiaPath.join(' > ')}\``)
      }
      if (annotation.computedStyles) {
        const pairs = Object.entries(annotation.computedStyles)
          .filter(([, value]) => value !== '')
          .map(([key, value]) => `${key}: ${value}`)
        if (pairs.length > 0) lines.push(`- Styles: \`${pairs.join('; ')}\``)
      }
      if (annotation.outerHtml) lines.push(`- HTML: \`${annotation.outerHtml}\``)
    } else if (annotation.kind === 'region') {
      if (annotation.elements && annotation.elements.length > 0) {
        lines.push(`- Elements: ${annotation.elements.map((selector) => `\`${selector}\``).join(', ')}`)
      }
    } else if (annotation.kind === 'point' && annotation.hintSelector) {
      lines.push(`- Hint: \`${annotation.hintSelector}\``)
    }
    lines.push(`- Page: ${annotation.url} (${annotation.viewport.width}×${annotation.viewport.height})`)
  }
  const block = lines.join('\n')
  const trimmed = prompt.trim()
  if (!trimmed) return block
  // Agents only run a slash command or skill that opens the prompt, so it stays first.
  return trimmed.startsWith('/') ? `${trimmed}\n\n${block}` : `${block}\n\n${trimmed}`
}

export interface ParsedAnnotation {
  id: number
  kind: string
  selector: string
  source?: string
  comment: string
}

const ANNOTATION_HEADER_RE = /^## Annotations \((\d+)\)$/
const ANNOTATION_ITEM_RE = /^#(\d+) \[([^\]]+)\] `([^`]+)`(?: — ([^"\s]+))? — "([\s\S]*)"$/

/** Parses a formatted `## Annotations (n)` block back into pill summaries + the user's prompt text. */
export function parseAnnotationsPrompt(text: string): { annotations: ParsedAnnotation[]; prompt: string } {
  if (text.startsWith('/')) {
    const at = text.search(/^## Annotations \(\d+\)$/m)
    if (at === -1) return { annotations: [], prompt: text }
    const parsed = parseAnnotationsPrompt(text.slice(at))
    if (parsed.annotations.length === 0) return { annotations: [], prompt: text }
    return { ...parsed, prompt: [text.slice(0, at).trim(), parsed.prompt].filter(Boolean).join('\n\n') }
  }
  const lines = text.split('\n')
  if (!ANNOTATION_HEADER_RE.test(lines[0] ?? '')) return { annotations: [], prompt: text }

  const annotations: ParsedAnnotation[] = []
  let i = 1
  while (i < lines.length) {
    const line = lines[i]!
    if (line === '') {
      i++
      continue
    }
    const match = ANNOTATION_ITEM_RE.exec(line)
    if (!match) break
    const parsed: ParsedAnnotation = {
      id: Number(match[1]),
      kind: match[2]!,
      selector: match[3]!,
      comment: match[5]!,
    }
    if (match[4]) parsed.source = match[4]
    annotations.push(parsed)
    i++
    // Skip metadata bullet lines (- HTML:, - Page:) belonging to this annotation.
    while (i < lines.length && lines[i]!.startsWith('- ')) i++
  }

  if (annotations.length === 0) return { annotations: [], prompt: text }
  return { annotations, prompt: lines.slice(i).join('\n').trim() }
}

/** Resolves which Agent Panel receives a new Annotation: explicit picker target, else last-focused, else first open. */
export function resolveAnnotationTarget(
  targetPanelId: string | null,
  focusedPanelId: string | null,
  panelIds: readonly string[],
): string | null {
  if (targetPanelId && panelIds.includes(targetPanelId)) return targetPanelId
  if (focusedPanelId && panelIds.includes(focusedPanelId)) return focusedPanelId
  return panelIds[0] ?? null
}

export interface SnapshotGroup {
  snapshot: string
  annotations: Annotation[]
}

/** Plans one marked-up Snapshot per distinct screen plus small-region crops, capped at `maxImages`. */
export function planAnnotationImages(
  annotations: readonly Annotation[],
  maxImages = MAX_ANNOTATION_IMAGES,
): { snapshotGroups: SnapshotGroup[]; cropAnnotations: Annotation[] } {
  const bySnapshot = new Map<string, Annotation[]>()
  for (const annotation of annotations) {
    const group = bySnapshot.get(annotation.snapshot)
    if (group) group.push(annotation)
    else bySnapshot.set(annotation.snapshot, [annotation])
  }
  const snapshotGroups: SnapshotGroup[] = []
  for (const [snapshot, group] of bySnapshot) {
    if (snapshotGroups.length >= maxImages) break
    snapshotGroups.push({ snapshot, annotations: group })
  }
  const cropAnnotations: Annotation[] = []
  const remaining = maxImages - snapshotGroups.length
  if (remaining > 0) {
    for (const annotation of annotations) {
      if (cropAnnotations.length >= remaining) break
      if (annotation.kind === 'region' && isSmallRegion(annotation.rect, annotation.viewport)) {
        cropAnnotations.push(annotation)
      }
    }
  }
  return { snapshotGroups, cropAnnotations }
}

/** Returns the next unused Annotation id above all persisted annotations (starts at 1). */
export function nextAnnotationIdFor(annotations: readonly Annotation[]): number {
  let max = 0
  for (const annotation of annotations) {
    if (annotation.id > max) max = annotation.id
  }
  return max + 1
}

/** Marks the given Annotation ids as sent so their pins stay on the Stage until resolved. */
export function markAnnotationsSent(annotations: readonly Annotation[], ids: readonly number[]): Annotation[] {
  const sentIds = new Set(ids)
  return annotations.map((annotation) =>
    sentIds.has(annotation.id) ? { ...annotation, status: 'sent' } : annotation,
  )
}

/** Resolves a single sent Annotation by id, leaving unsent and other sent Annotations untouched. */
export function resolveAnnotation(annotations: readonly Annotation[], id: number): Annotation[] {
  return annotations.filter((annotation) => !(annotation.id === id && annotation.status === 'sent'))
}

/** Resolves every Annotation sent from one Agent Panel, leaving unsent chips and other panels' pins intact. */
export function resolveAllAnnotations(annotations: readonly Annotation[], panelId: string): Annotation[] {
  return annotations.filter((annotation) => annotation.status !== 'sent' || annotation.panelId !== panelId)
}

/** Computes a pin's live position and whether an element pin has become Detached after reload. */
export function reconcilePinAttachment(
  pin: Pick<OverlayPin, 'kind' | 'rect'>,
  foundRect: Rect | null,
): { x: number; y: number; detached: boolean } {
  if (!pin.kind || pin.kind === 'element') {
    if (foundRect && foundRect.width > 0 && foundRect.height > 0) {
      return { x: Math.round(foundRect.x), y: Math.round(foundRect.y), detached: false }
    }
    return { x: pin.rect.x, y: pin.rect.y, detached: true }
  }
  return { x: pin.rect.x, y: pin.rect.y, detached: false }
}

export interface ReconciledCanvasPin {
  id: number
  x: number
  y: number
  detached: boolean
}

type CanvasPinInput = Pick<Annotation, 'kind' | 'rect' | 'selector'> & { dataId?: string }

/** Reconciles a Canvas pin against a Frame's frozen tree, matching elements by `data-id` (selector fallback if absent). */
export function reconcileCanvasPin(
  pin: CanvasPinInput,
  tree: FrozenTree | null,
): { x: number; y: number; detached: boolean } {
  if (pin.kind === 'frame') {
    return {
      x: Math.max(16, pin.rect.x),
      y: Math.max(16, pin.rect.y),
      detached: false,
    }
  }
  if (pin.kind === 'element') {
    const matched =
      tree?.nodes.find((node) =>
        pin.dataId ? node.dataId === pin.dataId : node.selector === pin.selector,
      ) ?? null
    return reconcilePinAttachment(pin, matched?.rect ?? null)
  }
  return reconcilePinAttachment(pin, null)
}

/** Reconciles all Canvas pins belonging to a Frame against that Frame's latest frozen tree. */
export function reconcileCanvasPins(
  pins: readonly (CanvasPinInput & { id: number })[],
  tree: FrozenTree | null,
): ReconciledCanvasPin[] {
  return pins.map((pin) => ({ id: pin.id, ...reconcileCanvasPin(pin, tree) }))
}
