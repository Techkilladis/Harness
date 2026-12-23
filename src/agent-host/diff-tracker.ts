// Per-turn diffs (SPEC "Architecture" & "Agent Panel"): hidden git-ref snapshots before and after
// each turn, never touching the user's branches, index or working tree. Falls back to edit tool calls
// outside a git repository.
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { FileDiff } from '../shared/event-log'

const execFileAsync = promisify(execFile)
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export interface RecordedToolEdit {
  path: string
  input: Record<string, unknown>
}

interface PendingToolEdit extends RecordedToolEdit {
  absPath: string | null
  before: string | null
}

export interface TurnDiffResult {
  source: 'git' | 'tools'
  files: FileDiff[]
}

async function git(root: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', root, ...args], {
    env: env ?? process.env,
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  })
  return stdout
}

async function findGitRoot(cwd: string): Promise<string | null> {
  try {
    const out = await git(cwd, ['rev-parse', '--show-toplevel'])
    return out.trim() || null
  } catch {
    return null
  }
}

/** Snapshots the entire working tree (tracked + non-ignored untracked) using an isolated index. */
async function snapshotTree(root: string): Promise<string> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'harness-git-idx-'))
  const indexFile = join(tmpDir, 'index')
  try {
    const env = { ...process.env, GIT_INDEX_FILE: indexFile }
    await git(root, ['add', '-A'], env)
    const tree = (await git(root, ['write-tree'], env)).trim()
    return tree || EMPTY_TREE
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

async function saveHiddenRef(root: string, refName: string, tree: string): Promise<void> {
  try {
    const commit = (await git(root, ['commit-tree', tree, '-m', 'harness snapshot'])).trim()
    if (commit) await git(root, ['update-ref', refName, commit])
  } catch {
    // Hidden ref bookkeeping is best-effort; diff computation uses the tree SHAs directly.
  }
}

export async function diffTrees(root: string, beforeTree: string, afterTree: string): Promise<FileDiff[]> {
  if (beforeTree === afterTree) return []
  const numstat = await git(root, ['diff', '--numstat', beforeTree, afterTree])
  const lines = numstat
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const files: FileDiff[] = []
  for (const line of lines) {
    const [addedRaw, deletedRaw, ...rest] = line.split('\t')
    const path = rest.join('\t')
    if (!path) continue
    const added = addedRaw === '-' ? 0 : Number.parseInt(addedRaw ?? '0', 10) || 0
    const deleted = deletedRaw === '-' ? 0 : Number.parseInt(deletedRaw ?? '0', 10) || 0
    const patch = (await git(root, ['diff', '--unified=3', beforeTree, afterTree, '--', path])).trimEnd()
    files.push({ path, added, deleted, patch })
  }
  return files
}

function linesOf(value: unknown): string[] {
  if (typeof value !== 'string' || value.length === 0) return []
  return value.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
}

function safeRefSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_')
}

function resolveEditPath(cwd: string, relPath: string, input: Record<string, unknown>): string | null {
  const raw = input.Path ?? input.file_path ?? input.path
  if (typeof raw === 'string' && raw.length > 0) return isAbsolute(raw) ? raw : join(cwd, raw)
  if (!relPath) return null
  return isAbsolute(relPath) ? relPath : join(cwd, relPath)
}

function readTextIfExists(filePath: string | null): string | null {
  if (!filePath) return null
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}

