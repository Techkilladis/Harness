import { describe, expect, it } from 'vitest'
import {
  ANDROID_PHYSICAL_TOUCH_NOTE,
  buildContextMarkdown,
  computeEventKeyframeTimes,
  computeRecordingElapsedMs,
  encodePcmWav,
  formatEventLabel,
  formatPromptWithRecordings,
  formatRecordingPreview,
  formatRecordingTimer,
  getRecordingLimitState,
  parseWhisperJson,
  RECORDING_MAX_SEC,
  RECORDING_WARNING_SEC,
  resolveRecordingTargetPanel,
  selectKeyframes,
  WINDOWS_HOOKS_FAILED_NOTE,
  type ContextPack,
  type KeyframeCandidate,
} from './recording'

function makeSig(value: number, len = 16): Uint8Array {
  return new Uint8Array(len).fill(value)
}

describe('recording helpers', () => {
  it('formats the Record/Stop pill timer as M:SS', () => {
    expect(formatRecordingTimer(0)).toBe('0:00')
    expect(formatRecordingTimer(4200)).toBe('0:04')
    expect(formatRecordingTimer(65_900)).toBe('1:05')
  })

  it('keeps first, last, and distinct scene-change keyframes while dropping near-duplicates including duplicate last', () => {
    const candidates: KeyframeCandidate[] = [
      { timeSec: 0, reason: 'scene', signature: makeSig(10) },
      { timeSec: 0.5, reason: 'scene', signature: makeSig(12) }, // near-dup of first (<0.02)
      { timeSec: 1.5, reason: 'scene', signature: makeSig(120) },
      { timeSec: 2.0, reason: 'scene', signature: makeSig(121) }, // near-dup of 1.5
      { timeSec: 3.0, reason: 'scene', signature: makeSig(240) },
      { timeSec: 4.0, reason: 'scene', signature: makeSig(240) }, // near-dup of 3.0 -> dropped
    ]

    const picked = selectKeyframes(candidates)
    expect(picked.map((k) => [k.timeSec, k.reason])).toEqual([
      [0, 'first'],
      [1.5, 'scene'],
      [3.0, 'scene'],
    ])
  })

  it('caps keyframes deterministically at 20 while preserving first and last', () => {
    const candidates: KeyframeCandidate[] = Array.from({ length: 35 }, (_, i) => ({
      timeSec: i * 0.5,
      reason: 'scene' as const,
      signature: makeSig((i * 40) % 255),
    }))

    const firstRun = selectKeyframes(candidates)
    const secondRun = selectKeyframes(candidates)
    expect(firstRun).toHaveLength(20)
    expect(firstRun).toEqual(secondRun)
    expect(firstRun[0]!.reason).toBe('first')
    expect(firstRun[0]!.timeSec).toBe(0)
    expect(firstRun.at(-1)!.reason).toBe('last')
    expect(firstRun.at(-1)!.timeSec).toBe(17)
  })

  it('builds a stable context.md aligning keyframes, events, and transcript on one clock', () => {
    const md = buildContextMarkdown({
      id: 'cap-test',
      durationSec: 6.2,
      url: 'http://127.0.0.1:5173/',
      keyframes: [
        { filename: 'keyframe-01.png', path: '/tmp/keyframe-01.png', timeSec: 0, reason: 'first' },
        { filename: 'keyframe-02.png', path: '/tmp/keyframe-02.png', timeSec: 3.1, reason: 'scene' },
        { filename: 'keyframe-03.png', path: '/tmp/keyframe-03.png', timeSec: 6.2, reason: 'last' },
      ],
      events: [{ timeSec: 1.5, kind: 'click', label: '#submit' }],
      transcript: [{ startSec: 2.0, endSec: 4.0, text: 'Click submit to test the bug.' }],
    })

    expect(md).toContain('# Recording Context Pack')
    expect(md).toContain('`cap-test`')
    expect(md).toContain('http://127.0.0.1:5173/')
    const idxFirst = md.indexOf('`0:00.0` **Keyframe** (first): `keyframe-01.png`')
    const idxEvent = md.indexOf('`0:01.5` **Event** (click) — #submit')
    const idxTranscript = md.indexOf('`0:02.0` **Transcript:** "Click submit to test the bug."')
    const idxScene = md.indexOf('`0:03.1` **Keyframe** (scene): `keyframe-02.png`')
    const idxLast = md.indexOf('`0:06.2` **Keyframe** (last): `keyframe-03.png`')
    expect(idxFirst).toBeGreaterThan(-1)
    expect(idxFirst).toBeLessThan(idxEvent)
    expect(idxEvent).toBeLessThan(idxTranscript)
    expect(idxTranscript).toBeLessThan(idxScene)
    expect(idxScene).toBeLessThan(idxLast)
  })

  it('formats prompt with Recording @mentions for Antigravity and omits @paths when includePaths is false', () => {
    const pack: ContextPack = {
      id: 'cap-1',
      dir: 'C:/AppData/captures/cap-1',
      durationSec: 4.0,
      keyframes: [{ filename: 'keyframe-01.png', path: 'C:/AppData/captures/cap-1/keyframe-01.png', timeSec: 0, reason: 'first' }],
      transcript: [],
      events: [],
      contextMd: '# Recording Context Pack\n',
      contextMdPath: 'C:/AppData/captures/cap-1/context.md',
      createdAt: 1,
    }
    const agy = formatPromptWithRecordings('Fix this flow', [pack], {
      mentionPaths: { 'cap-1': '.harness/tmp/cap-1/context.md' },
      includePaths: true,
    })
    expect(agy).toContain('Fix this flow')
    expect(agy).toContain('## Recordings (1)')
    expect(agy).toContain('@.harness/tmp/cap-1/context.md')
    expect(agy).toContain('keyframe-01.png')

    const claudeOrCodex = formatPromptWithRecordings('Fix this flow', [pack], { includePaths: false })
    expect(claudeOrCodex).toContain('## Recordings (1)')
    expect(claudeOrCodex).not.toContain('@')
    expect(claudeOrCodex).toContain('keyframe-01.png')
  })

  it('parses whisper.cpp JSON output into sorted transcript segments', () => {
    const raw = JSON.stringify({
      transcription: [
        { offsets: { from: 2500, to: 4100 }, text: ' Second line ' },
        { offsets: { from: 0, to: 1200 }, text: '   ' },
        { offsets: { from: 500, to: 1800 }, text: 'First line' },
      ],
    })
    expect(parseWhisperJson(raw)).toEqual([
      { startSec: 0.5, endSec: 1.8, text: 'First line' },
      { startSec: 2.5, endSec: 4.1, text: 'Second line' },
    ])
  })

  it('encodes float32 PCM chunks into a valid 16-bit mono WAV buffer', () => {
    const wav = encodePcmWav([new Float32Array([0, 0.5, -0.5, 1])], 16000)
    expect(wav.byteLength).toBe(44 + 4 * 2)
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(wav.slice(8, 12))).toBe('WAVE')
    expect(new TextDecoder().decode(wav.slice(36, 40))).toBe('data')
  })

  it('computes clamped before/after keyframe slots for click and key events (ignoring notes)', () => {
    const slots = computeEventKeyframeTimes(
      [
        { timeSec: 0.05, kind: 'click', label: '#early', x: 10, y: 20 },
        { timeSec: 1.0, kind: 'note', label: 'ignored' },
        { timeSec: 2.95, kind: 'key', label: 'Enter on #save' },
      ],
      3.0,
      0.15,
    )
    expect(slots.map((s) => [Number(s.timeSec.toFixed(2)), s.phase, s.event.kind])).toEqual([
      [0, 'before', 'click'],
      [0.2, 'after', 'click'],
      [2.8, 'before', 'key'],
      [3, 'after', 'key'],
    ])
  })

  it('formats enriched click and key event labels without duplicating selectors', () => {
    expect(
      formatEventLabel({
        timeSec: 1.0,
        kind: 'click',
        label: 'Save changes',
        selector: 'button#save-btn',
        x: 120.4,
        y: 80.7,
      }),
    ).toBe('Save changes `button#save-btn` at (120, 81)')

    expect(
      formatEventLabel({
        timeSec: 1.2,
        kind: 'key',
        label: 'Enter on button#save-btn',
        selector: 'button#save-btn',
      }),
    ).toBe('Enter on button#save-btn')
  })

  it('preserves a click-ring event keyframe even when its pixels match the preceding frame', () => {
    const candidates: KeyframeCandidate[] = [
      { timeSec: 0, reason: 'first', signature: makeSig(10) },
      { timeSec: 0.8, reason: 'event', signature: makeSig(10), clickRing: { x: 50, y: 60 } },
      { timeSec: 0.95, reason: 'event', signature: makeSig(10), clickRing: { x: 50, y: 60 } },
      { timeSec: 2.0, reason: 'last', signature: makeSig(10) },
    ]
    const picked = selectKeyframes(candidates)
    expect(picked.map((k) => [k.timeSec, k.reason, Boolean(k.clickRing)])).toEqual([
      [0, 'first', false],
      [0.8, 'event', true],
    ])
  })

  it('tracks recording limit states: ok, warning at 4:30, and max at 5:00', () => {
    expect(RECORDING_WARNING_SEC).toBe(270)
    expect(RECORDING_MAX_SEC).toBe(300)
    expect(getRecordingLimitState(0)).toBe('ok')
    expect(getRecordingLimitState(269_999)).toBe('ok')
    expect(getRecordingLimitState(270_000)).toBe('warning')
    expect(getRecordingLimitState(299_999)).toBe('warning')
    expect(getRecordingLimitState(300_000)).toBe('max')
    expect(getRecordingLimitState(350_000)).toBe('max')
  })

  it('computes recording elapsed time excluding paused intervals', () => {
    expect(
      computeRecordingElapsedMs({ startedAt: 1000, now: 5000, pausedAt: null, totalPausedMs: 0 }),
    ).toBe(4000)
    expect(
      computeRecordingElapsedMs({ startedAt: 1000, now: 9000, pausedAt: 5000, totalPausedMs: 0 }),
    ).toBe(4000)
    expect(
      computeRecordingElapsedMs({ startedAt: 1000, now: 12_000, pausedAt: null, totalPausedMs: 4000 }),
    ).toBe(7000)
    expect(
      computeRecordingElapsedMs({ startedAt: 5000, now: 4000, pausedAt: null, totalPausedMs: 0 }),
    ).toBe(0)
  })

  it('resolves Recording target to focused panel, else last-focused, else first, else null', () => {
    expect(resolveRecordingTargetPanel('p2', 'p1', ['p1', 'p2', 'p3'])).toBe('p2')
    expect(resolveRecordingTargetPanel(null, 'p2', ['p1', 'p2', 'p3'])).toBe('p2')
    expect(resolveRecordingTargetPanel('closed', 'p2', ['p1', 'p2'])).toBe('p2')
    expect(resolveRecordingTargetPanel(null, 'closed', ['p1', 'p2'])).toBe('p1')
    expect(resolveRecordingTargetPanel(null, null, [])).toBeNull()
  })

  it('formats a read-only chip preview with duration, first keyframes, and transcript start', () => {
    const pack: ContextPack = {
      id: 'cap-preview',
      dir: '/tmp/cap-preview',
      durationSec: 12.4,
      keyframes: Array.from({ length: 6 }, (_, i) => ({
        filename: `keyframe-0${i + 1}.png`,
        path: `/tmp/cap-preview/keyframe-0${i + 1}.png`,
        timeSec: i * 2,
        reason: i === 0 ? 'first' : i === 5 ? 'last' : 'scene',
      })),
      transcript: [
        { startSec: 0.5, endSec: 2, text: 'First sentence' },
        { startSec: 2.5, endSec: 4, text: 'Second sentence' },
        { startSec: 4.5, endSec: 6, text: 'Third sentence' },
        { startSec: 6.5, endSec: 8, text: 'Fourth sentence' },
      ],
      events: [],
      contextMd: '# Recording Context Pack\n',
      contextMdPath: '/tmp/cap-preview/context.md',
      createdAt: 1,
      status: 'ready',
    }
    const preview = formatRecordingPreview(pack)
    expect(preview.durationLabel).toBe('0:12')
    expect(preview.keyframes.map((k) => k.filename)).toEqual([
      'keyframe-01.png',
      'keyframe-02.png',
      'keyframe-03.png',
      'keyframe-04.png',
    ])
    expect(preview.transcriptLines.map((t) => t.text)).toEqual([
      'First sentence',
      'Second sentence',
      'Third sentence',
    ])
  })

  it('formats UIA element metadata in event labels without duplicating selectors', () => {
    expect(
      formatEventLabel({
        timeSec: 1.5,
        kind: 'click',
        x: 64,
        y: 96,
        element: {
          automationId: 'IncrementBtn',
          controlType: 'Button',
          name: 'Increment',
          rect: { x: 40, y: 80, width: 80, height: 32 },
          ancestorPath: [
            { automationId: 'MainWindow', controlType: 'Window', name: 'Fixture App' },
            { automationId: 'Controls', controlType: 'Group', name: '' },
          ],
        },
      }),
    ).toBe(
      'Increment (Button) `#IncrementBtn` [Window#MainWindow > Group#Controls > Button#IncrementBtn] at (64, 96)',
    )
  })

  it('notes Windows hook failures in both metadata and timeline when hooksFailed is true, without emitting generic notes to timeline', () => {
    const md = buildContextMarkdown({
      id: 'cap-hooks-failed',
      durationSec: 3.0,
      url: 'windows://FixtureApp/Fixture%20App',
      keyframes: [
        { filename: 'keyframe-01.png', path: '/tmp/keyframe-01.png', timeSec: 0, reason: 'first' },
        { filename: 'keyframe-02.png', path: '/tmp/keyframe-02.png', timeSec: 1.5, reason: 'scene' },
        { filename: 'keyframe-03.png', path: '/tmp/keyframe-03.png', timeSec: 3.0, reason: 'last' },
      ],
      transcript: [],
      events: [],
      hooksFailed: true,
    })

    expect(md).toContain(`- **Note:** ${WINDOWS_HOOKS_FAILED_NOTE}`)
    expect(md).toContain('## Timeline')
    expect(md.slice(md.indexOf('## Timeline'))).toContain(`**Event** (note) — ${WINDOWS_HOOKS_FAILED_NOTE}`)

    const webMd = buildContextMarkdown({
      id: 'cap-web-note',
      durationSec: 2.0,
      url: 'http://127.0.0.1:5173/',
      keyframes: [{ filename: 'keyframe-01.png', path: '/tmp/keyframe-01.png', timeSec: 0, reason: 'first' }],
      transcript: [],
      events: [],
      note: 'whisper.cpp unavailable; audio saved without transcript',
    })
    expect(webMd).toContain('- **Note:** whisper.cpp unavailable; audio saved without transcript')
    expect(webMd.slice(webMd.indexOf('## Timeline'))).not.toContain('whisper.cpp unavailable')
    expect(webMd.slice(webMd.indexOf('## Timeline'))).not.toContain('**Event** (note)')
  })

  it('formats Android uiautomator element metadata and notes physical-device touches', () => {
    expect(
      formatEventLabel({
        timeSec: 0.8,
        kind: 'click',
        x: 540,
        y: 610,
        androidElement: {
          resourceId: 'com.harness.fixture:id/increment-button',
          className: 'android.widget.Button',
          text: 'Increment',
          rect: { x: 96, y: 540, width: 888, height: 140 },
          ancestorPath: [
            {
              resourceId: 'com.harness.fixture:id/root',
              className: 'android.widget.FrameLayout',
              text: '',
              rect: { x: 0, y: 0, width: 1080, height: 2400 },
            },
          ],
        },
      }),
    ).toBe('Increment (Button) `#increment-button` [#root > #increment-button] at (540, 610)')

    const md = buildContextMarkdown({
      id: 'cap-android',
      durationSec: 2.4,
      url: 'android://emulator-5554',
      keyframes: [{ filename: 'keyframe-01.png', path: '/tmp/keyframe-01.png', timeSec: 0, reason: 'first' }],
      transcript: [],
      events: [],
      physicalTouchesNotCaptured: true,
    })

    expect(md).toContain(`- **Note:** ${ANDROID_PHYSICAL_TOUCH_NOTE}`)
    expect(md.slice(md.indexOf('## Timeline'))).toContain(`**Event** (note) — ${ANDROID_PHYSICAL_TOUCH_NOTE}`)
  })
})
