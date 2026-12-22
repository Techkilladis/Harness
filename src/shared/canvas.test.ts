import { describe, expect, it } from 'vitest'
import {
  autoPlaceFrames,
  DEFAULT_FRAME_WIDTH,
  frameUrl,
  injectFrameBridge,
  normalizeStageMode,
  parseFrameWidth,
} from './canvas'

describe('parseFrameWidth', () => {
  it('parses declared width from harness:frame meta tag', () => {
    const html = '<!doctype html><html><head><meta name="harness:frame" content="width=390"></head></html>'
    expect(parseFrameWidth(html)).toBe(390)
  })

  it('handles single quotes, reversed attributes, and extra whitespace', () => {
    const html = `<meta content=' width = 640 ; height=800 ' name='harness:frame' />`
    expect(parseFrameWidth(html)).toBe(640)
  })

  it('defaults to 1440 when meta tag is missing or invalid', () => {
    expect(parseFrameWidth('<html><head></head></html>')).toBe(DEFAULT_FRAME_WIDTH)
    expect(parseFrameWidth('<meta name="harness:frame" content="width=0">')).toBe(DEFAULT_FRAME_WIDTH)
    expect(parseFrameWidth('<meta name="harness:frame" content="width=abc">')).toBe(DEFAULT_FRAME_WIDTH)
    expect(parseFrameWidth('<meta name="harness:frame" content="height=500">')).toBe(DEFAULT_FRAME_WIDTH)
  })
})

describe('injectFrameBridge', () => {
  it('injects ResizeObserver postMessage bridge before </body>', () => {
    const html = '<!doctype html><html><body><h1>Hello</h1></body></html>'
    const out = injectFrameBridge(html, 'home.html')
    expect(out).toContain('ResizeObserver')
    expect(out).toContain('harness:frame-size')
    expect(out).toContain('"home.html"')
    expect(out).toContain('</body>')
    expect(out.indexOf('ResizeObserver')).toBeLessThan(out.indexOf('</body>'))
  })

  it('appends bridge script when HTML has no closing body or html tag', () => {
    const out = injectFrameBridge('<h1>Fragment</h1>', 'frag.html')
    expect(out).toContain('<h1>Fragment</h1>')
    expect(out).toContain('ResizeObserver')
    expect(out).toContain('"frag.html"')
  })

  it('JSON-escapes frame names containing quotes', () => {
    const out = injectFrameBridge('<body></body>', 'weird"name.html')
    expect(out).toContain('"weird\\"name.html"')
  })

  it('does not interpret replacement patterns like $& in frame names', () => {
    const out = injectFrameBridge('<body><h1>Hi</h1></BODY>', 'price-$&-check.html')
    expect(out).toContain('"price-$&-check.html"')
    expect(out.endsWith('</BODY>')).toBe(true)
  })
})

describe('autoPlaceFrames', () => {
  it('places unpositioned frames in a grid without overlapping', () => {
    const placed = autoPlaceFrames(
      [
        { name: 'a.html', width: 1440, height: 900 },
        { name: 'b.html', width: 390, height: 800 },
        { name: 'c.html', width: 1440, height: 900 },
        { name: 'd.html', width: 640, height: 700 },
      ],
      {},
    )
    expect(placed['a.html']).toEqual({ x: 0, y: 0 })
    expect(placed['b.html']!.x).toBeGreaterThan(placed['a.html']!.x + 1440 - 1)
    expect(placed['b.html']!.y).toBe(0)
    expect(placed['c.html']!.x).toBeGreaterThan(placed['b.html']!.x + 390 - 1)
    // 4th frame wraps to next row (3 columns)
    expect(placed['d.html']!.x).toBe(0)
    expect(placed['d.html']!.y).toBeGreaterThan(0)
  })

  it('preserves existing positions from board.json and places new frames to the right', () => {
    const placed = autoPlaceFrames(
      [
        { name: 'home.html', width: 1440, height: 900 },
        { name: 'new.html', width: 390, height: 800 },
      ],
      { 'home.html': { x: 100, y: 50 } },
    )
    expect(placed['home.html']).toEqual({ x: 100, y: 50 })
    expect(placed['new.html']!.x).toBeGreaterThan(100 + 1440)
    expect(placed['new.html']!.y).toBe(50)
  })
})

describe('frameUrl', () => {
  it('builds a harness-canvas URL with encoded name and version query', () => {
    expect(frameUrl('home.html', 123)).toBe('harness-canvas://frame/home.html?v=123')
    expect(frameUrl('my frame.html', 2)).toBe('harness-canvas://frame/my%20frame.html?v=2')
  })
})

describe('normalizeStageMode', () => {
  it('defaults unknown values to app', () => {
    expect(normalizeStageMode('canvas')).toBe('canvas')
    expect(normalizeStageMode('app')).toBe('app')
    expect(normalizeStageMode(undefined)).toBe('app')
    expect(normalizeStageMode('invalid')).toBe('app')
  })
})
