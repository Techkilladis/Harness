import { mkdirSync, mkdtempSync, existsSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { formatBytes } from '../shared/recording'
import { projectDir } from './project-store'
import {
  clearRawVideoNow,
  getStorageStats,
  isRawMediaFile,
  isRecordingKept,
  RAW_MEDIA_RETENTION_DAYS,
  readReferencedRecordingIds,
  setRecordingKept,
  sweepRecordingRetention,
} from './recording-retention'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-retention-'))
  tempDirs.push(dir)
  return dir
}

function seedPack(
  capturesDir: string,
  captureId: string,
  options: { createdAt: number; rawBytes?: number; extraFiles?: Record<string, string | Buffer>; kept?: boolean } = {
    createdAt: Date.now(),
  },
): string {
  const dir = join(capturesDir, captureId)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'context.md'), '# Recording Context Pack\n', 'utf8')
  writeFileSync(join(dir, 'keyframe-01.png'), Buffer.alloc(64, 1))
  if (options.rawBytes !== 0) {
    writeFileSync(join(dir, 'raw.webm'), Buffer.alloc(options.rawBytes ?? 1024, 2))
    writeFileSync(join(dir, 'audio.wav'), Buffer.alloc(256, 3))
  }
  for (const [name, content] of Object.entries(options.extraFiles ?? {})) {
    writeFileSync(join(dir, name), content)
  }
  writeFileSync(
    join(dir, 'pack.json'),
    JSON.stringify({
      id: captureId,
      dir,
      durationSec: 2,
      keyframes: [{ filename: 'keyframe-01.png', path: join(dir, 'keyframe-01.png'), timeSec: 0, reason: 'first' }],
      transcript: [],
      events: [],
      contextMd: '# Recording Context Pack\n',
      contextMdPath: join(dir, 'context.md'),
      videoPath: join(dir, 'raw.webm'),
      audioPath: join(dir, 'audio.wav'),
      createdAt: options.createdAt,
    }),
    'utf8',
  )
  const mtime = new Date(options.createdAt)
  utimesSync(dir, mtime, mtime)
  if (options.kept) setRecordingKept(capturesDir, captureId, true)
  return dir
}

