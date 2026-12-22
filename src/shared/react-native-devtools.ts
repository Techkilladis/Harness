// React Native devtools-core protocol helpers and Android element enrichment (P2.14).
import type { Rect } from './annotations'
import type { AndroidElementHit, AndroidElementInfo, AndroidResolvedTarget } from './android-uia'

export const RN_DEVTOOLS_PORT = 8097

export interface RnSourceLocation {
  fileName: string
  lineNumber: number
  columnNumber?: number
}

export interface RnDevtoolsNode {
  id: number
  parentId: number | null
  displayName: string
  key?: string | null
  testId?: string
  source?: RnSourceLocation
  bounds?: Rect
}

export interface RnDevtoolsTree {
  nodes: RnDevtoolsNode[]
  updatedAt: number
}

export interface RnComponentMatch {
  componentPath: string[]
  componentName: string
  source?: string
  testId?: string
  bounds?: Rect
}

export type RnDevtoolsParsedEvent =
  | { type: 'tree'; nodes: RnDevtoolsNode[] }
  | { type: 'inspected'; node: RnDevtoolsNode; componentPath: string[] }

/** Builds `adb -s <serial> reverse tcp:<port> tcp:<port>` arguments for physical RN devices. */
export function buildAdbReverseArgs(serial: string, port = RN_DEVTOOLS_PORT): string[] {
  return ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]
}

/** Builds `adb -s <serial> reverse --remove tcp:<port>` arguments for teardown. */
export function buildAdbReverseRemoveArgs(serial: string, port = RN_DEVTOOLS_PORT): string[] {
  return ['-s', serial, 'reverse', '--remove', `tcp:${port}`]
}

/** Formats a React Native source location as `file:line`, normalizing Windows backslashes. */
export function formatRnSource(source: RnSourceLocation | undefined): string | undefined {
  if (!source?.fileName) return undefined
  const file = source.fileName.trim().replace(/\\/g, '/')
  if (!file) return undefined
  if (typeof source.lineNumber === 'number' && Number.isFinite(source.lineNumber) && source.lineNumber > 0) {
    return `${file}:${Math.round(source.lineNumber)}`
  }
  return file
}

function shortAndroidResourceId(resourceId: string): string {
  const trimmed = resourceId.trim()
  const marker = trimmed.indexOf(':id/')
  return marker >= 0 ? trimmed.slice(marker + 4) : trimmed
}

function parseRect(raw: unknown): Rect | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const x = typeof obj.x === 'number' ? obj.x : typeof obj.left === 'number' ? obj.left : NaN
  const y = typeof obj.y === 'number' ? obj.y : typeof obj.top === 'number' ? obj.top : NaN
  const width =
    typeof obj.width === 'number'
      ? obj.width
      : typeof obj.right === 'number' && Number.isFinite(x)
        ? obj.right - x
        : NaN
  const height =
    typeof obj.height === 'number'
      ? obj.height
      : typeof obj.bottom === 'number' && Number.isFinite(y)
        ? obj.bottom - y
        : NaN
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return undefined
  }
  if (width <= 0 || height <= 0) return undefined
  return { x, y, width, height }
}

function parseSource(raw: unknown): RnSourceLocation | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const fileName = typeof obj.fileName === 'string' ? obj.fileName : ''
  const lineNumber = typeof obj.lineNumber === 'number' ? obj.lineNumber : 0
  if (!fileName.trim()) return undefined
  const columnNumber = typeof obj.columnNumber === 'number' ? obj.columnNumber : undefined
  return {
    fileName,
    lineNumber,
    ...(columnNumber !== undefined ? { columnNumber } : {}),
  }
}

