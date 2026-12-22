// Recording retention & storage management (SPEC "Recording" & "Persistence").
// Keeps Context Packs referenced by an Event Log; deletes raw video/audio after 14 days (or on demand) unless kept.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ClearRawVideoResult, StorageStats } from '../shared/protocol'

export const RAW_MEDIA_RETENTION_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
const RETENTION_FILE = 'retention.json'
const RAW_MEDIA_EXTENSIONS = new Set(['.webm', '.mp4', '.mkv', '.wav', '.ogg', '.m4a', '.mp3'])

export interface SweepRetentionOptions {
  now?: number
  deleteRawNow?: boolean
  deleteUnsentPacks?: boolean
  activeCaptureIds?: ReadonlySet<string>
}

export interface SweepRetentionResult extends ClearRawVideoResult {
  deletedPacks: number
}

export function isRawMediaFile(filename: string): boolean {
  return RAW_MEDIA_EXTENSIONS.has(extname(filename).toLowerCase())
}

function isPackRawMediaFile(filename: string, rawNames: ReadonlySet<string>): boolean {
  return isRawMediaFile(filename) || rawNames.has(filename.toLowerCase())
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

export function setRecordingKept(capturesDir: string, captureId: string, kept: boolean): void {
  const dir = join(capturesDir, captureId)
  if (!existsSync(dir)) return
  writeFileSync(join(dir, RETENTION_FILE), JSON.stringify({ kept }, null, 2), 'utf8')
}

export function readReferencedRecordingIds(projectDataDir: string): Set<string> {
  const ids = new Set<string>()
  const eventsDir = join(projectDataDir, 'events')
  if (!existsSync(eventsDir)) return ids
  for (const file of readdirSync(eventsDir)) {
    if (!file.endsWith('.sqlite')) continue
    let db: DatabaseSync | null = null
    try {
      db = new DatabaseSync(join(eventsDir, file))
      const rows = db.prepare("SELECT payload FROM events WHERE type = 'recording-batch'").all() as { payload: string }[]
      for (const row of rows) {
        const parsed = JSON.parse(row.payload) as { recordings?: { id?: string }[] }
        for (const rec of parsed.recordings ?? []) {
          if (typeof rec.id === 'string' && rec.id) ids.add(rec.id)
        }
      }
    } catch {
      // Skip corrupt or unreadable sqlite event logs so retention sweeps stay safe.
    } finally {
      try {
        db?.close()
      } catch {
        // Ignore close error on unreadable db.
      }
    }
  }
  return ids
}

function readPackMeta(captureDir: string): { createdAt: number; rawNames: Set<string> } {
  const rawNames = new Set<string>()
  let createdAt = 0
  const packFile = join(captureDir, 'pack.json')
  if (existsSync(packFile)) {
    try {
      const parsed = JSON.parse(readFileSync(packFile, 'utf8')) as {
        createdAt?: number
        videoPath?: string
        audioPath?: string
      }
      if (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)) createdAt = parsed.createdAt
      if (typeof parsed.videoPath === 'string' && parsed.videoPath) rawNames.add(basename(parsed.videoPath).toLowerCase())
      if (typeof parsed.audioPath === 'string' && parsed.audioPath) rawNames.add(basename(parsed.audioPath).toLowerCase())
    } catch {
      // Fall back to directory mtime and extension matching.
    }
  }
  if (!createdAt) {
    try {
      createdAt = statSync(captureDir).mtimeMs
    } catch {
      createdAt = Date.now()
    }
  }
  return { createdAt, rawNames }
}

function listProjectDataDirs(userData: string): string[] {
  const projectsRoot = join(userData, 'projects')
  if (!existsSync(projectsRoot)) return []
  const dirs: string[] = []
  for (const entry of readdirSync(projectsRoot, { withFileTypes: true })) {
    if (entry.isDirectory()) dirs.push(join(projectsRoot, entry.name))
  }
  return dirs
}

