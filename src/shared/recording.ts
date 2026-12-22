// Shared Recording types, keyframe selection, Context Pack markdown, and prompt formatting (P3.1 + P3.5 + P3.6).
import { formatAndroidSelector, type AndroidElementInfo } from './android-uia'
import { formatUiaAncestorPath, formatUiaElementLabel, formatUiaSelector, type UiaElementInfo } from './uia'

export type KeyframeReason = 'first' | 'last' | 'scene' | 'event'

export interface ClickRing {
  x: number
  y: number
  viewportWidth?: number
  viewportHeight?: number
}

export interface RecordingEvent {
  timeSec: number
  kind: 'click' | 'key' | 'note'
  label?: string
  /** CSS selector of the interacted element (web input capture). */
  selector?: string
  /** Click coordinates in CSS pixels relative to the Stage viewport. */
  x?: number
  y?: number
  /** Stage viewport size in CSS pixels at event time (scales click rings onto keyframes). */
  viewportWidth?: number
  viewportHeight?: number
  /** Windows UI Automation element metadata attached to native Windows input events. */
  element?: UiaElementInfo
  /** Android uiautomator element metadata attached to scrcpy-forwarded input events. */
  androidElement?: AndroidElementInfo
}

/** Input event payload emitted by the injected Stage listener before the renderer stamps `timeSec`. */
export type CapturedRecordingInputEvent = Omit<RecordingEvent, 'timeSec'>

export interface EventKeyframeSlot {
  timeSec: number
  phase: 'before' | 'after'
  event: RecordingEvent
}

export interface StillFrameInput {
  timeSec: number
  dataUrl: string
  reason?: KeyframeReason
  clickRing?: ClickRing
}

export interface TranscriptSegment {
  startSec: number
  endSec: number
  text: string
}

export interface RecordingKeyframe {
  filename: string
  path: string
  timeSec: number
  reason: KeyframeReason
  /** Optional base64 PNG data URL for renderer chip preview / inline Agent image delivery. */
  dataUrl?: string
}

export interface ContextPack {
  id: string
  dir: string
  durationSec: number
  url?: string
  keyframes: RecordingKeyframe[]
  transcript: TranscriptSegment[]
  events: RecordingEvent[]
  contextMd: string
  contextMdPath: string
  videoPath?: string
  audioPath?: string
  createdAt: number
  note?: string
  /** True when the user pinned Keep so retention sweeps preserve raw video/audio. */
  kept?: boolean
  /** Renderer-only transient state while the Capture host builds the pack (`processing` -> `ready`). */
  status?: 'processing' | 'ready'
}

export interface KeyframeCandidate {
  timeSec: number
  reason: KeyframeReason
  /** Raw bytes or small signature used to drop near-duplicate adjacent frames. */
  signature: Uint8Array
  sourcePath?: string
  dataUrl?: string
  /** Optional click coordinates to draw a ring onto this keyframe when saved. */
  clickRing?: ClickRing
}

export const MAX_CONTEXT_PACK_KEYFRAMES = 20
export const SCENE_CHANGE_THRESHOLD = 0.1
export const KEYFRAME_MAX_WIDTH = 1280
export const RECORDING_WARNING_SEC = 270
export const RECORDING_MAX_SEC = 300
export const RECORDING_PREVIEW_MAX_KEYFRAMES = 4
export const RECORDING_PREVIEW_MAX_TRANSCRIPT_LINES = 3
/** Offset before/after each input event when sampling event-driven keyframes. */
export const EVENT_KEYFRAME_OFFSET_SEC = 0.15
/** Normalized byte-distance threshold below which consecutive frames count as near-duplicates. */
export const DEDUPE_DISTANCE_THRESHOLD = 0.02
export const DEFAULT_WHISPER_MODEL = 'ggml-base.en.bin'
export const DEFAULT_WHISPER_MODEL_URL =
  `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${DEFAULT_WHISPER_MODEL}`
export const WINDOWS_HOOKS_FAILED_NOTE = 'Input hooks failed; keyframes come only from scene changes'
export const ANDROID_PHYSICAL_TOUCH_NOTE = "Touches on the physical device aren't captured"

export type RecordingLimitState = 'ok' | 'warning' | 'max'

/** Classifies elapsed recording time against the 4:30 warning and 5:00 automatic stop. */
export function getRecordingLimitState(elapsedMs: number): RecordingLimitState {
  if (elapsedMs >= RECORDING_MAX_SEC * 1000) return 'max'
  if (elapsedMs >= RECORDING_WARNING_SEC * 1000) return 'warning'
  return 'ok'
}

