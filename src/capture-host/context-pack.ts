// Context Pack builder for the Capture host (P3.1).
// Extracts first, last, and scene-change keyframes (threshold 0.1, max width 1280px), dedupes near-duplicates,
// caps at 20, and writes `context.md` + `pack.json` into `captures/<capture-id>/`.
import { execFile } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  buildContextMarkdown,
  KEYFRAME_MAX_WIDTH,
  SCENE_CHANGE_THRESHOLD,
  selectKeyframes,
  type ContextPack,
  type KeyframeCandidate,
  type RecordingEvent,
  type RecordingKeyframe,
  type TranscriptSegment,
} from '../shared/recording'

const execFileAsync = promisify(execFile)

/** Resolves the bundled ffmpeg binary (`resources/bin/ffmpeg.exe`), override env, or `ffmpeg` on PATH. */
export function resolveFfmpegPath(options: { resourcesPath?: string; cwd?: string } = {}): string {
  const override = process.env.HARNESS_FFMPEG_PATH
  if (override && existsSync(override)) return override
  const resourcesPath = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resourcesPath) {
    const bundled = join(resourcesPath, 'bin', 'ffmpeg.exe')
    if (existsSync(bundled)) return bundled
  }
  const devBundled = join(options.cwd ?? process.cwd(), 'resources', 'bin', 'ffmpeg.exe')
  if (existsSync(devBundled)) return devBundled
  return 'ffmpeg'
}

/** Downsamples a raw buffer into a fixed 64-byte signature for cheap near-duplicate detection. */
export function bufferSignature(bytes: Uint8Array, samples = 64): Uint8Array {
  if (bytes.length === 0) return new Uint8Array(samples)
  const sig = new Uint8Array(samples)
  for (let i = 0; i < samples; i++) {
    const idx = Math.floor((i * bytes.length) / samples)
    sig[i] = bytes[idx] ?? 0
  }
  return sig
}

export interface FfmpegRunner {
  extract(input: {
    videoPath: string
    outDir: string
    durationSec: number
    threshold: number
    maxWidth: number
  }): Promise<KeyframeCandidate[]>
}

/** Parses `pts_time:<sec>` lines emitted by ffmpeg's `showinfo` filter. */
export function parseShowinfoTimestamps(stderr: string): number[] {
  const times: number[] = []
  const re = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(stderr)) !== null) {
    const t = Number(match[1])
    if (Number.isFinite(t)) times.push(t)
  }
  return times
}

export function createFfmpegRunner(ffmpegPath = resolveFfmpegPath()): FfmpegRunner {
  return {
    async extract({ videoPath, outDir, durationSec, threshold, maxWidth }) {
      const candidates: KeyframeCandidate[] = []
      const tempDir = join(outDir, '.frames-tmp')
      mkdirSync(tempDir, { recursive: true })
      try {
        // First frame + scene changes exceeding threshold.
        const pattern = join(tempDir, 'scene-%04d.png')
        const filter = `select='eq(n\\,0)+gt(scene\\,${threshold})',scale='min(${maxWidth}\\,iw)':-2,showinfo`
        const { stderr } = await execFileAsync(ffmpegPath, [
          '-y',
          '-i',
          videoPath,
          '-vf',
          filter,
          '-vsync',
          'vfr',
          pattern,
        ])
        const times = parseShowinfoTimestamps(stderr)
        const files = readdirSync(tempDir)
          .filter((f) => f.startsWith('scene-') && f.endsWith('.png'))
          .sort()

        for (let i = 0; i < files.length; i++) {
          const sourcePath = join(tempDir, files[i]!)
          const bytes = readFileSync(sourcePath)
          candidates.push({
            timeSec: times[i] ?? (i === 0 ? 0 : (durationSec * i) / Math.max(1, files.length - 1)),
            reason: i === 0 ? 'first' : 'scene',
            signature: bufferSignature(bytes),
            sourcePath,
          })
        }

        // Last frame (best effort).
        const lastPath = join(tempDir, 'last.png')
        await execFileAsync(ffmpegPath, [
          '-y',
          '-sseof',
          '-0.15',
          '-i',
          videoPath,
          '-vf',
          `scale='min(${maxWidth}\\,iw)':-2`,
          '-vframes',
          '1',
          lastPath,
        ]).catch(() => undefined)
        if (existsSync(lastPath)) {
          const bytes = readFileSync(lastPath)
          candidates.push({
            timeSec: Math.max(0, durationSec),
            reason: 'last',
            signature: bufferSignature(bytes),
            sourcePath: lastPath,
          })
        }
      } finally {
        // Keep temp dir until buildContextPack copies selected frames; caller cleans it up.
      }
      return candidates
    },
  }
}

function decodeDataUrl(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/[^;,]+;base64,(.*)$/s.exec(dataUrl)
  if (!match?.[1]) return null
  return new Uint8Array(Buffer.from(match[1], 'base64'))
}

export interface BuildContextPackOptions {
  captureId: string
  capturesDir: string
  durationSec: number
  url?: string
  videoPath?: string
  videoBytes?: Uint8Array
  wavPath?: string
  wavBytes?: Uint8Array
  stillFrames?: { timeSec: number; dataUrl: string }[]
  events?: RecordingEvent[]
  transcript?: TranscriptSegment[]
  ffmpegRunner?: FfmpegRunner
  createdAt?: number
}

