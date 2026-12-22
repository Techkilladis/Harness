import { describe, expect, it } from 'vitest'
import {
  buildContextMarkdown,
  formatPromptWithRecordings,
  formatRecordingTimer,
  selectKeyframes,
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

  it('keeps first, last, and distinct scene-change keyframes while dropping near-duplicates', () => {
    const candidates: KeyframeCandidate[] = [
      { timeSec: 0, reason: 'scene', signature: makeSig(10) },
      { timeSec: 0.5, reason: 'scene', signature: makeSig(12) }, // near-dup of first (<0.02)
      { timeSec: 1.5, reason: 'scene', signature: makeSig(120) },
      { timeSec: 2.0, reason: 'scene', signature: makeSig(121) }, // near-dup of 1.5
      { timeSec: 3.0, reason: 'scene', signature: makeSig(240) },
      { timeSec: 4.0, reason: 'scene', signature: makeSig(240) }, // last is always kept
    ]

    const picked = selectKeyframes(candidates)
    expect(picked.map((k) => [k.timeSec, k.reason])).toEqual([
      [0, 'first'],
      [1.5, 'scene'],
      [3.0, 'scene'],
      [4.0, 'last'],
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

  it('formats prompt with Recording @mentions and supports overridden workspace paths for Antigravity', () => {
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
    const formatted = formatPromptWithRecordings('Fix this flow', [pack], {
      mentionPaths: { 'cap-1': '.harness/tmp/cap-1/context.md' },
    })
    expect(formatted).toContain('Fix this flow')
    expect(formatted).toContain('## Recordings (1)')
    expect(formatted).toContain('@.harness/tmp/cap-1/context.md')
    expect(formatted).toContain('keyframe-01.png')
  })
})
