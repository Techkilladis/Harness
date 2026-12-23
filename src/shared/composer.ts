// Shared composer logic for @file fuzzy picking and pass-through / commands (P1.12).
import type { AgentId, SlashCommand } from './agent'

export type MappedCommandTarget = 'model' | 'effort' | 'permissions' | 'sessions' | 'new-session'

export type CommandPolicy =
  | { action: 'map'; target: MappedCommandTarget; description: string }
  | { action: 'hint'; terminalCommand: string; description?: string }
  | { action: 'hide' }

export interface SlashMenuEntry {
  name: string
  description?: string
  kind: 'command' | 'skill'
  action: 'pass' | 'map' | 'hint'
  target?: MappedCommandTarget
  terminalCommand?: string
}

export interface ComposerTrigger {
  kind: 'file' | 'command'
  query: string
  /** Start index of the trigger character (`@` or `/`) in the input value. */
  start: number
  /** End index (the cursor position). */
  end: number
}

/**
 * Per-Agent table recording which terminal-only or built-in slash commands are mapped to Harness UI,
 * shown as a "run this in your terminal" hint with copy, or hidden from the `/` menu.
 */
export const AGENT_COMMAND_TABLE: Record<AgentId, Record<string, CommandPolicy>> = {
  claude: {
    model: { action: 'map', target: 'model', description: 'Choose model and effort in Harness' },
    effort: { action: 'map', target: 'effort', description: 'Choose effort level in Harness' },
    permissions: { action: 'map', target: 'permissions', description: 'Change permission mode in Harness' },
    resume: { action: 'map', target: 'sessions', description: 'Open the Session picker' },
    new: { action: 'map', target: 'new-session', description: 'Start a new Session' },
    clear: { action: 'map', target: 'new-session', description: 'Start a new Session' },
    login: { action: 'hint', terminalCommand: 'claude auth login', description: 'Sign in in your terminal' },
    logout: { action: 'hint', terminalCommand: 'claude auth logout', description: 'Sign out in your terminal' },
    doctor: { action: 'hint', terminalCommand: 'claude doctor', description: 'Run diagnostics in your terminal' },
    'reload-plugins': { action: 'hint', terminalCommand: '/reload-plugins', description: 'Reload plugins in your terminal' },
    color: { action: 'hide' },
    focus: { action: 'hide' },
    'terminal-setup': { action: 'hide' },
  },
  codex: {
    model: { action: 'map', target: 'model', description: 'Choose model and effort in Harness' },
    effort: { action: 'map', target: 'effort', description: 'Choose effort level in Harness' },
    permissions: { action: 'map', target: 'permissions', description: 'Change permission mode in Harness' },
    approvals: { action: 'map', target: 'permissions', description: 'Change permission mode in Harness' },
    resume: { action: 'map', target: 'sessions', description: 'Open the Session picker' },
    new: { action: 'map', target: 'new-session', description: 'Start a new Session' },
    login: { action: 'hint', terminalCommand: 'codex login', description: 'Sign in in your terminal' },
    logout: { action: 'hint', terminalCommand: 'codex logout', description: 'Sign out in your terminal' },
    status: { action: 'hint', terminalCommand: 'codex login status', description: 'Check sign-in status in your terminal' },
    diff: { action: 'hide' },
  },
  antigravity: {
    model: { action: 'map', target: 'model', description: 'Choose model and effort in Harness' },
    effort: { action: 'map', target: 'effort', description: 'Choose effort level in Harness' },
    permissions: { action: 'map', target: 'permissions', description: 'Change permission mode in Harness' },
    resume: { action: 'map', target: 'sessions', description: 'Open the Session picker' },
    new: { action: 'map', target: 'new-session', description: 'Start a new Session' },
    login: { action: 'hint', terminalCommand: 'agy login', description: 'Sign in in your terminal' },
    logout: { action: 'hint', terminalCommand: 'agy logout', description: 'Sign out in your terminal' },
    status: { action: 'hint', terminalCommand: 'agy login --status', description: 'Check sign-in status in your terminal' },
  },
}

/** Curated built-in commands for Codex (which reports skills dynamically via `skills/list`). */
export const CODEX_BUILTIN_COMMANDS: SlashCommand[] = [
  { name: 'compact', description: 'Compact conversation history', kind: 'command' },
  { name: 'review', description: 'Review current changes', kind: 'command' },
  { name: 'init', description: 'Create AGENTS.md in this project', kind: 'command' },
]

/**
 * agy lists its built-in commands and the user's skills together, unmarked; anything not named here is a skill.
 */
export const AGY_BUILTIN_COMMANDS: ReadonlySet<string> = new Set([
  'afk', 'boost', 'browser', 'compact', 'goal', 'grill-me', 'learn', 'plan', 'schedule', 'teamwork', 'usage',
])

/** Splits a prompt that opens with `/name` into the name and the rest, or null. */
export function parseLeadingCommand(prompt: string): { name: string; rest: string } | null {
  const match = /^\s*\/(\S+)([\s\S]*)$/.exec(prompt)
  return match ? { name: match[1]!, rest: match[2]! } : null
}

/** Normalizes a slash command name by stripping any leading `/` and trimming whitespace. */
export function normalizeCommandName(name: string): string {
  return name.trim().replace(/^\/+/, '')
}