function parseNode(raw: unknown): RnDevtoolsNode | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'number' && Number.isFinite(obj.id) ? obj.id : NaN
  const displayName = typeof obj.displayName === 'string' ? obj.displayName.trim() : ''
  if (!Number.isFinite(id) || !displayName) return null
  const parentId = typeof obj.parentId === 'number' && Number.isFinite(obj.parentId) ? obj.parentId : null
  const testId =
    typeof obj.testId === 'string' && obj.testId.trim()
      ? obj.testId.trim()
      : typeof obj.testID === 'string' && obj.testID.trim()
        ? obj.testID.trim()
        : undefined
  const source = parseSource(obj.source)
  const bounds = parseRect(obj.bounds ?? obj.rect)
  return {
    id,
    parentId,
    displayName,
    ...(typeof obj.key === 'string' || obj.key === null ? { key: obj.key } : {}),
    ...(testId ? { testId } : {}),
    ...(source ? { source } : {}),
    ...(bounds ? { bounds } : {}),
  }
}

function extractTestIdFromProps(props: unknown): string | undefined {
  if (!props || typeof props !== 'object') return undefined
  const obj = props as Record<string, unknown>
  if (typeof obj.testID === 'string' && obj.testID.trim()) return obj.testID.trim()
  if (typeof obj.testId === 'string' && obj.testId.trim()) return obj.testId.trim()
  // react-devtools-core inspectedElement wraps props in { data: { testID } }.
  if (obj.data && typeof obj.data === 'object') {
    const data = obj.data as Record<string, unknown>
    if (typeof data.testID === 'string' && data.testID.trim()) return data.testID.trim()
    if (typeof data.testId === 'string' && data.testId.trim()) return data.testId.trim()
  }
  return undefined
}

/** Parses JSON messages sent by a `react-devtools-core` backend over WebSocket. */
export function parseRnDevtoolsMessage(raw: string): RnDevtoolsParsedEvent | null {
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return null
  }
  if (!msg || typeof msg !== 'object') return null
  const obj = msg as Record<string, unknown>
  const event = typeof obj.event === 'string' ? obj.event : ''
  const payload = obj.payload

  if (event === 'harness:rnTree' && payload && typeof payload === 'object') {
    const rawNodes = (payload as Record<string, unknown>).nodes
    if (!Array.isArray(rawNodes)) return null
    const nodes = rawNodes.map(parseNode).filter((n): n is RnDevtoolsNode => n !== null)
    return { type: 'tree', nodes }
  }

  if (event === 'inspectedElement' && payload && typeof payload === 'object') {
    const value = (payload as Record<string, unknown>).value
    if (!value || typeof value !== 'object') return null
    const v = value as Record<string, unknown>
    const id = typeof v.id === 'number' && Number.isFinite(v.id) ? v.id : NaN
    const displayName =
      typeof v.displayName === 'string' && v.displayName.trim()
        ? v.displayName.trim()
        : typeof v.name === 'string' && v.name.trim()
          ? v.name.trim()
          : ''
    if (!Number.isFinite(id) || !displayName) return null
    const source = parseSource(v.source)
    const testId =
      (typeof v.testID === 'string' && v.testID.trim()) ||
      (typeof v.testId === 'string' && v.testId.trim()) ||
      extractTestIdFromProps(v.props) ||
      undefined
    const bounds = parseRect(v.bounds ?? v.rect)
    const ownerNames: string[] = []
    if (Array.isArray(v.owners)) {
      for (const owner of v.owners) {
        if (owner && typeof owner === 'object') {
          const name = (owner as Record<string, unknown>).displayName
          if (typeof name === 'string' && name.trim()) ownerNames.push(name.trim())
        }
      }
      // react-devtools-core sends owners closest-first; reverse so path reads root -> leaf.
      ownerNames.reverse()
    }
    const componentPath = [...ownerNames, displayName]
    const node: RnDevtoolsNode = {
      id,
      parentId: null,
      displayName,
      ...(testId ? { testId } : {}),
      ...(source ? { source } : {}),
      ...(bounds ? { bounds } : {}),
    }
    return { type: 'inspected', node, componentPath }
  }

  return null
}

