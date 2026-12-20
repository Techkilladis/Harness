// Per-turn diffs (SPEC "Architecture" & "Agent Panel"): hidden git-ref snapshots before and after
// each turn, never touching the user's branches, index or working tree. Falls back to edit tool calls
// outside a git repository.
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { FileDiff } from '../shared/event-log'

const execFileAsync = promisify(execFile)
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export interface RecordedToolEdit {
  path: string
  input: Record<string, unknown>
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

/** Fallback diff builder for non-git folders using edit tool call arguments. */
export function diffsFromToolEdits(edits: RecordedToolEdit[]): FileDiff[] {
  const byPath = new Map<string, FileDiff>()
  for (const edit of edits) {
    if (!edit.path) continue
    const oldLines = linesOf(edit.input.old_string)
    const newLines = linesOf(edit.input.new_string ?? edit.input.content)
    const added = newLines.length
    const deleted = oldLines.length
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
  recordToolEdit(path: string, input: Record<string, unknown>): void
  endTurn(turnId: string): Promise<TurnDiffResult | null>
}

export function createTurnDiffTracker(cwd: string, scopeId: string): TurnDiffTracker {
  const safeScope = scopeId.replace(/[^a-zA-Z0-9_-]/g, '_')
  let gitRoot: string | null = null
  let beforeTree: string | null = null
  let toolEdits: RecordedToolEdit[] = []

  return {
    async beginTurn() {
      toolEdits = []
      gitRoot = await findGitRoot(cwd)
      beforeTree = gitRoot ? await snapshotTree(gitRoot) : null
    },
    recordToolEdit(path, input) {
      toolEdits.push({ path, input })
    },
    async endTurn(turnId) {
      if (gitRoot && beforeTree) {
        const afterTree = await snapshotTree(gitRoot)
        const files = await diffTrees(gitRoot, beforeTree, afterTree)
        const safeTurn = turnId.replace(/[^a-zA-Z0-9_-]/g, '_')
        if (files.length > 0) {
          await saveHiddenRef(gitRoot, `refs/harness/${safeScope}/${safeTurn}-before`, beforeTree)
          await saveHiddenRef(gitRoot, `refs/harness/${safeScope}/${safeTurn}-after`, afterTree)
        }
        beforeTree = null
        return files.length > 0 ? { source: 'git', files } : null
      }
      const files = diffsFromToolEdits(toolEdits)
      toolEdits = []
      return files.length > 0 ? { source: 'tools', files } : null
    },
  }
}
