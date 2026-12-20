import type { ToolKind } from '../../shared/agent'
import { relativeToProject } from '../project-path'
import type { ToolCall } from './acp'

export interface AcpTool {
  toolName: string
  kind: ToolKind
  /** The one thing worth showing: the command, the paths, the search. */
  detail: string
  input: Record<string, unknown>
}

/**
 * What "approve for this session" covers: one exact shell command, or every call of one kind (edits,
 * deletes and moves apart). scripts/record-agy-transcript.mjs keys its answers the same way.
 */
export const sessionApprovalKey = (call: ToolCall) =>
  call.kind === 'execute' ? `execute\n${commandOf(call)}` : (call.kind ?? call.name ?? 'other')

/** Antigravity sometimes writes Windows paths as `/C:/…`. */
const toWindowsPath = (path: string) => {
  const drive = path.replace(/^\/([A-Za-z]:)/, '$1')
  return /^[A-Za-z]:/.test(drive) ? drive.replaceAll('/', '\\') : path
}

const commandOf = (call: ToolCall) => {
  const command = call.rawInput?.CommandLine ?? call.rawInput?.command
  return typeof command === 'string' ? command : (call.title ?? '')
}

/** How an ACP tool call reads in the Agent Panel, by its kind. */
export function describeAcpTool(call: ToolCall, cwd: string): AcpTool {
  const input = call.rawInput ?? {}
  const paths = (call.locations ?? []).map((location) => relativeToProject(toWindowsPath(location.path), cwd))
  const pathsOr = (fallback: string) => (paths.length > 0 ? paths.join(', ') : relativeToProject(fallback, cwd))
  const title = call.title ?? ''
  switch (call.kind) {
    case 'execute':
      return { toolName: 'Shell', kind: 'run', detail: relativeToProject(commandOf(call), cwd), input }
    case 'edit':
    case 'delete':
    case 'move':
      return { toolName: 'Edit', kind: 'edit', detail: pathsOr(title), input }
    case 'read':
      return { toolName: 'Read', kind: 'read', detail: pathsOr(title), input }
    case 'search':
      return { toolName: 'Search', kind: 'read', detail: relativeToProject(title, cwd), input }
    case 'fetch':
      return { toolName: 'Fetch', kind: 'other', detail: title, input }
    default:
      return { toolName: call.name ?? (title || 'Tool'), kind: 'other', detail: call.name ? title : '', input }
  }
}

/** A finished tool call's output: its text and diff content, else its raw output. */
export function acpToolOutput(call: ToolCall): string {
  const content = (call.content ?? []).flatMap((block) => {
    if (block.type === 'content' && block.content.type === 'text' && block.content.text) return [block.content.text]
    if (block.type === 'diff') return [block.newText]
    return []
  })
  if (content.length > 0) return content.join('\n')
  const raw = call.rawOutput
  if (typeof raw === 'string') return raw
  const output = (raw as { output?: unknown } | null | undefined)?.output
  return typeof output === 'string' ? output : ''
}