/** Walks parentId links from `nodeId` up to the root and returns displayNames root -> leaf. */
export function buildRnComponentPath(nodes: readonly RnDevtoolsNode[], nodeId: number): string[] {
  const byId = new Map<number, RnDevtoolsNode>()
  for (const n of nodes) byId.set(n.id, n)
  const path: string[] = []
  const seen = new Set<number>()
  let curId: number | null = nodeId
  while (curId != null && !seen.has(curId)) {
    seen.add(curId)
    const node = byId.get(curId)
    if (!node) break
    path.push(node.displayName)
    curId = node.parentId
  }
  path.reverse()
  return path
}

function overlapArea(a: Rect, b: Rect): number {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  if (x2 <= x1 || y2 <= y1) return 0
  return (x2 - x1) * (y2 - y1)
}

function toMatch(
  nodes: readonly RnDevtoolsNode[],
  node: RnDevtoolsNode,
  overridePath?: string[],
): RnComponentMatch {
  const source = formatRnSource(node.source)
  const componentPath =
    overridePath && overridePath.length > 0 ? overridePath : buildRnComponentPath(nodes, node.id)
  return {
    componentPath,
    componentName: node.displayName,
    ...(source ? { source } : {}),
    ...(node.testId ? { testId: node.testId } : {}),
    ...(node.bounds ? { bounds: node.bounds } : {}),
  }
}

/**
 * Matches an Android uiautomator element against the latest React Native devtools tree.
 * Prefers exact `testID` <-> `resource-id` match, then smallest strongly overlapping bounds.
 */
export function matchRnNodeToAndroidElement(
  tree: RnDevtoolsTree | null,
  element: AndroidElementInfo,
  pathOverrides?: ReadonlyMap<number, string[]>,
): RnComponentMatch | null {
  if (!tree || tree.nodes.length === 0) return null

  const shortResId = shortAndroidResourceId(element.resourceId)
  if (shortResId) {
    const byTestId = tree.nodes.find((n) => n.testId === shortResId)
    if (byTestId) return toMatch(tree.nodes, byTestId, pathOverrides?.get(byTestId.id))
  }

  const elArea = element.rect.width * element.rect.height
  if (elArea <= 0) return null

  let best: { node: RnDevtoolsNode; iou: number; nodeArea: number } | null = null
  for (const node of tree.nodes) {
    if (!node.bounds) continue
    const nodeArea = node.bounds.width * node.bounds.height
    if (nodeArea <= 0) continue
    const overlap = overlapArea(node.bounds, element.rect)
    const union = nodeArea + elArea - overlap
    const iou = union > 0 ? overlap / union : 0
    if (iou < 0.8) continue
    if (!best || iou > best.iou || (iou === best.iou && nodeArea < best.nodeArea)) {
      best = { node, iou, nodeArea }
    }
  }
  return best ? toMatch(tree.nodes, best.node, pathOverrides?.get(best.node.id)) : null
}

/** Attaches React Native component path and source to an AndroidElementHit when matched. */
export function enrichAndroidHitWithRn(hit: AndroidElementHit, match: RnComponentMatch | null): AndroidElementHit {
  if (!match) return hit
  const extra = {
    ...(match.componentPath.length > 0 ? { reactPath: match.componentPath } : {}),
    ...(match.source ? { source: match.source } : {}),
  }
  const ancestors =
    hit.ancestors && hit.ancestors.length > 0
      ? hit.ancestors.map((cand, idx) => (idx === hit.ancestors!.length - 1 ? { ...cand, ...extra } : cand))
      : undefined
  return {
    ...hit,
    ...extra,
    ...(ancestors ? { ancestors } : {}),
  }
}

/** Enriches a resolved Android gesture target with React Native component path and source when matched. */
export function enrichAndroidResolvedTargetWithRn(
  resolved: AndroidResolvedTarget,
  tree: RnDevtoolsTree | null,
  pathOverrides?: ReadonlyMap<number, string[]>,
): AndroidResolvedTarget {
  if (!resolved.element || !tree) return resolved
  const match = matchRnNodeToAndroidElement(tree, resolved.element, pathOverrides)
  if (!match) return resolved
  return {
    ...resolved,
    ...(match.componentPath.length > 0 ? { reactPath: match.componentPath } : {}),
    ...(match.source ? { source: match.source } : {}),
  }
}
