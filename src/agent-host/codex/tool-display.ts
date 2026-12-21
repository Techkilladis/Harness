import type { ToolKind } from '../../shared/agent'
import { relativeToProject } from '../project-path'
import { subagentName, type CommandAction, type ThreadItem } from './protocol'

export interface CodexTool {
  toolName: string
  kind: ToolKind
  /** The one thing worth showing: the command, the changed paths, the search query. */
  detail: string
  input: Record<string, unknown>
}

/**
 * A shell command by what it runs. Codex wraps each one in its shell (`"…\powershell.exe" -Command "…"`)
 * and parses the inner command into actions; reads, listings and searches count as exploring.
 */
export function describeCommand(command: string, actions: CommandAction[], cwd: string): CodexTool {
  const explores = actions.length > 0 && actions.every((action) => action.type !== 'unknown')
  const detail = actions.length > 0 ? actions.map((action) => action.command).join(' && ') : command
  return { toolName: 'Shell', kind: explores ? 'read' : 'run', detail: relativeToProject(detail, cwd), input: { command, cwd } }
}

/** How a Codex thread item reads as a tool call in the Agent Panel; null for items that aren't tool calls. */
export function describeCodexItem(item: ThreadItem, cwd: string): CodexTool | null {
  switch (item.type) {
    case 'commandExecution':
      return describeCommand(item.command, item.commandActions, cwd)
    case 'fileChange': {
      const paths = item.changes.map((change) => relativeToProject(change.path, cwd))
      // A new file's `diff` is its content: the diff to show if the file can't be read back.
      const [only] = item.changes
      const content = item.changes.length === 1 && only!.kind?.type === 'add' ? { content: only!.diff } : {}
      return { toolName: 'Edit', kind: 'edit', detail: paths.join(', '), input: { paths, ...content } }
    }
    case 'mcpToolCall':
      return { toolName: `${item.server}.${item.tool}`, kind: 'other', detail: '', input: asInput(item.arguments) }
    case 'dynamicToolCall':
      return { toolName: item.tool, kind: 'other', detail: '', input: asInput(item.arguments) }
    case 'webSearch':
      return { toolName: 'WebSearch', kind: 'other', detail: item.query, input: { query: item.query } }
    case 'subAgentActivity':
      // Spawning is the tool call a Subagent nests in; its other activity isn't a call of its own.
      if (item.kind !== 'started') return null
      return { toolName: 'Subagent', kind: 'other', detail: subagentName(item.agentPath), input: { agentPath: item.agentPath } }
    default:
      return null
  }
}

const DENIED = 'The user denied this tool call.'

/** A finished tool call's output, and whether it failed (including being declined). */
export function codexItemResult(item: ThreadItem): { output: string; isError: boolean } {
  switch (item.type) {
    case 'commandExecution': {
      const isError = item.status !== 'completed' || (item.exitCode ?? 0) !== 0
      return { output: item.aggregatedOutput ?? (item.status === 'declined' ? DENIED : ''), isError }
    }
    case 'fileChange':
      return {
        output: item.status === 'declined' ? DENIED : item.changes.map((change) => change.diff).join('\n'),
        isError: item.status !== 'completed',
      }
    case 'mcpToolCall': {
      const text = (item.result?.content ?? []).flatMap((block) => {
        const { type, text } = (block ?? {}) as { type?: string; text?: string }
        return type === 'text' && text ? [text] : []
      })
      return { output: item.error?.message ?? text.join('\n'), isError: item.status !== 'completed' }
    }
    case 'dynamicToolCall':
      return { output: '', isError: item.status !== 'completed' || item.success === false }
    default:
      return { output: '', isError: false }
  }
}

function asInput(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : { value }
}
