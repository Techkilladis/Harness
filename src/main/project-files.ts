// Lists project files for the composer's @file fuzzy picker, respecting .gitignore (P1.12).
import { execFile } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const MAX_FILES = 5000
const ALWAYS_IGNORED = new Set(['.git', 'node_modules'])

function parseSimpleGitignore(folder: string): RegExp[] {
  let content = ''
  try {
    content = readFileSync(join(folder, '.gitignore'), 'utf8')
  } catch {
    return []
  }
  const patterns: RegExp[] = []
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith('!')) continue
    const normalized = line.replace(/^\//, '').replace(/\/+$/, '')
    if (!normalized) continue
    const escaped = normalized
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
    const prefix = line.startsWith('/') ? '^' : '(^|/)'
    patterns.push(new RegExp(`${prefix}${escaped}(/|$)`))
  }
  return patterns
}

function walkFallback(root: string): string[] {
  const ignore = parseSimpleGitignore(root)
  const files: string[] = []

  const visit = (dir: string) => {
    if (files.length >= MAX_FILES) return
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return
      if (ALWAYS_IGNORED.has(entry)) continue
      const full = join(dir, entry)
      const rel = relative(root, full).replace(/\\/g, '/')
      if (ignore.some((re) => re.test(rel))) continue
      let st
      try {
        st = statSync(full)
      } catch {
        continue
      }
      if (st.isDirectory()) visit(full)
      else if (st.isFile()) files.push(rel)
    }
  }

  visit(root)
  return files.sort((a, b) => a.localeCompare(b))
}

/** Lists project-relative file paths (forward slashes), respecting `.gitignore`. */
export async function listProjectFiles(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    })
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/\\/g, '/'))
      .filter(Boolean)
      .slice(0, MAX_FILES)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return walkFallback(cwd)
  }
}
