import { describe, expect, it } from 'vitest'
import { normalizeStageUrl } from './stage-url'

describe('normalizeStageUrl', () => {
  it.each([
    ['localhost:5173', 'http://localhost:5173/'],
    ['127.0.0.1:3000/app', 'http://127.0.0.1:3000/app'],
    ['example.com:8080', 'http://example.com:8080/'],
    ['  myhost:3000  ', 'http://myhost:3000/'],
    ['https://example.com', 'https://example.com/'],
    ['about:blank', 'about:blank'],
  ])('%s loads as %s', (typed, loaded) => {
    expect(normalizeStageUrl(typed)).toBe(loaded)
  })

  it('rejects text that is not a URL', () => {
    expect(() => normalizeStageUrl('not a url')).toThrow()
  })
})
