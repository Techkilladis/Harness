// Context Pack builder for the Capture host (P3.1).
// Extracts first, last, and scene-change keyframes (threshold 0.1, max width 1280px), dedupes near-duplicates,
// caps at 20, and writes `context.md` + `pack.json` into `captures/<capture-id>/`.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  ANDROID_PHYSICAL_TOUCH_NOTE,
  buildContextMarkdown,
  computeEventKeyframeTimes,
  KEYFRAME_MAX_WIDTH,
  SCENE_CHANGE_THRESHOLD,
  selectKeyframes,
  WINDOWS_HOOKS_FAILED_NOTE,
  type ClickRing,
  type ContextPack,
  type EventKeyframeSlot,
  type KeyframeCandidate,
  type RecordingEvent,
  type RecordingKeyframe,
  type StillFrameInput,
  type TranscriptSegment,
} from '../shared/recording'
import { drawClickRingOnPng } from './click-ring'
import { createWhisperTranscriber, type WhisperTranscriber } from './whisper'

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
  extractEventFrames?(input: {
    videoPath: string
    outDir: string
    slots: readonly EventKeyframeSlot[]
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
      return candidates
    },
    async extractEventFrames({ videoPath, outDir, slots, maxWidth }) {
      if (slots.length === 0) return []
      const tempDir = join(outDir, '.frames-tmp')
      mkdirSync(tempDir, { recursive: true })
      const candidates: KeyframeCandidate[] = []
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!
        const outPath = join(tempDir, `event-${String(i + 1).padStart(4, '0')}.png`)
        await execFileAsync(ffmpegPath, [
          '-y',
          '-ss',
          slot.timeSec.toFixed(3),
          '-i',
          videoPath,
          '-vf',
          `scale='min(${maxWidth}\\,iw)':-2`,
          '-vframes',
          '1',
          outPath,
        ]).catch(() => undefined)
        if (!existsSync(outPath)) continue
        const bytes = readFileSync(outPath)
        const clickRing = clickRingFromEvent(slot.event)
        candidates.push({
          timeSec: slot.timeSec,
          reason: 'event',
          signature: bufferSignature(bytes),
          sourcePath: outPath,
          ...(clickRing ? { clickRing } : {}),
        })
      }
      return candidates
    },
  }
}

function clickRingFromEvent(event: RecordingEvent): ClickRing | undefined {
  if (event.kind !== 'click' || typeof event.x !== 'number' || typeof event.y !== 'number') return undefined
  return {
    x: event.x,
    y: event.y,
    ...(typeof event.viewportWidth === 'number' ? { viewportWidth: event.viewportWidth } : {}),
    ...(typeof event.viewportHeight === 'number' ? { viewportHeight: event.viewportHeight } : {}),
  }
}

function decodeDataUrl(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/[^;,]+;base64,(.*)$/s.exec(dataUrl)
  if (!match?.[1]) return null
  return new Uint8Array(Buffer.from(match[1], 'base64'))
}

function saveMediaBytes(packDir: string, filename: string, bytes?: Uint8Array): string | undefined {
  if (!bytes || bytes.byteLength === 0) return undefined
  const dest = join(packDir, filename)
  writeFileSync(dest, bytes)
  return dest
}

export interface BuildContextPackOptions {
  captureId: string
  capturesDir: string
  modelsDir?: string
  durationSec: number
  url?: string
  videoBytes?: Uint8Array
  wavBytes?: Uint8Array
  stillFrames?: StillFrameInput[]
  events?: RecordingEvent[]
  transcript?: TranscriptSegment[]
  ffmpegRunner?: FfmpegRunner
  whisperTranscriber?: WhisperTranscriber
  createdAt?: number
  hooksFailed?: boolean
  physicalTouchesNotCaptured?: boolean
}