/** Computes active recording duration in ms, excluding paused intervals. */
export function computeRecordingElapsedMs(input: {
  startedAt: number
  now: number
  pausedAt: number | null
  totalPausedMs: number
}): number {
  const effectiveNow = input.pausedAt ?? input.now
  return Math.max(0, effectiveNow - input.startedAt - input.totalPausedMs)
}

/** Resolves a Recording's target panel: focused panel, else last-focused, else first open panel, else null. */
export function resolveRecordingTargetPanel(
  focusedPanelId: string | null,
  lastFocusedPanelId: string | null,
  panelIds: readonly string[],
): string | null {
  if (focusedPanelId && panelIds.includes(focusedPanelId)) return focusedPanelId
  if (lastFocusedPanelId && panelIds.includes(lastFocusedPanelId)) return lastFocusedPanelId
  return panelIds[0] ?? null
}

/** Projects a ContextPack into the read-only chip popover preview (duration, first keyframes, transcript start). */
export function formatRecordingPreview(
  pack: ContextPack,
  options: { maxKeyframes?: number; maxTranscriptLines?: number } = {},
): {
  durationLabel: string
  keyframes: RecordingKeyframe[]
  transcriptLines: TranscriptSegment[]
} {
  const maxKeyframes = options.maxKeyframes ?? RECORDING_PREVIEW_MAX_KEYFRAMES
  const maxTranscriptLines = options.maxTranscriptLines ?? RECORDING_PREVIEW_MAX_TRANSCRIPT_LINES
  return {
    durationLabel: formatRecordingTimer(pack.durationSec * 1000),
    keyframes: pack.keyframes.slice(0, Math.max(0, maxKeyframes)),
    transcriptLines: pack.transcript.slice(0, Math.max(0, maxTranscriptLines)),
  }
}

/** Parses whisper.cpp JSON output (`-oj`) into sorted `TranscriptSegment` items. */
export function parseWhisperJson(raw: string): TranscriptSegment[] {
  const parsed = JSON.parse(raw) as {
    transcription?: { offsets?: { from?: number; to?: number }; text?: string }[]
  }
  const items = parsed.transcription ?? []
  const segments: TranscriptSegment[] = []
  for (const item of items) {
    const text = (item.text ?? '').trim()
    if (!text) continue
    const startSec = Math.max(0, (item.offsets?.from ?? 0) / 1000)
    const endSec = Math.max(startSec, (item.offsets?.to ?? item.offsets?.from ?? 0) / 1000)
    segments.push({ startSec, endSec, text })
  }
  return segments.sort((a, b) => a.startSec - b.startSec)
}

/** Encodes mono float32 PCM samples (`[-1, 1]`) as a 16-bit PCM WAV buffer. */
export function encodePcmWav(chunks: readonly Float32Array[], sampleRate: number): Uint8Array {
  let totalSamples = 0
  for (const chunk of chunks) totalSamples += chunk.length
  const dataSize = totalSamples * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataSize, true)
  let offset = 44
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const clamped = Math.max(-1, Math.min(1, chunk[i] ?? 0))
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
      offset += 2
    }
  }
  return new Uint8Array(buffer)
}

/** Strips transient renderer-only `status` before logging or sending a Context Pack. */
export function toLoggedRecording(pack: ContextPack): Omit<ContextPack, 'status'> {
  const { status: _status, ...rest } = pack
  return rest
}

