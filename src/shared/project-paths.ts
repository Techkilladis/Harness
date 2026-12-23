// Shared Node path/retention helpers used by both main and agent-host (ADR 0002).
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, win32 } from 'node:path'

export const RETENTION_FILE = 'retention.json'

export function normalizeFolderKey(folder: string): string {
  return win32.resolve(folder).toLowerCase()
}

/** Per-project app data folder (`%APPDATA%\Harness\projects\<id>`). Windows paths ignore case and trailing separators. */
export function projectDir(root: string, folder: string): string {
  const hash = createHash('sha256').update(normalizeFolderKey(folder)).digest('hex').slice(0, 16)
  return join(root, 'projects', hash)
}

export function isRecordingKept(captureDir: string): boolean {
  const file = join(captureDir, RETENTION_FILE)
  if (!existsSync(file)) return false
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { kept?: boolean }
    return Boolean(parsed.kept)
  } catch {
    return false
  }
}
