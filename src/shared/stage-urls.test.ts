import { describe, expect, it } from 'vitest'
import { findLocalUrls, markAllSeen, recordDetectedUrl, selectStageUrl, shouldAutoSwitch, type StageUrls } from './stage-urls'

describe('findLocalUrls', () => {
  it.each([
    ['  ➜  Local:   http://localhost:5173/', ['http://localhost:5173/']],
    ['Server running at http://127.0.0.1:3000.', ['http://127.0.0.1:3000/']],
    ['Open `localhost:8080/app` in a browser', ['http://localhost:8080/app']],
    ['Listening on http://0.0.0.0:4000', ['http://localhost:4000/']],
    ['Listening on http://[::1]:4000/', ['http://localhost:4000/']],
    ['See (http://localhost:3000/docs) and [here](http://localhost:3001/).', ['http://localhost:3000/docs', 'http://localhost:3001/']],
    ['\u001b[32mhttp://localhost:\u001b[1m5173\u001b[22m/\u001b[39m', ['http://localhost:5173/']],
    ['https://localhost:8443/', ['https://localhost:8443/']],
  ])('finds the URL in %j', (text, urls) => {
    expect(findLocalUrls(text)).toEqual(urls)
  })

  it('ignores remote URLs and lone hostnames', () => {
    expect(findLocalUrls('See https://example.com:8080/ and the localhost docs, or mylocalhost:3000')).toEqual([])
  })

  it('lists each URL once, in order', () => {
    expect(findLocalUrls('http://localhost:3000 then localhost:3000/ then localhost:4000')).toEqual([
      'http://localhost:3000/',
      'http://localhost:4000/',
    ])
  })
})

const claude = { agent: 'claude' as const, sessionId: 'session-1' }
const codex = { agent: 'codex' as const, sessionId: 'session-2' }
const empty: StageUrls = { current: null, entries: [] }

describe('recordDetectedUrl', () => {
  it('loads the first URL into an empty Stage, without a "new" dot', () => {
    const { urls, load } = recordDetectedUrl(empty, 'http://localhost:5173/', claude, 1000)
    expect(load).toBe(true)
    expect(urls.current).toBe('http://localhost:5173/')
    expect(urls.entries).toEqual([
      { url: 'http://localhost:5173/', agent: 'claude', sessionId: 'session-1', detectedAt: 1000, isNew: false },
    ])
  })

  it('never switches a Stage that is already showing something; the URL gets a "new" dot', () => {
    const first = recordDetectedUrl(empty, 'http://localhost:5173/', claude, 1000).urls
    const { urls, load } = recordDetectedUrl(first, 'http://localhost:6006/', codex, 2000)
    expect(load).toBe(false)
    expect(urls.current).toBe('http://localhost:5173/')
    expect(urls.entries[0]).toEqual({ url: 'http://localhost:6006/', agent: 'codex', sessionId: 'session-2', detectedAt: 2000, isNew: true })
  })

  it('does not auto-load into a Stage showing a typed URL', () => {
    const typed = selectStageUrl(empty, 'http://localhost:9000/')
    expect(recordDetectedUrl(typed, 'http://localhost:5173/', claude, 1000).load).toBe(false)
  })

  it('moves a URL seen again to the top with its new source, keeping its dot as it was', () => {
    let urls = recordDetectedUrl(empty, 'http://localhost:5173/', claude, 1000).urls
    urls = recordDetectedUrl(urls, 'http://localhost:6006/', claude, 2000).urls
    urls = markAllSeen(urls)
    urls = recordDetectedUrl(urls, 'http://localhost:5173/', codex, 3000).urls
    expect(urls.entries.map((entry) => [entry.url, entry.agent, entry.detectedAt, entry.isNew])).toEqual([
      ['http://localhost:5173/', 'codex', 3000, false],
      ['http://localhost:6006/', 'claude', 2000, false],
    ])
  })
})

describe('selectStageUrl', () => {
  it('shows the URL, marks it pinned by default, and clears its dot', () => {
    let urls = recordDetectedUrl(empty, 'http://localhost:5173/', claude, 1000).urls
    urls = recordDetectedUrl(urls, 'http://localhost:6006/', claude, 2000).urls
    urls = selectStageUrl(urls, 'http://localhost:6006/')
    expect(urls.current).toBe('http://localhost:6006/')
    expect(urls.pinned).toBe(true)
    expect(urls.entries.every((entry) => !entry.isNew)).toBe(true)
  })
})

describe('shouldAutoSwitch', () => {
  it('switches only when current was auto-loaded, current is not serving, and next is serving', () => {
    const autoLoaded = recordDetectedUrl(empty, 'http://localhost:5000/', claude, 1000).urls
    expect(shouldAutoSwitch(autoLoaded, false, true)).toBe(true)
    expect(shouldAutoSwitch(autoLoaded, true, true)).toBe(false)
    expect(shouldAutoSwitch(autoLoaded, false, false)).toBe(false)

    const pinned = selectStageUrl(autoLoaded, 'http://localhost:5000/')
    expect(shouldAutoSwitch(pinned, false, true)).toBe(false)
    expect(shouldAutoSwitch(empty, false, true)).toBe(false)

    const autoSwitched = selectStageUrl(autoLoaded, 'http://localhost:5001/', false)
    expect(autoSwitched.pinned).toBe(false)
    expect(shouldAutoSwitch(autoSwitched, false, true)).toBe(true)
  })
})