/** Formats a byte count into a short human-readable string (e.g. `1.5 MB`). */
export function formatBytes(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
  if (safe < 1024) return `${Math.round(safe)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = safe / 1024
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx++
  }
  return `${value.toFixed(1)} ${units[idx]}`
}

/** Formats a duration in seconds as `M:SS.s` (for context.md timelines). */
export function formatTimelineClock(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
  const mins = Math.floor(safe / 60)
  const secs = safe - mins * 60
  return `${mins}:${secs.toFixed(1).padStart(4, '0')}`
}

/** Formats elapsed recording milliseconds as `M:SS` (for the Record/Stop toolbar pill). */
export function formatRecordingTimer(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

/** Normalized L1 distance in [0, 1] between two equal-length byte signatures (or 1 if lengths differ). */
export function signatureDistance(a: Uint8Array, b: Uint8Array): number {
  if (a.length === 0 && b.length === 0) return 0
  if (a.length !== b.length) return 1
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
  return sum / (a.length * 255)
}

/**
 * Deterministic keyframe selection:
 * 1. Sort by timestamp.
 * 2. Always keep first and last frames.
 * 3. Drop consecutive near-duplicates (preserving `first` and `last`).
 * 4. Cap at `maxCount` (default 20), evenly sampling interior frames when over the cap.
 */
export function selectKeyframes<T extends KeyframeCandidate>(
  candidates: readonly T[],
  options: { maxCount?: number; dedupeThreshold?: number } = {},
): T[] {
  const maxCount = Math.max(1, options.maxCount ?? MAX_CONTEXT_PACK_KEYFRAMES)
  const dedupeThreshold = options.dedupeThreshold ?? DEDUPE_DISTANCE_THRESHOLD
  if (candidates.length === 0) return []

  const sorted = [...candidates].sort((a, b) => a.timeSec - b.timeSec)
  if (sorted.length === 1) return [{ ...sorted[0]!, reason: 'first' }]

  const first = { ...sorted[0]!, reason: 'first' as const }
  const last = { ...sorted.at(-1)!, reason: 'last' as const }

  // Dedupe interior frames against the previously kept frame (and keep `last` unconditionally).
  // Preserve frames carrying a distinct clickRing even when the underlying pixels are unchanged.
  const sameClickRing = (a?: ClickRing, b?: ClickRing) =>
    a?.x === b?.x && a?.y === b?.y && Boolean(a) === Boolean(b)
  const deduped: T[] = [first]
  for (let i = 1; i < sorted.length - 1; i++) {
    const candidate = sorted[i]!
    const prev = deduped.at(-1)!
    const hasNewRing = Boolean(candidate.clickRing) && !sameClickRing(prev.clickRing, candidate.clickRing)
    if (hasNewRing || signatureDistance(prev.signature, candidate.signature) >= dedupeThreshold) {
      deduped.push(candidate)
    }
  }
  const hasLastRing = Boolean(last.clickRing) && !sameClickRing(deduped.at(-1)!.clickRing, last.clickRing)
  if (hasLastRing || signatureDistance(deduped.at(-1)!.signature, last.signature) >= dedupeThreshold) {
    deduped.push(last)
  }

  if (deduped.length <= maxCount) return deduped
  if (maxCount === 1) return [deduped[0]!]
  if (maxCount === 2) return [deduped[0]!, deduped.at(-1)!]

  // Evenly sample interior frames to stay deterministically within maxCount.
  const interior = deduped.slice(1, -1)
  const keepInterior = maxCount - 2
  const sampled: T[] = [deduped[0]!]
  for (let i = 0; i < keepInterior; i++) {
    const idx = Math.round((i * (interior.length - 1)) / Math.max(1, keepInterior - 1))
    sampled.push(interior[idx]!)
  }
  sampled.push(deduped.at(-1)!)
  return sampled
}

/** Computes clamped before/after keyframe timestamps for click and key input events. */
export function computeEventKeyframeTimes(
  events: readonly RecordingEvent[],
  durationSec: number,
  offsetSec = EVENT_KEYFRAME_OFFSET_SEC,
): EventKeyframeSlot[] {
  const safeDuration = Math.max(0, Number.isFinite(durationSec) ? durationSec : 0)
  const safeOffset = Math.max(0, Number.isFinite(offsetSec) ? offsetSec : EVENT_KEYFRAME_OFFSET_SEC)
  const slots: EventKeyframeSlot[] = []
  for (const event of events) {
    if (event.kind !== 'click' && event.kind !== 'key') continue
    const t = Math.max(0, Math.min(safeDuration, Number.isFinite(event.timeSec) ? event.timeSec : 0))
    slots.push({ timeSec: Math.max(0, t - safeOffset), phase: 'before', event })
    slots.push({ timeSec: Math.min(safeDuration, t + safeOffset), phase: 'after', event })
  }
  return slots.sort((a, b) => a.timeSec - b.timeSec || (a.phase === 'before' ? -1 : 1))
}

/** Formats an input event's human-readable detail (element label/selector + optional UIA/Android path and coordinates). */
export function formatEventLabel(event: RecordingEvent): string {
  const parts: string[] = []
  const uiaSelector = event.element ? formatUiaSelector(event.element) : undefined
  const androidSelector = event.androidElement ? formatAndroidSelector(event.androidElement) : undefined
  const selector = event.selector ?? uiaSelector ?? androidSelector
  const androidLabel = event.androidElement
    ? event.androidElement.text.trim()
      ? `${event.androidElement.text.trim()} (${event.androidElement.className.split('.').pop() || 'View'})`
      : undefined
    : undefined
  const label = event.label ?? (event.element ? formatUiaElementLabel(event.element) : androidLabel)
  if (label) parts.push(label)
  if (selector && !label?.includes(selector)) parts.push(`\`${selector}\``)
  if (event.element && event.element.ancestorPath.length > 0) {
    parts.push(`[${formatUiaAncestorPath(event.element.ancestorPath, event.element)}]`)
  } else if (event.androidElement && event.androidElement.ancestorPath.length > 0) {
    const chain = [...event.androidElement.ancestorPath, event.androidElement]
      .map((node) => formatAndroidSelector(node))
      .join(' > ')
    parts.push(`[${chain}]`)
  }
  if (event.kind === 'click' && typeof event.x === 'number' && typeof event.y === 'number') {
    parts.push(`at (${Math.round(event.x)}, ${Math.round(event.y)})`)
  }
  return parts.join(' ')
}