async function diffStrings(relPath: string, before: string, after: string): Promise<FileDiff | null> {
  if (before === after) return null
  const tmpDir = mkdtempSync(join(tmpdir(), 'harness-diff-'))
  const beforeFile = join(tmpDir, 'before')
  const afterFile = join(tmpDir, 'after')
  try {
    writeFileSync(beforeFile, before, 'utf8')
    writeFileSync(afterFile, after, 'utf8')
    // `git diff --no-index` exits with code 1 when files differ.
    let stdout = ''
    try {
      const res = await execFileAsync('git', ['diff', '--no-index', '--unified=3', beforeFile, afterFile], {
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      })
      stdout = res.stdout
    } catch (error) {
      const err = error as { code?: number; stdout?: string }
      if (err.code !== 1 || typeof err.stdout !== 'string') throw error
      stdout = err.stdout
    }
    const rawLines = stdout.replace(/\r\n/g, '\n').trimEnd().split('\n')
    let added = 0
    let deleted = 0
    const lines = rawLines.flatMap((line) => {
      if (line.startsWith('diff --git ') || line.startsWith('index ')) return []
      if (line.startsWith('--- ')) return [`--- a/${relPath}`]
      if (line.startsWith('+++ ')) return [`+++ b/${relPath}`]
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) deleted++
      return [line]
    })
    if (added === 0 && deleted === 0) return null
    return { path: relPath, added, deleted, patch: lines.join('\n') }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** Fallback diff builder for non-git folders using edit tool call arguments. */
export function diffsFromToolEdits(edits: RecordedToolEdit[]): FileDiff[] {
  const byPath = new Map<string, FileDiff>()
  for (const edit of edits) {
    if (!edit.path) continue
    const oldLines = linesOf(edit.input.old_string ?? edit.input.Target ?? edit.input.oldText)
    const newLines = linesOf(
      edit.input.new_string ?? edit.input.Replacement ?? edit.input.content ?? edit.input.Content ?? edit.input.newText,
    )
    const added = newLines.length
    const deleted = oldLines.length
    if (added === 0 && deleted === 0) continue
    const body = [
      ...oldLines.map((line) => `-${line}`),
      ...newLines.map((line) => `+${line}`),
    ]
    const patch = [
      `--- a/${edit.path}`,
      `+++ b/${edit.path}`,
      `@@ -${deleted > 0 ? 1 : 0},${deleted} +${added > 0 ? 1 : 0},${added} @@`,
      ...body,
    ].join('\n')
    const existing = byPath.get(edit.path)
    if (existing) {
      byPath.set(edit.path, {
        path: edit.path,
        added: existing.added + added,
        deleted: existing.deleted + deleted,
        patch: `${existing.patch}\n${patch}`,
      })
    } else {
      byPath.set(edit.path, { path: edit.path, added, deleted, patch })
    }
  }
  return [...byPath.values()]
}

export interface TurnDiffTracker {
  beginTurn(): Promise<void>
  recordToolEdit(toolCallId: string, path: string, input: Record<string, unknown>): void
  completeToolEdit(toolCallId: string, isError: boolean): void
  endTurn(turnId: string): Promise<TurnDiffResult | null>
}

export function createTurnDiffTracker(cwd: string, scopeId: string): TurnDiffTracker {
  const safeScope = safeRefSegment(scopeId)
  let gitRoot: string | null = null
  let beforeTree: string | null = null
  let pendingEdits = new Map<string, PendingToolEdit>()
  let completedEdits: PendingToolEdit[] = []

  return {
    async beginTurn() {
      pendingEdits = new Map()
      completedEdits = []
      gitRoot = await findGitRoot(cwd)
      beforeTree = gitRoot ? await snapshotTree(gitRoot) : null
    },
    recordToolEdit(toolCallId, path, input) {
      if (gitRoot) return
      const absPath = resolveEditPath(cwd, path, input)
      pendingEdits.set(toolCallId, { path, input, absPath, before: readTextIfExists(absPath) })
    },
    completeToolEdit(toolCallId, isError) {
      const edit = pendingEdits.get(toolCallId)
      if (!edit) return
      pendingEdits.delete(toolCallId)
      if (!isError) completedEdits.push(edit)
    },
    async endTurn(turnId) {
      if (gitRoot && beforeTree) {
        const afterTree = await snapshotTree(gitRoot)
        const files = await diffTrees(gitRoot, beforeTree, afterTree)
        const safeTurn = safeRefSegment(turnId)
        if (files.length > 0) {
          await saveHiddenRef(gitRoot, `refs/harness/${safeScope}/${safeTurn}-before`, beforeTree)
          await saveHiddenRef(gitRoot, `refs/harness/${safeScope}/${safeTurn}-after`, afterTree)
        }
        beforeTree = null
        return files.length > 0 ? { source: 'git', files } : null
      }
      const edits = completedEdits
      pendingEdits = new Map()
      completedEdits = []

      const byPath = new Map<string, { before: string | null; absPath: string | null; edits: RecordedToolEdit[] }>()
      for (const edit of edits) {
        if (!edit.path) continue
        const group = byPath.get(edit.path)
        if (group) group.edits.push(edit)
        else byPath.set(edit.path, { before: edit.before, absPath: edit.absPath, edits: [edit] })
      }

      const files: FileDiff[] = []
      for (const [path, group] of byPath) {
        const after = readTextIfExists(group.absPath)
        if (group.before !== null || after !== null) {
          const fileDiff = await diffStrings(path, group.before ?? '', after ?? '')
          if (fileDiff) files.push(fileDiff)
        } else {
          files.push(...diffsFromToolEdits(group.edits))
        }
      }
      return files.length > 0 ? { source: 'tools', files } : null
    },
  }
}