/** Merges an Agent's dynamic commands/skills with Harness's per-Agent mapped/hint/hidden table. */
export function buildSlashMenuEntries(agent: AgentId, commands: SlashCommand[]): SlashMenuEntry[] {
  const table = AGENT_COMMAND_TABLE[agent]
  const seen = new Set<string>()
  const entries: SlashMenuEntry[] = []

  const addEntry = (cmd: SlashCommand) => {
    const name = normalizeCommandName(cmd.name)
    if (!name || seen.has(name)) return
    const policy = table[name]
    if (policy?.action === 'hide') return
    seen.add(name)
    if (policy?.action === 'map') {
      entries.push({
        name,
        description: policy.description,
        kind: cmd.kind ?? 'command',
        action: 'map',
        target: policy.target,
      })
      return
    }
    if (policy?.action === 'hint') {
      entries.push({
        name,
        description: policy.description ?? cmd.description,
        kind: cmd.kind ?? 'command',
        action: 'hint',
        terminalCommand: policy.terminalCommand,
      })
      return
    }
    if (cmd.terminalOnly) {
      entries.push({
        name,
        description: cmd.description ?? 'Run this in your terminal',
        kind: cmd.kind ?? 'command',
        action: 'hint',
        terminalCommand: `/${name}`,
      })
      return
    }
    entries.push({
      name,
      ...(cmd.description ? { description: cmd.description } : {}),
      kind: cmd.kind ?? 'command',
      action: 'pass',
    })
  }

  for (const cmd of commands) addEntry(cmd)
  for (const [name, policy] of Object.entries(table)) {
    if (policy.action === 'hide' || seen.has(name)) continue
    seen.add(name)
    if (policy.action === 'map') {
      entries.push({ name, description: policy.description, kind: 'command', action: 'map', target: policy.target })
    } else if (policy.action === 'hint') {
      entries.push({ name, description: policy.description, kind: 'command', action: 'hint', terminalCommand: policy.terminalCommand })
    }
  }

  return entries
}

/** Filters slash menu entries by prefix / substring match on name or description. */
export function filterSlashEntries(entries: SlashMenuEntry[], query: string): SlashMenuEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries
  return entries
    .map((entry) => {
      const name = entry.name.toLowerCase()
      if (name.startsWith(q)) return { entry, score: 0 }
      if (name.includes(q)) return { entry, score: 1 }
      if (entry.description?.toLowerCase().includes(q)) return { entry, score: 2 }
      return null
    })
    .filter((item): item is { entry: SlashMenuEntry; score: number } => item !== null)
    .sort((a, b) => a.score - b.score || a.entry.name.localeCompare(b.entry.name))
    .map((item) => item.entry)
}

/** Detects an active `@file` or leading `/command` trigger right before `cursor`. */
export function findComposerTrigger(text: string, cursor: number): ComposerTrigger | null {
  const pos = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, pos)

  // Leading `/` command trigger (must be at the start of the composer, ignoring leading whitespace).
  const slashMatch = /^(\s*)\/([^\s]*)$/.exec(before)
  if (slashMatch) {
    const start = slashMatch[1]!.length
    return { kind: 'command', query: slashMatch[2]!, start, end: pos }
  }

  // `@file` trigger anywhere at start of input or after whitespace.
  const atMatch = /(^|\s)@([^\s@]*)$/.exec(before)
  if (atMatch) {
    const start = atMatch.index + atMatch[1]!.length
    return { kind: 'file', query: atMatch[2]!, start, end: pos }
  }

  return null
}

/** Scores a fuzzy subsequence match; lower is better, null means no match. */
function fuzzyScore(candidate: string, query: string): number | null {
  const target = candidate.toLowerCase()
  const needle = query.toLowerCase()
  const baseStart = target.lastIndexOf('/') + 1
  const base = target.slice(baseStart)

  if (base.startsWith(needle)) return base.length * 0.01
  if (target.startsWith(needle)) return 1 + target.length * 0.01

  let qi = 0
  let score = 10
  let lastMatch = -1
  for (let ti = 0; ti < target.length && qi < needle.length; ti++) {
    if (target[ti] === needle[qi]) {
      if (lastMatch === ti - 1) score -= 0.5
      if (ti === baseStart || target[ti - 1] === '/' || target[ti - 1] === '-' || target[ti - 1] === '_') score -= 0.3
      score += ti * 0.01
      lastMatch = ti
      qi++
    }
  }
  return qi === needle.length ? score : null
}

/** Fuzzy-filters project-relative file paths. */
export function fuzzyFilterFiles(files: string[], query: string, limit = 50): string[] {
  const q = query.trim()
  if (!q) return files.slice(0, limit)
  return files
    .map((file) => {
      const score = fuzzyScore(file, q)
      return score === null ? null : { file, score }
    })
    .filter((item): item is { file: string; score: number } => item !== null)
    .sort((a, b) => a.score - b.score || a.file.localeCompare(b.file))
    .slice(0, limit)
    .map((item) => item.file)
}

/** Replaces the active trigger span `[start, end)` with `replacement`. */
export function replaceTrigger(text: string, trigger: ComposerTrigger, replacement: string): { value: string; cursor: number } {
  const before = text.slice(0, trigger.start)
  const after = text.slice(trigger.end)
  const value = `${before}${replacement}${after}`
  return { value, cursor: before.length + replacement.length }
}

/** Extracts unique `@path` file mentions from a prompt string. */
export function extractFileMentions(prompt: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const re = /(?:^|\s)@([^\s@]+)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(prompt)) !== null) {
    const cleaned = match[1]!.replace(/[,.;:!?)]+$/, '')
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    result.push(cleaned)
  }
  return result
}