function listCaptureDirs(projectDataDir: string): { id: string; dir: string }[] {
  const capturesDir = join(projectDataDir, 'captures')
  if (!existsSync(capturesDir)) return []
  const dirs: { id: string; dir: string }[] = []
  for (const entry of readdirSync(capturesDir, { withFileTypes: true })) {
    if (entry.isDirectory()) dirs.push({ id: entry.name, dir: join(capturesDir, entry.name) })
  }
  return dirs
}

function dirSizeBytes(dir: string): number {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    try {
      if (entry.isDirectory()) total += dirSizeBytes(full)
      else if (entry.isFile()) total += statSync(full).size
    } catch {
      // Ignore vanishing files.
    }
  }
  return total
}

export function getStorageStats(userData: string): StorageStats {
  let totalBytes = dirSizeBytes(join(userData, 'models'))
  let rawMediaBytes = 0
  let packCount = 0
  let keptCount = 0

  for (const pDir of listProjectDataDirs(userData)) {
    totalBytes += dirSizeBytes(join(pDir, 'events'))
    for (const { dir: captureDir } of listCaptureDirs(pDir)) {
      packCount++
      if (isRecordingKept(captureDir)) keptCount++
      const { rawNames } = readPackMeta(captureDir)
      for (const file of readdirSync(captureDir, { withFileTypes: true })) {
        const full = join(captureDir, file.name)
        try {
          if (file.isDirectory()) {
            totalBytes += dirSizeBytes(full)
            continue
          }
          if (!file.isFile()) continue
          const size = statSync(full).size
          totalBytes += size
          if (isPackRawMediaFile(file.name, rawNames)) {
            rawMediaBytes += size
          }
        } catch {
          // Ignore vanishing files.
        }
      }
    }
  }

  return { totalBytes, rawMediaBytes, packCount, keptCount }
}

export function sweepRecordingRetention(userData: string, options: SweepRetentionOptions = {}): SweepRetentionResult {
  const now = options.now ?? Date.now()
  const cutoffMs = RAW_MEDIA_RETENTION_DAYS * DAY_MS
  let deletedRawBytes = 0
  let deletedRawFiles = 0
  let deletedPacks = 0

  for (const pDir of listProjectDataDirs(userData)) {
    const captureDirs = listCaptureDirs(pDir)
    if (captureDirs.length === 0) continue
    const referenced = options.deleteUnsentPacks ? readReferencedRecordingIds(pDir) : null

    for (const { id: captureId, dir: captureDir } of captureDirs) {
      if (options.activeCaptureIds?.has(captureId)) continue
      if (isRecordingKept(captureDir)) continue

      if (options.deleteUnsentPacks && referenced && !referenced.has(captureId)) {
        rmSync(captureDir, { recursive: true, force: true })
        deletedPacks++
        continue
      }

      const { createdAt, rawNames } = readPackMeta(captureDir)
      const expired = now - createdAt >= cutoffMs
      if (!options.deleteRawNow && !expired) continue

      for (const file of readdirSync(captureDir, { withFileTypes: true })) {
        if (!file.isFile()) continue
        if (!isPackRawMediaFile(file.name, rawNames)) continue
        const full = join(captureDir, file.name)
        try {
          const size = statSync(full).size
          rmSync(full, { force: true })
          deletedRawBytes += size
          deletedRawFiles++
        } catch {
          // Ignore already-deleted files.
        }
      }
    }
  }

  return { deletedRawBytes, deletedRawFiles, deletedPacks }
}

export function clearRawVideoNow(
  userData: string,
  activeCaptureIds?: ReadonlySet<string>,
): ClearRawVideoResult {
  const { deletedRawBytes, deletedRawFiles } = sweepRecordingRetention(userData, {
    deleteRawNow: true,
    deleteUnsentPacks: false,
    activeCaptureIds,
  })
  return { deletedRawBytes, deletedRawFiles }
}
