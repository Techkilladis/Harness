// Per-project Checks: validation commands suggested from package.json, confirmed once,
// then run manually or after Agent turns (P5.1).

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
