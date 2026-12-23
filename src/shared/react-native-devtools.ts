// React Native devtools-core protocol helpers and Android element enrichment (P2.14).
import type { Rect } from './annotations'
import {
  shortResourceId,
  type AndroidElementHit,
  type AndroidElementInfo,
  type AndroidResolvedTarget,
} from './android-uia'

export const RN_DEVTOOLS_PORT = 8097

// React DevTools backend `operations` opcodes (react-devtools-core v4/v5+).
const TREE_OPERATION_ADD = 1
const TREE_OPERATION_REMOVE = 2
const TREE_OPERATION_REORDER_CHILDREN = 3
const TREE_OPERATION_UPDATE_TREE_BASE_DURATION = 4
const TREE_OPERATION_UPDATE_ERRORS_OR_WARNINGS = 5
const TREE_OPERATION_REMOVE_ROOT = 6
const TREE_OPERATION_SET_SUBTREE_MODE = 7
const ELEMENT_TYPE_ROOT = 11

export interface RnSourceLocation {
  fileName: string
  lineNumber: number
  columnNumber?: number
}

export interface RnDevtoolsNode {
  id: number
  parentId: number | null
  rendererId?: number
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
  | { type: 'operations'; rendererId: number; added: RnDevtoolsNode[]; removedIds: number[] }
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

function pickTestId(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  if (typeof obj.testID === 'string' && obj.testID.trim()) return obj.testID.trim()
  if (typeof obj.testId === 'string' && obj.testId.trim()) return obj.testId.trim()
  return undefined
}

function parseNode(raw: unknown): RnDevtoolsNode | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const id = typeof obj.id === 'number' && Number.isFinite(obj.id) ? obj.id : NaN
  const displayName = typeof obj.displayName === 'string' ? obj.displayName.trim() : ''
  if (!Number.isFinite(id) || !displayName) return null
  const parentId = typeof obj.parentId === 'number' && Number.isFinite(obj.parentId) ? obj.parentId : null
  const testId = pickTestId(obj)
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

function decodeStringTable(ops: readonly number[]): { table: string[]; nextIndex: number } {
  const table: string[] = ['']
  const tableLength = ops[2] ?? 0
  let i = 3
  const end = Math.min(ops.length, 3 + tableLength)
  while (i < end) {
    const strLen = ops[i] ?? 0
    i += 1
    let value = ''
    for (let j = 0; j < strLen && i < end; j += 1, i += 1) {
      value += String.fromCodePoint(ops[i] ?? 0)
    }
    table.push(value)
  }
  return { table, nextIndex: end }
}

/** Parses a `react-devtools-core` `operations` array into added/removed nodes. */
export function parseRnOperations(
  operations: readonly number[],
): { rendererId: number; added: RnDevtoolsNode[]; removedIds: number[] } | null {
  if (operations.length < 3) return null
  const rendererId = operations[0] ?? 1
  const { table, nextIndex } = decodeStringTable(operations)
  const added: RnDevtoolsNode[] = []
  const removedIds: number[] = []

  let i = nextIndex
  while (i < operations.length) {
    const op = operations[i]!
    i += 1
    if (op === TREE_OPERATION_ADD) {
      const id = operations[i++]
      const type = operations[i++]
      if (id === undefined || type === undefined) break
      if (type === ELEMENT_TYPE_ROOT) {
        // root: isStrictModeCompliant, supportsProfiling, supportsStrictMode, hasOwnerMetadata
        i += 4
      } else {
        const parentId = operations[i++] ?? null
        const _ownerId = operations[i++]
        const nameIndex = operations[i++] ?? 0
        const keyIndex = operations[i++] ?? 0
        const displayName = table[nameIndex]?.trim() || ''
        const key = keyIndex > 0 ? (table[keyIndex] ?? null) : null
        if (displayName) {
          added.push({
            id,
            parentId,
            rendererId,
            displayName,
            key,
          })
        }
      }
    } else if (op === TREE_OPERATION_REMOVE) {
      const count = operations[i++] ?? 0
      for (let j = 0; j < count && i < operations.length; j += 1) {
        removedIds.push(operations[i++]!)
      }
    } else if (op === TREE_OPERATION_REORDER_CHILDREN) {
      i += 1 // id
      const count = operations[i++] ?? 0
      i += count
    } else if (op === TREE_OPERATION_UPDATE_TREE_BASE_DURATION) {
      i += 2
    } else if (op === TREE_OPERATION_UPDATE_ERRORS_OR_WARNINGS) {
      i += 3
    } else if (op === TREE_OPERATION_REMOVE_ROOT) {
      // no extra operands
    } else if (op === TREE_OPERATION_SET_SUBTREE_MODE) {
      i += 2
    } else {
      break
    }
  }
  return { rendererId, added, removedIds }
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

  if (event === 'operations' && Array.isArray(payload) && payload.every((n) => typeof n === 'number')) {
    const parsed = parseRnOperations(payload)
    return parsed ? { type: 'operations', ...parsed } : null
  }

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
    const props = v.props && typeof v.props === 'object' ? (v.props as Record<string, unknown>) : undefined
    const testId = pickTestId(v) ?? pickTestId(props) ?? pickTestId(props?.data)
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

function rnEnrichmentFields(match: RnComponentMatch): { reactPath?: string[]; source?: string } {
  return {
    ...(match.componentPath.length > 0 ? { reactPath: match.componentPath } : {}),
    ...(match.source ? { source: match.source } : {}),
  }
}

/**
 * Matches an Android uiautomator element against the latest React Native devtools tree.
 * Prefers exact `testID` <-> `resource-id` match, then highest-IoU overlapping bounds.
 */
export function matchRnNodeToAndroidElement(
  tree: RnDevtoolsTree | null,
  element: AndroidElementInfo,
  pathOverrides?: ReadonlyMap<number, string[]>,
): RnComponentMatch | null {
  if (!tree || tree.nodes.length === 0) return null

  const shortResId = shortResourceId(element.resourceId)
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
  const extra = rnEnrichmentFields(match)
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
    ...rnEnrichmentFields(match),
  }
}
