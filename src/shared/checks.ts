// Per-project Checks: validation commands suggested from package.json, confirmed once,
// run manually or after Agent turns, parsed and formatted for display (P5.1).

export interface CheckDefinition {
  id: string
  name: string
  command: string
}

export interface SavedChecks {
  confirmed: boolean
  checks: CheckDefinition[]
  /** Per-project opt-in: auto-run Checks after a successful turn that changed files. */
  autoRun: boolean
}

export type CheckStatus = 'idle' | 'running' | 'passed' | 'failed' | 'cancelled'
export type CheckResultStatus = 'passed' | 'failed' | 'cancelled'

export interface ParsedCheckResult {
  status: 'passed' | 'failed'
  exitCode: number | null
  passed?: number
  failed?: number
  total?: number
  failingNames: string[]
}

export interface CheckResult extends Omit<ParsedCheckResult, 'status'> {
  checkId: string
  name: string
  status: CheckResultStatus
  outputTail: string[]
}

export interface CheckBatchResult {
  checks: CheckResult[]
}

export type CheckEvent =
  | { folder: string; type: 'log'; checkId: string; checkName: string; stream: 'stdout' | 'stderr'; text: string }
  | { folder: string; type: 'status'; checkId: string; status: CheckStatus }
  | { folder: string; type: 'result'; result: CheckResult }
  | { folder: string; type: 'batch'; active: boolean }

export interface CheckSummaryInput {
  status: CheckResultStatus
  exitCode: number | null
  passed?: number
  failed?: number
}

export const CHECK_FAILING_NAMES_CAP = 10
export const CHECK_OUTPUT_TAIL_LINES = 200

const SUGGESTED_SCRIPT_NAMES = new Set(['test', 'lint', 'typecheck', 'type-check', 'build', 'check'])

function isSuggestedScriptName(name: string): boolean {
  return SUGGESTED_SCRIPT_NAMES.has(name) || name.startsWith('check:') || name.startsWith('check-')
}

export function emptySavedChecks(): SavedChecks {
  return { confirmed: false, checks: [], autoRun: false }
}

/** Suggests Checks from matching package.json scripts in declared order. */
export function suggestChecks(packageJson: unknown): CheckDefinition[] {
  if (!packageJson || typeof packageJson !== 'object') return []
  const scripts = (packageJson as { scripts?: unknown }).scripts
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) return []

  const suggestions: CheckDefinition[] = []
  for (const [name, raw] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof raw !== 'string' || !isSuggestedScriptName(name)) continue
    suggestions.push({ id: `script:${name}`, name, command: `npm run ${name}` })
  }
  return suggestions
}

export function normalizeSavedChecks(value: unknown): SavedChecks {
  if (!value || typeof value !== 'object') return emptySavedChecks()
  const data = value as Partial<SavedChecks>
  const seen = new Set<string>()
  const checks: CheckDefinition[] = []
  if (Array.isArray(data.checks)) {
    for (const item of data.checks) {
      if (!item || typeof item !== 'object') continue
      const { id, name, command } = item as { id?: unknown; name?: unknown; command?: unknown }
      if (typeof id !== 'string' || !id || typeof name !== 'string' || typeof command !== 'string') continue
      const fields = normalizeCheckFields(name, command)
      if (!fields || seen.has(id)) continue
      seen.add(id)
      checks.push({ id, ...fields })
    }
  }
  return { confirmed: Boolean(data.confirmed), checks, autoRun: Boolean(data.autoRun) }
}

export function normalizeCheckFields(
  name: string,
  command: string,
): { name: string; command: string } | null {
  const trimmedName = name.trim()
  const trimmedCommand = command.trim()
  return trimmedName && trimmedCommand ? { name: trimmedName, command: trimmedCommand } : null
}

export function addCheck(checks: readonly CheckDefinition[], check: CheckDefinition): CheckDefinition[] {
  const fields = normalizeCheckFields(check.name, check.command)
  if (!check.id || !fields) return [...checks]
  return [...checks, { id: check.id, ...fields }]
}

export function editCheck(
  checks: readonly CheckDefinition[],
  id: string,
  patch: { name: string; command: string },
): CheckDefinition[] {
  const fields = normalizeCheckFields(patch.name, patch.command)
  if (!fields || !checks.some((check) => check.id === id)) return [...checks]
  return checks.map((check) => (check.id === id ? { ...check, ...fields } : check))
}

export function removeCheck(checks: readonly CheckDefinition[], id: string): CheckDefinition[] {
  return checks.filter((check) => check.id !== id)
}