/** Builds a Context Pack folder with keyframes (<=20, deduped), `context.md`, and `pack.json`. */
export async function buildContextPack(options: BuildContextPackOptions): Promise<ContextPack> {
  const packDir = join(options.capturesDir, options.captureId)
  mkdirSync(packDir, { recursive: true })

  let videoPath = options.videoPath
  if (options.videoBytes && options.videoBytes.byteLength > 0) {
    videoPath = join(packDir, 'raw.webm')
    writeFileSync(videoPath, options.videoBytes)
  } else if (options.videoPath && existsSync(options.videoPath) && options.videoPath !== join(packDir, 'raw.webm')) {
    const dest = join(packDir, 'raw.webm')
    copyFileSync(options.videoPath, dest)
    videoPath = dest
  }

  let audioPath = options.wavPath
  if (options.wavBytes && options.wavBytes.byteLength > 0) {
    audioPath = join(packDir, 'audio.wav')
    writeFileSync(audioPath, options.wavBytes)
  } else if (options.wavPath && existsSync(options.wavPath) && options.wavPath !== join(packDir, 'audio.wav')) {
    const dest = join(packDir, 'audio.wav')
    copyFileSync(options.wavPath, dest)
    audioPath = dest
  }

  const events = options.events ?? []
  const transcript = options.transcript ?? []
  let note: string | undefined
  let candidates: KeyframeCandidate[] = []

  const runner = options.ffmpegRunner ?? createFfmpegRunner()
  if (videoPath && existsSync(videoPath)) {
    try {
      candidates = await runner.extract({
        videoPath,
        outDir: packDir,
        durationSec: options.durationSec,
        threshold: SCENE_CHANGE_THRESHOLD,
        maxWidth: KEYFRAME_MAX_WIDTH,
      })
    } catch {
      note = 'ffmpeg unavailable; scene-change keyframes skipped'
    }
  }

  if (candidates.length === 0 && options.stillFrames && options.stillFrames.length > 0) {
    for (let i = 0; i < options.stillFrames.length; i++) {
      const frame = options.stillFrames[i]!
      const bytes = decodeDataUrl(frame.dataUrl)
      if (!bytes) continue
      candidates.push({
        timeSec: frame.timeSec,
        reason: i === 0 ? 'first' : i === options.stillFrames.length - 1 ? 'last' : 'scene',
        signature: bufferSignature(bytes),
        dataUrl: frame.dataUrl,
      })
    }
    if (note) note = 'ffmpeg unavailable; used Stage still keyframes'
  }

  const selected = selectKeyframes(candidates)
  const keyframes: RecordingKeyframe[] = []
  for (let i = 0; i < selected.length; i++) {
    const cand = selected[i]!
    const filename = `keyframe-${String(i + 1).padStart(2, '0')}.png`
    const destPath = join(packDir, filename)
    let dataUrl = cand.dataUrl
    if (cand.sourcePath && existsSync(cand.sourcePath)) {
      const bytes = readFileSync(cand.sourcePath)
      writeFileSync(destPath, bytes)
      dataUrl = `data:image/png;base64,${bytes.toString('base64')}`
    } else if (cand.dataUrl) {
      const bytes = decodeDataUrl(cand.dataUrl)
      if (bytes) writeFileSync(destPath, bytes)
    }
    keyframes.push({
      filename,
      path: destPath,
      timeSec: cand.timeSec,
      reason: cand.reason,
      ...(dataUrl ? { dataUrl } : {}),
    })
  }

  // Clean up ffmpeg scratch frames directory if created.
  const tempFrames = join(packDir, '.frames-tmp')
  if (existsSync(tempFrames)) rmSync(tempFrames, { recursive: true, force: true })

  const contextMd = buildContextMarkdown({
    id: options.captureId,
    durationSec: options.durationSec,
    ...(options.url ? { url: options.url } : {}),
    keyframes,
    transcript,
    events,
    ...(note ? { note } : {}),
  })
  const contextMdPath = join(packDir, 'context.md')
  writeFileSync(contextMdPath, contextMd, 'utf8')

  const pack: ContextPack = {
    id: options.captureId,
    dir: packDir,
    durationSec: options.durationSec,
    ...(options.url ? { url: options.url } : {}),
    keyframes,
    transcript,
    events,
    contextMd,
    contextMdPath,
    ...(videoPath ? { videoPath } : {}),
    ...(audioPath ? { audioPath } : {}),
    createdAt: options.createdAt ?? Date.now(),
    ...(note ? { note } : {}),
  }

  // Store metadata without inline dataUrls to keep pack.json small.
  const persisted = {
    ...pack,
    keyframes: pack.keyframes.map(({ dataUrl: _dataUrl, ...rest }) => rest),
  }
  writeFileSync(join(packDir, 'pack.json'), JSON.stringify(persisted, null, 2), 'utf8')

  return pack
}

/** Convenience helper used in tests / debugging. */
export function defaultTempCapturesDir(): string {
  return join(tmpdir(), 'harness-captures')
}
