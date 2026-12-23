import { describe, expect, it } from 'vitest'
import { findOverlaps, isUntestedVersion, TESTED_VERSIONS, usageNotice } from './edge-signals'

describe('isUntestedVersion', () => {
  it('passes the versions the recordings were made with', () => {
    for (const [agent, versions] of Object.entries(TESTED_VERSIONS)) {
      for (const version of versions) expect(isUntestedVersion(agent as keyof typeof TESTED_VERSIONS, version)).toBe(false)
    }
  })

  it('flags any other version, and a CLI that reports none', () => {
    expect(isUntestedVersion('claude', '9.9.9')).toBe(true)
    expect(isUntestedVersion('codex', null)).toBe(true)
  })
})

describe('findOverlaps', () => {
  const diff = (files: string[], reviewed = false) => ({ files, reviewed })

  it('badges both panels when their unreviewed changes share a file', () => {
    const overlaps = findOverlaps([
      { id: 'a', diffs: [diff(['src/app.ts', 'README.md'])] },
      { id: 'b', diffs: [diff(['src/app.ts'])] },
      { id: 'c', diffs: [diff(['other.ts'])] },
    ])
    expect(overlaps).toEqual({
      a: [{ panelId: 'b', files: ['src/app.ts'] }],
      b: [{ panelId: 'a', files: ['src/app.ts'] }],
    })
  })

  it('matches a file however each Agent names it: absolute or relative, either slash, any case', () => {
    const overlaps = findOverlaps(
      [
        { id: 'a', diffs: [diff(['C:\\Project\\src\\App.ts'])] },
        { id: 'b', diffs: [diff(['src/app.ts'])] },
      ],
      'C:\\project',
    )
    expect(overlaps).toEqual({
      a: [{ panelId: 'b', files: ['src/App.ts'] }],
      b: [{ panelId: 'a', files: ['src/app.ts'] }],
    })
  })

  it('ignores changes already reviewed on either side', () => {
    expect(findOverlaps([{ id: 'a', diffs: [diff(['x.ts'], true)] }, { id: 'b', diffs: [diff(['x.ts'])] }])).toEqual({})
  })

  it('collects every shared file across turns, once each', () => {
    const overlaps = findOverlaps([
      { id: 'a', diffs: [diff(['x.ts']), diff(['y.ts', 'x.ts'])] },
      { id: 'b', diffs: [diff(['y.ts', 'x.ts'])] },
    ])
    expect(overlaps.a).toEqual([{ panelId: 'b', files: ['x.ts', 'y.ts'] }])
  })
})

describe('usageNotice', () => {
  const formatTime = (ms: number) => `T${ms}`

  it('says the Agent is nearing its limit, with the reset time', () => {
    expect(usageNotice('Claude', 'near', 1000, formatTime)).toBe('Claude is nearing its usage limit. It resets at T1000.')
  })

  it('says the Agent hit its limit, without a reset time when unknown', () => {
    expect(usageNotice('Codex', 'hit', undefined, formatTime)).toBe('Codex has hit its usage limit.')
  })
})