// ANSI escapes emitted by test reporters, including colour/cursor/OSC sequences.
const ANSI_RE =
  // eslint-disable-next-line no-control-regex
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:(?:;[-a-zA-Z\d/#&.:=?%@~_]+)*|[a-zA-Z\d]+(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}

function extractTestCounts(lines: string[]): { passed: number; failed: number; total: number } | null {
  let found: { passed: number; failed: number; total: number } | null = null
  for (let i = 0; i < lines.length; i++) {
    const match = /^\s*Tests\s*:?\s*(.*)$/i.exec(lines[i] ?? '')
    if (!match) continue
    let block = match[1] ?? ''
    // Vitest and Jest summaries may wrap counts onto following lines.
    for (let k = i + 1; k < Math.min(lines.length, i + 4); k++) {
      const next = (lines[k] ?? '').trim()
      if (!next) break
      if (/^(?:Test Files|Test Suites|Snapshots|Time|Start at|Duration|Ran all|PASS|FAIL)\b/i.test(next)) break
      if (/\d+\s+(?:failed|passed|skipped|todo|total)\b/i.test(next) || /^[|,;]/.test(next)) {
        block += ` ${next}`
      } else {
        break
      }
    }
    const passedMatch = /(\d+)\s+passed\b/i.exec(block)
    const failedMatch = /(\d+)\s+failed\b/i.exec(block)
    const totalWordMatch = /(\d+)\s+total\b/i.exec(block)
    const parenMatch = /\(\s*(\d+)\s*\)/.exec(block)
    if (!passedMatch && !failedMatch && !totalWordMatch && !parenMatch) continue
    const passed = passedMatch ? Number(passedMatch[1] ?? 0) : 0
    const failed = failedMatch ? Number(failedMatch[1] ?? 0) : 0
    const total = totalWordMatch
      ? Number(totalWordMatch[1] ?? 0)
      : parenMatch
        ? Number(parenMatch[1] ?? 0)
        : passed + failed
    found = { passed, failed, total }
  }
  return found
}

function cleanFailureName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+\d+(?:\.\d+)?\s*m?s$/i, '')
    .replace(/\s*\(\d+(?:\.\d+)?\s*m?s\)$/i, '')
    .trim()
}

function extractFailingNames(lines: string[]): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  const add = (raw: string) => {
    const name = cleanFailureName(raw)
    if (!name || seen.has(name)) return
    seen.add(name)
    names.push(name)
  }
  for (const line of lines) {
    const trimmed = line.trim()
    const failMatch = /^FAIL\s+(.+)$/.exec(trimmed)
    if (failMatch) {
      const rest = (failMatch[1] ?? '').trim()
      const parts = rest.split(/\s+>\s+/)
      add(parts.length > 1 ? parts.slice(1).join(' > ') : rest)
      continue
    }
    const jestMatch = /^●\s+(.+)$/.exec(trimmed)
    if (jestMatch) {
      const name = (jestMatch[1] ?? '').trim()
      if (!/^Console\b/i.test(name)) add(name)
      continue
    }
    const crossMatch = /^[×✕✗]\s+(.+)$/.exec(trimmed)
    if (crossMatch) add(crossMatch[1] ?? '')
  }
  return names.slice(0, CHECK_FAILING_NAMES_CAP)
}

/** Parses test-runner output and the exit code into counts and failing names. */
export function parseCheckResult(output: string, exitCode: number | null): ParsedCheckResult {
  const cleaned = stripAnsi(output).replace(/\r\n?/g, '\n')
  const lines = cleaned.split('\n')
  const status: ParsedCheckResult['status'] = exitCode === 0 ? 'passed' : 'failed'
  const counts = extractTestCounts(lines)
  return {
    status,
    exitCode,
    ...(counts ?? {}),
    failingNames: status === 'failed' ? extractFailingNames(lines) : [],
  }
}

export function formatCheckSummary(name: string, result: CheckSummaryInput): string {
  if (result.status === 'cancelled') return `${name}: cancelled`
  if (typeof result.passed === 'number' && typeof result.failed === 'number') {
    return result.failed > 0
      ? `${name}: ${result.passed} passed, ${result.failed} failed`
      : `${name}: ${result.passed} passed`
  }
  if (result.status === 'passed') return `${name}: passed`
  return typeof result.exitCode === 'number' ? `${name}: failed (exit ${result.exitCode})` : `${name}: failed`
}

/** Last lines of captured Check output, enough for the 100-line Fix with Agent chip. */
export function checkOutputTail(text: string, maxLines = CHECK_OUTPUT_TAIL_LINES): string[] {
  if (!text) return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.slice(-maxLines)
}
