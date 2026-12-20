import type { ToolKind } from '../../shared/agent'

const KINDS: Record<string, ToolKind> = {
  Read: 'read',
  Glob: 'read',
  Grep: 'read',
  LS: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  PowerShell: 'run',
}

const DETAIL_KEYS = ['file_path', 'notebook_path', 'command', 'pattern', 'url', 'query', 'path', 'description']

/**
 * How a Claude Code tool call reads in the Agent Panel: its kind, and the one argument worth showing
 * (path, command, pattern or URL), with paths inside the project made relative to it.
 */
export function describeClaudeTool(toolName: string, input: Record<string, unknown>, cwd: string) {
  const kind = KINDS[toolName] ?? 'other'
  const value = DETAIL_KEYS.map((key) => input[key]).find((v): v is string => typeof v === 'string' && v !== '') ?? ''
  const project = cwd.replace(/[\\/]+$/, '').replaceAll('/', '\\').toLowerCase() + '\\'
  const detail = value.replaceAll('/', '\\').toLowerCase().startsWith(project) ? value.slice(project.length) : value
  return { kind, detail }
}

/**
 * What "Approve for this session" covers: a shell tool is approved per exact command, so approving
 * `npm test` doesn't approve `rm -rf`; any other tool is approved as a whole.
 */
export function sessionApprovalKey(toolName: string, input: Record<string, unknown>): string {
  return KINDS[toolName] === 'run' ? `${toolName}\n${String(input.command)}` : toolName
}