/** Renders a deterministic `context.md` aligning keyframes, transcript, and input events on one clock. */
export function buildContextMarkdown(input: {
  id: string
  durationSec: number
  url?: string
  keyframes: readonly RecordingKeyframe[]
  transcript: readonly TranscriptSegment[]
  events: readonly RecordingEvent[]
  hooksFailed?: boolean
  physicalTouchesNotCaptured?: boolean
  note?: string
}): string {
  const lines: string[] = [
    `# Recording Context Pack`,
    '',
    `- **ID:** \`${input.id}\``,
    `- **Duration:** ${input.durationSec.toFixed(1)}s`,
  ]
  if (input.url) lines.push(`- **URL:** ${input.url}`)
  lines.push(`- **Keyframes:** ${input.keyframes.length}`)
  const defaultNotes = [
    input.hooksFailed ? WINDOWS_HOOKS_FAILED_NOTE : undefined,
    input.physicalTouchesNotCaptured ? ANDROID_PHYSICAL_TOUCH_NOTE : undefined,
  ].filter((n): n is string => Boolean(n))
  const effectiveNote = input.note ?? (defaultNotes.length > 0 ? defaultNotes.join('; ') : undefined)
  if (effectiveNote) lines.push(`- **Note:** ${effectiveNote}`)

  type TimelineItem = { timeSec: number; order: number; text: string }
  const timeline: TimelineItem[] = []
  for (const kf of input.keyframes) {
    timeline.push({
      timeSec: kf.timeSec,
      order: 0,
      text: `**Keyframe** (${kf.reason}): \`${kf.filename}\``,
    })
  }
  for (const ev of input.events) {
    const formatted = formatEventLabel(ev)
    const detail = formatted ? ` — ${formatted}` : ''
    timeline.push({
      timeSec: ev.timeSec,
      order: 1,
      text: `**Event** (${ev.kind})${detail}`,
    })
  }
  for (const noteText of defaultNotes) {
    if (!input.events.some((ev) => ev.kind === 'note' && ev.label?.includes(noteText))) {
      timeline.push({
        timeSec: 0,
        order: 1,
        text: `**Event** (note) — ${noteText}`,
      })
    }
  }
  for (const seg of input.transcript) {
    timeline.push({
      timeSec: seg.startSec,
      order: 2,
      text: `**Transcript:** "${seg.text.trim()}"`,
    })
  }
  timeline.sort((a, b) => a.timeSec - b.timeSec || a.order - b.order)

  lines.push('', '## Timeline', '')
  if (timeline.length === 0) {
    lines.push('_No keyframes, events, or transcript captured._')
  } else {
    for (const item of timeline) {
      lines.push(`- \`${formatTimelineClock(item.timeSec)}\` ${item.text}`)
    }
  }

  return `${lines.join('\n')}\n`
}

/** Appends a `## Recordings (n)` block to a user prompt for attached Context Packs. */
export function formatPromptWithRecordings(
  prompt: string,
  packs: readonly ContextPack[],
  options: { mentionPaths?: Record<string, string>; includePaths?: boolean } = {},
): string {
  if (packs.length === 0) return prompt
  const includePaths = options.includePaths ?? true
  const lines = [`## Recordings (${packs.length})`, '']
  for (const pack of packs) {
    const refPath = options.mentionPaths?.[pack.id] ?? pack.contextMdPath
    const kfList = pack.keyframes.map((k) => k.filename).join(', ')
    const tail = kfList ? ` — keyframes: ${kfList}` : ''
    const pathPart = includePaths ? ` @${refPath}` : ''
    lines.push(`- \`${pack.id}\` (${pack.durationSec.toFixed(1)}s)${pathPart}${tail}`)
    if (pack.note) lines.push(`  - Note: ${pack.note}`)
  }
  const block = lines.join('\n')
  return prompt.trim() ? `${prompt}\n\n${block}` : block
}

/** Messages between main and the Capture host utilityProcess. */
export type MainToCaptureHost = {
  type: 'build-pack'
  requestId: string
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
  hooksFailed?: boolean
  physicalTouchesNotCaptured?: boolean
}

export type CaptureHostToMain =
  | { type: 'pack-ready'; requestId: string; pack: ContextPack }
  | { type: 'pack-error'; requestId: string; error: string }
