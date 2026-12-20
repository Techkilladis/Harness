import type { ToolKind } from '../shared/agent'
import type { ToolCall } from './chat'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const SUMMARIES: Record<ToolKind, (calls: ToolCall[]) => string> = {
  read: (calls) => `Explored ${plural(new Set(calls.map((c) => c.detail)).size, 'file', 'files')}`,
  edit: (calls) => `Edited ${plural(new Set(calls.map((c) => c.detail)).size, 'file', 'files')}`,
  run: (calls) => `Ran ${plural(calls.length, 'command', 'commands')}`,
  other: (calls) => `Used ${plural(calls.length, 'tool', 'tools')}`,
}

/** The collapsed line for a group of tool calls: "Explored 3 files", "Ran 1 command"… */
export function toolGroupSummary(calls: ToolCall[]): string {
  const kind = calls.every((call) => call.kind === calls[0]?.kind) ? (calls[0]?.kind ?? 'other') : 'other'
  return SUMMARIES[kind](calls)
}
