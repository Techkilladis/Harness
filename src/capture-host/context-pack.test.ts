import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildContextPack, parseShowinfoTimestamps, type FfmpegRunner } from './context-pack'
import { ANDROID_PHYSICAL_TOUCH_NOTE, WINDOWS_HOOKS_FAILED_NOTE, type RecordingEvent } from '../shared/recording'

const tempDirs: string[] = []
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-pack-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('buildContextPack', () => {
  it('parses pts_time timestamps from ffmpeg showinfo stderr', () => {
    const stderr = [
      '[Parsed_showinfo_2 @ 0x1] n:   0 pts:      0 pts_time:0       pos:0',
      '[Parsed_showinfo_2 @ 0x1] n:   1 pts:  15000 pts_time:1.5     pos:42',
      '[Parsed_showinfo_2 @ 0x1] n:   2 pts:  32500 pts_time:3.25    pos:99',
    ].join('\n')
    expect(parseShowinfoTimestamps(stderr)).toEqual([0, 1.5, 3.25])
  })

  it('writes keyframes, raw media, pack.json, and deterministic context.md from a clip + WAV + events', async () => {
    const capturesDir = makeTemp()
    const fixtureDir = makeTemp()
    const pngA = readFileSync('test/fixtures/images/red-square.png')
    const pngB = Buffer.concat([pngA, Buffer.alloc(128, 200)])
    const pngC = Buffer.alloc(pngA.length, 42)
    const frameA = join(fixtureDir, 'a.png')
    const frameB = join(fixtureDir, 'b.png')
    const frameC = join(fixtureDir, 'c.png')
    writeFileSync(frameA, pngA)
    writeFileSync(frameB, pngB)
    writeFileSync(frameC, pngC)

    const runner: FfmpegRunner = {
      async extract() {
        return [
          { timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameA },
          { timeSec: 0.2, reason: 'scene', signature: new Uint8Array(16).fill(11), sourcePath: frameA }, // near-dup dropped
          { timeSec: 2.1, reason: 'scene', signature: new Uint8Array(16).fill(130), sourcePath: frameB },
          { timeSec: 5.0, reason: 'last', signature: new Uint8Array(16).fill(240), sourcePath: frameC },
        ]
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-fixture',
      capturesDir,
      durationSec: 5.0,
      url: 'http://127.0.0.1:5173/',
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      wavBytes: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
      events: [{ timeSec: 1.8, kind: 'click', label: '#save' }],
      transcript: [{ startSec: 2.0, endSec: 3.5, text: 'Saving breaks the layout' }],
      ffmpegRunner: runner,
      createdAt: 1700000000000,
    })

    expect(pack.keyframes).toHaveLength(3)
    expect(pack.keyframes.map((k) => k.filename)).toEqual(['keyframe-01.png', 'keyframe-02.png', 'keyframe-03.png'])
    expect(existsSync(join(pack.dir, 'raw.webm'))).toBe(true)
    expect(existsSync(join(pack.dir, 'audio.wav'))).toBe(true)
    expect(existsSync(pack.contextMdPath)).toBe(true)
    expect(existsSync(join(pack.dir, 'pack.json'))).toBe(true)

    const md = readFileSync(pack.contextMdPath, 'utf8')
    expect(md).toContain('# Recording Context Pack')
    expect(md).toContain('keyframe-01.png')
    expect(md).toContain('keyframe-02.png')
    expect(md).toContain('keyframe-03.png')
    expect(md).toContain('#save')
    expect(md).toContain('Saving breaks the layout')
  })

  it('falls back to Stage still keyframes when ffmpeg is unavailable', async () => {
    const capturesDir = makeTemp()
    const pngBase64 = readFileSync('test/fixtures/images/red-square.png').toString('base64')
    const dataUrl = `data:image/png;base64,${pngBase64}`
    const failingRunner: FfmpegRunner = {
      async extract() {
        throw new Error('ENOENT: ffmpeg not found')
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-fallback',
      capturesDir,
      durationSec: 2.0,
      videoBytes: new Uint8Array([1, 2, 3, 4]),
      stillFrames: [
        { timeSec: 0, dataUrl },
        { timeSec: 2.0, dataUrl },
      ],
      ffmpegRunner: failingRunner,
    })

    expect(pack.keyframes).toHaveLength(1)
    expect(pack.note).toContain('ffmpeg unavailable')
    expect(existsSync(pack.contextMdPath)).toBe(true)
    expect(existsSync(join(pack.dir, '.frames-tmp'))).toBe(false)
  })

  it('cleans up .frames-tmp even when extraction fails', async () => {
    const capturesDir = makeTemp()
    const failingRunner: FfmpegRunner = {
      async extract({ outDir }) {
        const tmp = join(outDir, '.frames-tmp')
        const { mkdirSync } = await import('node:fs')
        mkdirSync(tmp, { recursive: true })
        throw new Error('boom')
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-cleanup',
      capturesDir,
      durationSec: 1.0,
      videoBytes: new Uint8Array([1, 2, 3]),
      ffmpegRunner: failingRunner,
    })

    expect(existsSync(join(pack.dir, '.frames-tmp'))).toBe(false)
  })

  it('transcribes fixture WAV alongside a clip and events into the context.md timeline', async () => {
    const capturesDir = makeTemp()
    const fixtureDir = makeTemp()
    const pngA = readFileSync('test/fixtures/images/red-square.png')
    const frameA = join(fixtureDir, 'a.png')
    writeFileSync(frameA, pngA)
    const wavBytes = new Uint8Array(readFileSync('test/fixtures/recording/narration.wav'))
    const runner: FfmpegRunner = {
      async extract() {
        return [{ timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameA }]
      },
    }
    const pack = await buildContextPack({
      captureId: 'cap-voice',
      capturesDir,
      durationSec: 3.0,
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      wavBytes,
      events: [{ timeSec: 1.0, kind: 'click', label: '#save' }],
      ffmpegRunner: runner,
      whisperTranscriber: {
        async transcribe() {
          return [{ startSec: 1.5, endSec: 2.5, text: 'The save button fails here' }]
        },
      },
    })

    expect(pack.keyframes).toHaveLength(1)
    expect(pack.transcript).toEqual([{ startSec: 1.5, endSec: 2.5, text: 'The save button fails here' }])
    expect(pack.contextMd).toContain('keyframe-01.png')
    expect(pack.contextMd).toContain('The save button fails here')
    expect(pack.contextMd.indexOf('keyframe-01.png')).toBeLessThan(pack.contextMd.indexOf('#save'))
    expect(pack.contextMd.indexOf('#save')).toBeLessThan(pack.contextMd.indexOf('The save button fails here'))
  })

  it('records a note and keeps audio.wav when whisper.cpp is unavailable', async () => {
    const capturesDir = makeTemp()
    const wavBytes = new Uint8Array(readFileSync('test/fixtures/recording/narration.wav'))
    const pack = await buildContextPack({
      captureId: 'cap-no-whisper',
      capturesDir,
      durationSec: 1.0,
      wavBytes,
      whisperTranscriber: {
        async transcribe() {
          throw new Error('ENOENT: whisper-cli not found')
        },
      },
    })

    expect(existsSync(join(pack.dir, 'audio.wav'))).toBe(true)
    expect(pack.note).toContain('whisper.cpp unavailable')
    expect(pack.contextMd).toContain('- **Note:** whisper.cpp unavailable')
    const timeline = pack.contextMd.slice(pack.contextMd.indexOf('## Timeline'))
    expect(timeline).not.toContain('whisper.cpp unavailable')
    expect(timeline).not.toContain('**Event** (note)')
  })

  it('builds deterministic event keyframes with click rings from fixture WAV and event log', async () => {
    const capturesDirA = makeTemp()
    const capturesDirB = makeTemp()
    const fixtureDir = makeTemp()
    const pngBase = readFileSync('test/fixtures/images/red-square.png')
    const frameBase = join(fixtureDir, 'base.png')
    writeFileSync(frameBase, pngBase)
    const wavBytes = new Uint8Array(readFileSync('test/fixtures/recording/narration.wav'))
    const events = JSON.parse(readFileSync('test/fixtures/recording/events.json', 'utf8')) as RecordingEvent[]

    const runner: FfmpegRunner = {
      async extract() {
        return [{ timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameBase }]
      },
      async extractEventFrames({ slots }) {
        return slots.map((slot, idx) => ({
          timeSec: slot.timeSec,
          reason: 'event' as const,
          // Distinct signatures so each before/after slot survives dedupe.
          signature: new Uint8Array(16).fill((idx + 1) * 35),
          sourcePath: frameBase,
          ...(slot.event.kind === 'click' && typeof slot.event.x === 'number' && typeof slot.event.y === 'number'
            ? {
                clickRing: {
                  x: slot.event.x,
                  y: slot.event.y,
                  viewportWidth: slot.event.viewportWidth,
                  viewportHeight: slot.event.viewportHeight,
                },
              }
            : {}),
        }))
      },
    }

    const common = {
      captureId: 'cap-events',
      durationSec: 3.2,
      url: 'http://127.0.0.1:5173/',
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      wavBytes,
      events,
      transcript: [{ startSec: 1.0, endSec: 2.0, text: 'Clicking save and pressing enter' }],
      ffmpegRunner: runner,
      createdAt: 1700000000000,
    }
    const packA = await buildContextPack({ ...common, capturesDir: capturesDirA })
    const packB = await buildContextPack({ ...common, capturesDir: capturesDirB })

    // 1 first + 5 interior event + 1 last (relabeled from the final event slot) = 7 keyframes, deterministic across runs.
    expect(packA.keyframes).toHaveLength(7)
    expect(packA.contextMd).toBe(packB.contextMd)
    expect(packA.keyframes[0]!.reason).toBe('first')
    expect(packA.keyframes.at(-1)!.reason).toBe('last')
    expect(packA.keyframes.filter((k) => k.reason === 'event')).toHaveLength(5)

    // Verify a click-ring keyframe was actually annotated (bytes differ from clean source PNG).
    const clickKf = packA.keyframes[1]!
    const clickKfBytes = readFileSync(clickKf.path)
    expect(Buffer.compare(clickKfBytes, pngBase)).not.toBe(0)

    // Verify timeline ordering on one clock.
    const idxClick = packA.contextMd.indexOf('Save changes (#save-btn)')
    const idxTranscript = packA.contextMd.indexOf('Clicking save and pressing enter')
    const idxKey = packA.contextMd.indexOf('Enter on #save-btn')
    const idxCancel = packA.contextMd.indexOf('Cancel (#cancel-btn)')
    expect(idxClick).toBeGreaterThan(-1)
    expect(idxClick).toBeLessThan(idxTranscript)
    expect(idxTranscript).toBeLessThan(idxKey)
    expect(idxKey).toBeLessThan(idxCancel)
  })

  it('builds Windows Context Pack with UIA-enriched clicks from fixture clip + WAV + events', async () => {
    const capturesDir = makeTemp()
    const fixtureDir = makeTemp()
    const pngBase = readFileSync('test/fixtures/images/red-square.png')
    const frameBase = join(fixtureDir, 'win.png')
    writeFileSync(frameBase, pngBase)
    const wavBytes = new Uint8Array(readFileSync('test/fixtures/recording/narration.wav'))

    const runner: FfmpegRunner = {
      async extract() {
        return [{ timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameBase }]
      },
      async extractEventFrames({ slots }) {
        return slots.map((slot, idx) => ({
          timeSec: slot.timeSec,
          reason: 'event' as const,
          signature: new Uint8Array(16).fill((idx + 1) * 50),
          sourcePath: frameBase,
          ...(slot.event.kind === 'click' && typeof slot.event.x === 'number' && typeof slot.event.y === 'number'
            ? { clickRing: { x: slot.event.x, y: slot.event.y, viewportWidth: 480, viewportHeight: 360 } }
            : {}),
        }))
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-win-uia',
      capturesDir,
      durationSec: 2.5,
      url: 'windows://HarnessFixture/Harness%20WPF%20Fixture',
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      wavBytes,
      events: [
        {
          timeSec: 1.1,
          kind: 'click',
          x: 120,
          y: 140,
          viewportWidth: 480,
          viewportHeight: 360,
          element: {
            automationId: 'IncrementBtn',
            controlType: 'Button',
            name: 'Increment',
            rect: { x: 100, y: 120, width: 80, height: 32 },
            ancestorPath: [{ automationId: 'MainWindow', controlType: 'Window', name: 'Harness WPF Fixture' }],
          },
        },
      ],
      transcript: [{ startSec: 0.4, endSec: 1.8, text: 'Clicking Increment in the WPF window' }],
      ffmpegRunner: runner,
    })

    expect(pack.keyframes.some((k) => k.reason === 'event')).toBe(true)
    expect(pack.contextMd).toContain('#IncrementBtn')
    expect(pack.contextMd).toContain('Increment (Button)')
    expect(pack.contextMd).toContain('Window#MainWindow > Button#IncrementBtn')
  })

  it('falls back to scene-only keyframes and notes hook failure in metadata and timeline', async () => {
    const capturesDir = makeTemp()
    const fixtureDir = makeTemp()
    const pngA = readFileSync('test/fixtures/images/red-square.png')
    const pngB = Buffer.concat([pngA, Buffer.alloc(128, 220)])
    const pngC = Buffer.alloc(pngA.length, 42)
    const frameA = join(fixtureDir, 'a.png')
    const frameB = join(fixtureDir, 'b.png')
    const frameC = join(fixtureDir, 'c.png')
    writeFileSync(frameA, pngA)
    writeFileSync(frameB, pngB)
    writeFileSync(frameC, pngC)

    let eventFramesCalled = false
    const runner: FfmpegRunner = {
      async extract() {
        return [
          { timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameA },
          { timeSec: 1.4, reason: 'scene', signature: new Uint8Array(16).fill(130), sourcePath: frameB },
          { timeSec: 2.0, reason: 'last', signature: new Uint8Array(16).fill(240), sourcePath: frameC },
        ]
      },
      async extractEventFrames() {
        eventFramesCalled = true
        return []
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-hooks-fallback',
      capturesDir,
      durationSec: 2.0,
      url: 'windows://HarnessFixture/Harness%20WPF%20Fixture',
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      hooksFailed: true,
      ffmpegRunner: runner,
    })

    expect(eventFramesCalled).toBe(false)
    expect(pack.keyframes.map((k) => k.reason)).toEqual(['first', 'scene', 'last'])
    expect(pack.note).toContain(WINDOWS_HOOKS_FAILED_NOTE)
    expect(pack.contextMd).toContain(`- **Note:** ${WINDOWS_HOOKS_FAILED_NOTE}`)
    const timelineSection = pack.contextMd.slice(pack.contextMd.indexOf('## Timeline'))
    expect(timelineSection).toContain(WINDOWS_HOOKS_FAILED_NOTE)
  })

  it('builds Android Context Pack from fixture clip + WAV + events and notes physical-device touches', async () => {
    const capturesDir = makeTemp()
    const fixtureDir = makeTemp()
    const pngBase = readFileSync('test/fixtures/images/red-square.png')
    const frameBase = join(fixtureDir, 'android.png')
    writeFileSync(frameBase, pngBase)
    const wavBytes = new Uint8Array(readFileSync('test/fixtures/recording/narration.wav'))

    const runner: FfmpegRunner = {
      async extract() {
        return [{ timeSec: 0, reason: 'first', signature: new Uint8Array(16).fill(10), sourcePath: frameBase }]
      },
      async extractEventFrames({ slots }) {
        return slots.map((slot, idx) => ({
          timeSec: slot.timeSec,
          reason: 'event' as const,
          signature: new Uint8Array(16).fill((idx + 1) * 50),
          sourcePath: frameBase,
          ...(slot.event.kind === 'click' && typeof slot.event.x === 'number' && typeof slot.event.y === 'number'
            ? { clickRing: { x: slot.event.x, y: slot.event.y, viewportWidth: 1080, viewportHeight: 2400 } }
            : {}),
        }))
      },
    }

    const pack = await buildContextPack({
      captureId: 'cap-android-fixture',
      capturesDir,
      durationSec: 2.2,
      url: 'android://emulator-5554',
      videoBytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      wavBytes,
      physicalTouchesNotCaptured: true,
      events: [
        {
          timeSec: 1.0,
          kind: 'click',
          x: 540,
          y: 600,
          viewportWidth: 1080,
          viewportHeight: 2400,
          selector: '#increment-button',
          androidElement: {
            resourceId: 'com.harness.fixture:id/increment-button',
            className: 'android.widget.Button',
            text: 'Increment',
            rect: { x: 96, y: 540, width: 888, height: 140 },
            ancestorPath: [],
          },
        },
      ],
      transcript: [{ startSec: 0.3, endSec: 1.6, text: 'Tapping increment on Android' }],
      ffmpegRunner: runner,
    })

    expect(pack.keyframes.some((k) => k.reason === 'event')).toBe(true)
    expect(pack.note).toContain(ANDROID_PHYSICAL_TOUCH_NOTE)
    expect(pack.contextMd).toContain(`- **Note:** ${ANDROID_PHYSICAL_TOUCH_NOTE}`)
    expect(pack.contextMd).toContain('#increment-button')
    expect(pack.contextMd).toContain('Increment (Button)')
    const timelineSection = pack.contextMd.slice(pack.contextMd.indexOf('## Timeline'))
    expect(timelineSection).toContain(ANDROID_PHYSICAL_TOUCH_NOTE)
  })
})