function seedEventLog(projectDataDir: string, sessionId: string, recordingIds: string[]): void {
  const eventsDir = join(projectDataDir, 'events')
  mkdirSync(eventsDir, { recursive: true })
  const db = new DatabaseSync(join(eventsDir, `${sessionId}.sqlite`))
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
    if (recordingIds.length > 0) {
      db.prepare('INSERT INTO events (type, payload, created_at) VALUES (?, ?, ?)').run(
        'recording-batch',
        JSON.stringify({
          type: 'recording-batch',
          id: 'recordings-0',
          recordings: recordingIds.map((id) => ({ id })),
        }),
        Date.now(),
      )
    }
  } finally {
    db.close()
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('recording-retention', () => {
  const dayMs = 24 * 60 * 60 * 1000
  const now = Date.UTC(2026, 11, 22, 12, 0, 0)

  it('classifies raw media files by extension', () => {
    for (const file of ['raw.webm', 'clip.MP4', 'a.mkv', 'audio.wav', 'voice.ogg', 'mic.m4a', 't.mp3']) {
      expect(isRawMediaFile(file)).toBe(true)
    }
    for (const file of ['keyframe-01.png', 'context.md', 'pack.json', 'retention.json']) {
      expect(isRawMediaFile(file)).toBe(false)
    }
  })

  it('persists Keep flag in retention.json and ignores missing capture dirs', () => {
    const capturesDir = join(makeTempDir(), 'captures')
    const packDir = seedPack(capturesDir, 'cap-1', { createdAt: now })
    expect(isRecordingKept(packDir)).toBe(false)

    setRecordingKept(capturesDir, 'cap-1', true)
    expect(isRecordingKept(packDir)).toBe(true)

    setRecordingKept(capturesDir, 'cap-1', false)
    expect(isRecordingKept(packDir)).toBe(false)

    setRecordingKept(capturesDir, 'missing', true)
    expect(existsSync(join(capturesDir, 'missing'))).toBe(false)
  })

  it('reads referenced recording IDs from sqlite event logs and skips corrupt files', () => {
    const pDir = makeTempDir()
    seedEventLog(pDir, 'sess-1', ['cap-a', 'cap-b'])
    writeFileSync(join(pDir, 'events', 'corrupt.sqlite'), 'not a sqlite db', 'utf8')

    const ids = readReferencedRecordingIds(pDir)
    expect([...ids].sort()).toEqual(['cap-a', 'cap-b'])
  })

  it('deletes raw media older than 14 days while keeping context.md, pack.json, and keyframes', () => {
    const userData = makeTempDir()
    const pDir = projectDir(userData, 'C:\\repo')
    const capturesDir = join(pDir, 'captures')
    const oldDir = seedPack(capturesDir, 'cap-old', { createdAt: now - RAW_MEDIA_RETENTION_DAYS * dayMs })
    const newDir = seedPack(capturesDir, 'cap-new', { createdAt: now - (RAW_MEDIA_RETENTION_DAYS - 1) * dayMs })
    seedEventLog(pDir, 'sess-1', ['cap-old', 'cap-new'])

    const res = sweepRecordingRetention(userData, { now })
    expect(res.deletedRawFiles).toBe(2)
    expect(res.deletedPacks).toBe(0)
    expect(existsSync(join(oldDir, 'raw.webm'))).toBe(false)
    expect(existsSync(join(oldDir, 'audio.wav'))).toBe(false)
    expect(existsSync(join(oldDir, 'context.md'))).toBe(true)
    expect(existsSync(join(oldDir, 'pack.json'))).toBe(true)
    expect(existsSync(join(oldDir, 'keyframe-01.png'))).toBe(true)
    expect(existsSync(join(newDir, 'raw.webm'))).toBe(true)
    expect(existsSync(join(newDir, 'audio.wav'))).toBe(true)
  })

  it('holds raw media when Keep is enabled, even during clearRawVideoNow', () => {
    const userData = makeTempDir()
    const pDir = projectDir(userData, 'C:\\repo')
    const capturesDir = join(pDir, 'captures')
    const keptDir = seedPack(capturesDir, 'cap-kept', { createdAt: now - 30 * dayMs, kept: true })
    const unkeptDir = seedPack(capturesDir, 'cap-unkept', { createdAt: now })
    seedEventLog(pDir, 'sess-1', ['cap-kept', 'cap-unkept'])

    const res = clearRawVideoNow(userData)
    expect(res.deletedRawFiles).toBe(2)
    expect(res.deletedRawBytes).toBe(1024 + 256)
    expect(existsSync(join(keptDir, 'raw.webm'))).toBe(true)
    expect(existsSync(join(keptDir, 'audio.wav'))).toBe(true)
    expect(existsSync(join(unkeptDir, 'raw.webm'))).toBe(false)
    expect(existsSync(join(unkeptDir, 'audio.wav'))).toBe(false)
    expect(existsSync(join(unkeptDir, 'context.md'))).toBe(true)
  })

  it('skips active capture IDs during clearRawVideoNow', () => {
    const userData = makeTempDir()
    const pDir = projectDir(userData, 'C:\\repo')
    const capturesDir = join(pDir, 'captures')
    const activeDir = seedPack(capturesDir, 'cap-active', { createdAt: now })
    const idleDir = seedPack(capturesDir, 'cap-idle', { createdAt: now })
    seedEventLog(pDir, 'sess-1', ['cap-active', 'cap-idle'])

    const res = clearRawVideoNow(userData, new Set(['cap-active']))
    expect(res.deletedRawFiles).toBe(2)
    expect(res.deletedRawBytes).toBe(1024 + 256)
    expect(existsSync(join(activeDir, 'raw.webm'))).toBe(true)
    expect(existsSync(join(activeDir, 'audio.wav'))).toBe(true)
    expect(existsSync(join(idleDir, 'raw.webm'))).toBe(false)
    expect(existsSync(join(idleDir, 'audio.wav'))).toBe(false)
  })

  it('deletes unreferenced (unsent) packs on sweep unless kept or active', () => {
    const userData = makeTempDir()
    const pDir = projectDir(userData, 'C:\\repo')
    const capturesDir = join(pDir, 'captures')
    const sentDir = seedPack(capturesDir, 'cap-sent', { createdAt: now })
    const unsentDir = seedPack(capturesDir, 'cap-unsent', { createdAt: now })
    const keptUnsentDir = seedPack(capturesDir, 'cap-kept-unsent', { createdAt: now, kept: true })
    const activeDir = seedPack(capturesDir, 'cap-active', { createdAt: now })
    seedEventLog(pDir, 'sess-1', ['cap-sent'])

    const res = sweepRecordingRetention(userData, {
      now,
      deleteUnsentPacks: true,
      activeCaptureIds: new Set(['cap-active']),
    })
    expect(res.deletedPacks).toBe(1)
    expect(existsSync(sentDir)).toBe(true)
    expect(existsSync(unsentDir)).toBe(false)
    expect(existsSync(keptUnsentDir)).toBe(true)
    expect(existsSync(activeDir)).toBe(true)
  })

  it('computes storage stats across all projects including events and models', () => {
    const userData = makeTempDir()
    const p1 = projectDir(userData, 'C:\\repo-one')
    const p2 = projectDir(userData, 'C:\\repo-two')
    seedPack(join(p1, 'captures'), 'cap-1', { createdAt: now, rawBytes: 2048, kept: true })
    seedPack(join(p2, 'captures'), 'cap-2', { createdAt: now, rawBytes: 512 })
    mkdirSync(join(userData, 'models'), { recursive: true })
    writeFileSync(join(userData, 'models', 'whisper.bin'), Buffer.alloc(4096, 4))
    seedEventLog(p1, 'sess-1', ['cap-1'])

    const stats = getStorageStats(userData)
    expect(stats.packCount).toBe(2)
    expect(stats.keptCount).toBe(1)
    expect(stats.rawMediaBytes).toBe(2048 + 256 + 512 + 256)
    expect(stats.totalBytes).toBeGreaterThan(stats.rawMediaBytes + 4096)
  })

  it('formats byte sizes cleanly', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.0 MB')
    expect(formatBytes(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB')
  })
})
