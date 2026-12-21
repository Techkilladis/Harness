// Annotations: frozen DOM tree hit-testing and Markdown prompt formatting (P2.1).
// Region/point/Alt+scroll come in P2.2; source locations in P2.3; delivery controls in P2.4; lifecycle in P2.5.

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface TreeNode {
  id: number
  tag: string
  selector: string
  outerHtml: string
  rect: Rect
  depth: number
  /** Pre-order DOM index; breaks depth ties in favor of the later (topmost) sibling. */
  order: number
}

export interface FrozenTree {
  url: string
  viewport: { width: number; height: number }
  nodes: TreeNode[]
}

export interface StageFreezeResult {
  image: string
  tree: FrozenTree
}

export interface Annotation {
  id: number
  panelId: string
  kind: 'element'
  selector: string
  outerHtml: string
  rect: Rect
  url: string
  viewport: { width: number; height: number }
  timestamp: number
  comment: string
  /** Data URL of the frozen Stage screenshot captured when Annotate mode started. */
  snapshot: string
}

/** Hit-tests a frozen tree snapshot at a viewport point; the deepest element wins (ties by later DOM order). */
export function resolveTarget(tree: FrozenTree, point: { x: number; y: number }): TreeNode | null {
  let best: TreeNode | null = null
  for (const node of tree.nodes) {
    const { x, y, width, height } = node.rect
    if (point.x < x || point.x > x + width || point.y < y || point.y > y + height) continue
    if (!best || node.depth > best.depth || (node.depth === best.depth && node.order > best.order)) {
      best = node
    }
  }
  return best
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
    lines.push(`#${annotation.id} [${annotation.kind}] \`${annotation.selector}\` — "${annotation.comment}"`)
    lines.push(`- HTML: \`${annotation.outerHtml}\``)
    lines.push(`- Page: ${annotation.url} (${annotation.viewport.width}×${annotation.viewport.height})`)
  }
  const block = lines.join('\n')
  const trimmed = prompt.trim()
  return trimmed ? `${block}\n\n${trimmed}` : block
}

export interface ParsedAnnotation {
  id: number
  kind: string
  selector: string
  comment: string
}

const ANNOTATION_HEADER_RE = /^## Annotations \((\d+)\)$/
const ANNOTATION_ITEM_RE = /^#(\d+) \[([^\]]+)\] `([^`]+)` — "([\s\S]*)"$/

/** Parses a formatted `## Annotations (n)` block back into pill summaries + the user's prompt text. */
export function parseAnnotationsPrompt(text: string): { annotations: ParsedAnnotation[]; prompt: string } {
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
    annotations.push({
      id: Number(match[1]),
      kind: match[2]!,
      selector: match[3]!,
      comment: match[4]!,
    })
    i++
    // Skip metadata bullet lines (- HTML:, - Page:) belonging to this annotation.
    while (i < lines.length && lines[i]!.startsWith('- ')) i++
  }

  if (annotations.length === 0) return { annotations: [], prompt: text }
  return { annotations, prompt: lines.slice(i).join('\n').trim() }
}