/** Builds a Context Pack folder with keyframes (<=20, deduped), `context.md`, and `pack.json`. */
export async function buildContextPack(options: BuildContextPackOptions): Promise<ContextPack> {
  const packDir = join(options.capturesDir, options.captureId)
  mkdirSync(packDir, { recursive: true })

  const videoPath = saveMediaBytes(packDir, 'raw.webm', options.videoBytes)
  const audioPath = saveMediaBytes(packDir, 'audio.wav', options.wavBytes)

  const events = [...(options.events ?? [])].sort((a, b) => a.timeSec - b.timeSec)
  const eventSlots = options.hooksFailed ? [] : computeEventKeyframeTimes(events, options.durationSec)
  let transcript = options.transcript ?? []
  let whisperNote: string | undefined
  let ffmpegNote: string | undefined
  if (audioPath && existsSync(audioPath) && transcript.length === 0 && (options.whisperTranscriber || options.modelsDir)) {
    const transcriber = options.whisperTranscriber ?? createWhisperTranscriber()
    try {
      transcript = await transcriber.transcribe({
        wavPath: audioPath,
        modelsDir: options.modelsDir ?? join(options.capturesDir, '..', '..', 'models'),
      })
    } catch {
      whisperNote = 'whisper.cpp unavailable; audio saved without transcript'
    }
  }
  let candidates: KeyframeCandidate[] = []
  const keyframes: RecordingKeyframe[] = []
  const tempFrames = join(packDir, '.frames-tmp')

  try {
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
        if (eventSlots.length > 0 && runner.extractEventFrames) {
          const eventFrames = await runner.extractEventFrames({
            videoPath,
            outDir: packDir,
            slots: eventSlots,
            maxWidth: KEYFRAME_MAX_WIDTH,
          })
          candidates.push(...eventFrames)
        }
      } catch {
        ffmpegNote = 'ffmpeg unavailable; scene-change keyframes skipped'
      }
    }

    if (candidates.length === 0 && options.stillFrames && options.stillFrames.length > 0) {
      for (let i = 0; i < options.stillFrames.length; i++) {
        const frame = options.stillFrames[i]!
        const bytes = decodeDataUrl(frame.dataUrl)
        if (!bytes) continue
        candidates.push({
          timeSec: frame.timeSec,
          reason: frame.reason ?? (i === 0 ? 'first' : i === options.stillFrames.length - 1 ? 'last' : 'scene'),
          signature: bufferSignature(bytes),
          dataUrl: frame.dataUrl,
          ...(frame.clickRing ? { clickRing: frame.clickRing } : {}),
        })
      }
      if (ffmpegNote) ffmpegNote = 'ffmpeg unavailable; used Stage still keyframes'
    }

    const selected = selectKeyframes(candidates)
    for (let i = 0; i < selected.length; i++) {
      const cand = selected[i]!
      const filename = `keyframe-${String(i + 1).padStart(2, '0')}.png`
      const destPath = join(packDir, filename)
      let bytes: Uint8Array | null = null
      if (cand.sourcePath && existsSync(cand.sourcePath)) {
        bytes = new Uint8Array(readFileSync(cand.sourcePath))
      } else if (cand.dataUrl) {
        bytes = decodeDataUrl(cand.dataUrl)
      }
      let dataUrl = cand.dataUrl
      if (bytes) {
        const finalBytes = cand.clickRing ? drawClickRingOnPng(bytes, cand.clickRing) : bytes
        writeFileSync(destPath, finalBytes)
        dataUrl = `data:image/png;base64,${Buffer.from(finalBytes).toString('base64')}`
      }
      keyframes.push({
        filename,
        path: destPath,
        timeSec: cand.timeSec,
        reason: cand.reason,
        ...(dataUrl ? { dataUrl } : {}),
      })
    }
  } finally {
    if (existsSync(tempFrames)) rmSync(tempFrames, { recursive: true, force: true })
  }

  const notes = [
    options.hooksFailed ? WINDOWS_HOOKS_FAILED_NOTE : undefined,
    options.physicalTouchesNotCaptured ? ANDROID_PHYSICAL_TOUCH_NOTE : undefined,
    whisperNote,
    ffmpegNote,
  ].filter((n): n is string => Boolean(n))
  const note = notes.length > 0 ? notes.join('; ') : undefined

  const contextMd = buildContextMarkdown({
    id: options.captureId,
    durationSec: options.durationSec,
    ...(options.url ? { url: options.url } : {}),
    keyframes,
    transcript,
    events,
    ...(options.hooksFailed ? { hooksFailed: true } : {}),
    ...(options.physicalTouchesNotCaptured ? { physicalTouchesNotCaptured: true } : {}),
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
