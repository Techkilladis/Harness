import { describe, expect, it } from 'vitest'
import {
  autoPlaceFrames,
  createCanvasHistory,
  DEFAULT_FRAME_WIDTH,
  frameUrl,
  formatManualEditsLabel,
  formatManualEditSummary,
  formatPromptWithFrames,
  formatPromptWithManualEdits,
  injectFrameBridge,
  normalizeStageMode,
  parseDesignTokens,
  parseFrameWidth,
  patchFrameWidth,
  pushCanvasHistory,
  redoCanvasHistory,
  roundPosition,
  sanitizeFrameName,
  undoCanvasHistory,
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

  it('injects the freeze/tree postMessage bridge when a snapshot script is provided', () => {
    const out = injectFrameBridge('<body><h1>Hi</h1></body>', 'home.html', '(() => ({ url: "", viewport: { width: 1, height: 1 }, nodes: [] }))()')
    expect(out).toContain('harness:freeze-request')
    expect(out).toContain('harness:frame-tree')
    expect(out).toContain('e.source!==parent')
    expect(out).toContain('harness:select-mode')
    expect(out).toContain('harness:frame-select')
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

  it('places unpositioned frames to the right of positioned frames even at negative x', () => {
    const placed = autoPlaceFrames(
      [
        { name: 'old.html', width: 400, height: 600 },
        { name: 'new.html', width: 390, height: 800 },
      ],
      { 'old.html': { x: -800, y: 20 } },
    )
    expect(placed['old.html']).toEqual({ x: -800, y: 20 })
    expect(placed['new.html']).toEqual({ x: -336, y: 20 })
  })
})

describe('roundPosition', () => {
  it('rounds coordinates to clean integers and normalizes -0 to 0', () => {
    expect(roundPosition({ x: 12.4, y: 12.6 })).toEqual({ x: 12, y: 13 })
    expect(Object.is(roundPosition({ x: -0.2, y: -0.4 }).x, 0)).toBe(true)
  })
})

describe('CanvasHistory', () => {
  it('undoes and redoes move entries in LIFO order', () => {
    let history = createCanvasHistory()
    history = pushCanvasHistory(history, {
      kind: 'move',
      frame: 'home.html',
      from: { x: 0, y: 0 },
      to: { x: 120, y: 40 },
    })
    history = pushCanvasHistory(history, {
      kind: 'move',
      frame: 'home.html',
      from: { x: 120, y: 40 },
      to: { x: 300, y: 80 },
    })

    const firstUndo = undoCanvasHistory(history)
    expect(firstUndo.entry).toEqual({
      kind: 'move',
      frame: 'home.html',
      from: { x: 120, y: 40 },
      to: { x: 300, y: 80 },
    })
    expect(firstUndo.history.past).toHaveLength(1)
    expect(firstUndo.history.future).toHaveLength(1)

    const secondUndo = undoCanvasHistory(firstUndo.history)
    expect(secondUndo.entry).toEqual({
      kind: 'move',
      frame: 'home.html',
      from: { x: 0, y: 0 },
      to: { x: 120, y: 40 },
    })
    expect(undoCanvasHistory(secondUndo.history).entry).toBeNull()

    const firstRedo = redoCanvasHistory(secondUndo.history)
    expect(firstRedo.entry).toEqual({
      kind: 'move',
      frame: 'home.html',
      from: { x: 0, y: 0 },
      to: { x: 120, y: 40 },
    })
    expect(firstRedo.history.past).toHaveLength(1)
    expect(firstRedo.history.future).toHaveLength(1)
  })

  it('clears redo stack when a new entry is pushed and skips zero-delta moves', () => {
    let history = createCanvasHistory()
    history = pushCanvasHistory(history, {
      kind: 'move',
      frame: 'home.html',
      from: { x: 10, y: 10 },
      to: { x: 10, y: 10 },
    })
    expect(history.past).toHaveLength(0)

    history = pushCanvasHistory(history, {
      kind: 'move',
      frame: 'home.html',
      from: { x: 0, y: 0 },
      to: { x: 50, y: 50 },
    })
    const undone = undoCanvasHistory(history)
    expect(undone.history.future).toHaveLength(1)

    const pushed = pushCanvasHistory(undone.history, {
      kind: 'move',
      frame: 'about.html',
      from: { x: 100, y: 0 },
      to: { x: 200, y: 0 },
    })
    expect(pushed.future).toHaveLength(0)
    expect(pushed.past).toHaveLength(1)
  })

  it('supports text edit entries and skips no-op text edits', () => {
    let history = createCanvasHistory()
    history = pushCanvasHistory(history, {
      kind: 'text',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      from: 'Same',
      to: 'Same',
    })
    expect(history.past).toHaveLength(0)

    history = pushCanvasHistory(history, {
      kind: 'text',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      from: 'Old',
      to: 'New',
    })
    expect(history.past).toHaveLength(1)

    const undone = undoCanvasHistory(history)
    expect(undone.entry).toEqual({
      kind: 'text',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      from: 'Old',
      to: 'New',
    })
    const redone = redoCanvasHistory(undone.history)
    expect(redone.entry).toEqual(undone.entry)
  })

  it('supports style edit entries and skips no-op style edits', () => {
    let history = createCanvasHistory()
    history = pushCanvasHistory(history, {
      kind: 'style',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      property: 'color',
      from: 'var(--canvas-fg)',
      to: 'var(--canvas-fg)',
    })
    expect(history.past).toHaveLength(0)

    history = pushCanvasHistory(history, {
      kind: 'style',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      property: 'color',
      from: null,
      to: 'var(--canvas-accent)',
    })
    expect(history.past).toHaveLength(1)
    const undone = undoCanvasHistory(history)
    expect(undone.entry).toEqual({
      kind: 'style',
      frame: 'home.html',
      file: 'design/home.html',
      dataId: 'el-1',
      property: 'color',
      from: null,
      to: 'var(--canvas-accent)',
    })
    expect(redoCanvasHistory(undone.history).entry).toEqual(undone.entry)
  })

  it('supports delete entries with exact slice and offset for undo/redo', () => {
    let history = createCanvasHistory()
    history = pushCanvasHistory(history, {
      kind: 'delete',
      frame: 'home.html',
      file: 'design/home.html',
      selector: '[data-id="el-1"]',
      dataId: 'el-1',
      offset: 12,
      html: '<p data-id="el-1">Bye</p>',
    })
    expect(history.past).toHaveLength(1)
    const undone = undoCanvasHistory(history)
    expect(undone.entry).toEqual({
      kind: 'delete',
      frame: 'home.html',
      file: 'design/home.html',
      selector: '[data-id="el-1"]',
      dataId: 'el-1',
      offset: 12,
      html: '<p data-id="el-1">Bye</p>',
    })
    expect(redoCanvasHistory(undone.history).entry).toEqual(undone.entry)
  })
})

describe('parseDesignTokens', () => {
  it('extracts custom properties from tokens.css, ignores comments, and deduplicates by last value', () => {
    const css = `
/* comment --ignored: #000; */
:root {
  --canvas-bg: #ffffff;
  --canvas-fg: #111111;
  --canvas-accent: #2563eb;
  --canvas-fg: #000000;
}
body {
  color: var(--canvas-fg);
}
`
    expect(parseDesignTokens(css)).toEqual([
      { name: '--canvas-bg', value: '#ffffff' },
      { name: '--canvas-fg', value: '#000000' },
      { name: '--canvas-accent', value: '#2563eb' },
    ])
  })

  it('filters out non-colour tokens and keeps colour values including var() aliases', () => {
    const css = `
:root {
  --space-4: 16px;
  --font-sans: Geist, sans-serif;
  --radius-md: 8px;
  --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.05);
  --alias-space: var(--space-4);
  --cycle-a: var(--cycle-b);
  --cycle-b: var(--cycle-a);
  --alias-forward: var(--brand-oklch);
  --brand-oklch: oklch(0.6 0.2 250);
  --bg-rgb: rgb(255 255 255);
  --bg-named: rebeccapurple;
  --bg-mix: color-mix(in srgb, var(--brand-oklch) 80%, black);
}
`
    expect(parseDesignTokens(css)).toEqual([
      { name: '--alias-forward', value: 'var(--brand-oklch)' },
      { name: '--brand-oklch', value: 'oklch(0.6 0.2 250)' },
      { name: '--bg-rgb', value: 'rgb(255 255 255)' },
      { name: '--bg-named', value: 'rebeccapurple' },
      { name: '--bg-mix', value: 'color-mix(in srgb, var(--brand-oklch) 80%, black)' },
    ])
  })

  it('returns an empty array when no custom properties are present', () => {
    expect(parseDesignTokens('body { color: red; }')).toEqual([])
    expect(parseDesignTokens('')).toEqual([])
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

describe('manual canvas edits formatting', () => {
  it('formats singular and plural chip labels', () => {
    expect(formatManualEditsLabel('mobile-login.html', 1)).toBe(
      '1 manual edit to mobile-login.html since your last prompt',
    )
    expect(formatManualEditsLabel('mobile-login.html', 3)).toBe(
      '3 manual edits to mobile-login.html since your last prompt',
    )
  })

  it('summarizes text, style, and delete edits and appends grouped Markdown block', () => {
    const edits = [
      {
        kind: 'text' as const,
        frame: 'mobile-login.html',
        file: 'design/mobile-login.html',
        dataId: 'el-1',
        from: 'Sign in',
        to: 'Welcome back',
      },
      {
        kind: 'style' as const,
        frame: 'mobile-login.html',
        file: 'design/mobile-login.html',
        dataId: 'el-1',
        property: 'color' as const,
        from: null,
        to: 'var(--canvas-accent)',
      },
      {
        kind: 'delete' as const,
        frame: 'home.html',
        file: 'design/home.html',
        selector: 'p.subtitle',
        offset: 10,
        html: '<p class="subtitle">Old</p>',
      },
    ]
    expect(formatManualEditSummary(edits[0]!)).toBe('text on [data-id="el-1"]: "Sign in" -> "Welcome back"')
    expect(formatManualEditSummary(edits[1]!)).toBe('style color on [data-id="el-1"]: (unset) -> var(--canvas-accent)')
    expect(formatManualEditSummary(edits[2]!)).toBe('deleted p.subtitle')

    expect(formatPromptWithManualEdits('Review these', [])).toBe('Review these')
    const out = formatPromptWithManualEdits('Review these', edits)
    expect(out).toBe(
      [
        'Review these',
        '## Manual Canvas edits (3)',
        '### `design/mobile-login.html`\n- text on [data-id="el-1"]: "Sign in" -> "Welcome back"\n- style color on [data-id="el-1"]: (unset) -> var(--canvas-accent)',
        '### `design/home.html`\n- deleted p.subtitle',
      ].join('\n\n'),
    )
    expect(formatPromptWithManualEdits('', edits.slice(0, 1))).toBe(
      '## Manual Canvas edits (1)\n\n### `design/mobile-login.html`\n- text on [data-id="el-1"]: "Sign in" -> "Welcome back"',
    )
  })
})

describe('frame management helpers', () => {
  it('sanitizes frame names and rejects traversal or invalid characters', () => {
    expect(sanitizeFrameName('pricing')).toBe('pricing.html')
    expect(sanitizeFrameName('  mobile-home.html  ')).toBe('mobile-home.html')
    expect(sanitizeFrameName('My Frame.HTML')).toBe('My Frame.HTML')
    expect(sanitizeFrameName('draft..v2')).toBe('draft..v2.html')
    expect(sanitizeFrameName('')).toBeNull()
    expect(sanitizeFrameName('.html')).toBeNull()
    expect(sanitizeFrameName('../evil.html')).toBeNull()
    expect(sanitizeFrameName('sub/page.html')).toBeNull()
    expect(sanitizeFrameName('bad:name.html')).toBeNull()
    expect(sanitizeFrameName('CON.html')).toBeNull()
    expect(sanitizeFrameName('trailing.')).toBeNull()
  })

  it('patches harness:frame width meta tag byte-preservingly or inserts one', () => {
    const withMeta = '<!doctype html>\n<html><head><meta name="harness:frame" content="width=390; height=800"><title>Hi</title></head><body></body></html>'
    expect(patchFrameWidth(withMeta, 1280)).toBe(
      '<!doctype html>\n<html><head><meta name="harness:frame" content="width=1280; height=800"><title>Hi</title></head><body></body></html>',
    )

    const withSingleQuote = `<meta content='height=500' name='harness:frame'>`
    expect(patchFrameWidth(withSingleQuote, 640)).toBe(
      `<meta content='height=500; width=640' name='harness:frame'>\n`.trimEnd(),
    )

    const withoutMeta = '<!doctype html>\n<html><head><title>Hi</title></head><body></body></html>'
    expect(patchFrameWidth(withoutMeta, 768)).toBe(
      '<!doctype html>\n<html><head>\n  <meta name="harness:frame" content="width=768"><title>Hi</title></head><body></body></html>',
    )

    const fragment = '<h1>Hello</h1>'
    expect(patchFrameWidth(fragment, 480)).toBe('<meta name="harness:frame" content="width=480">\n<h1>Hello</h1>')
  })

  it('formats attached frame chips into a Markdown prompt block', () => {
    expect(formatPromptWithFrames('Check this', [])).toBe('Check this')
    expect(formatPromptWithFrames('Check this', ['design/home.html', 'design/pricing.html'])).toBe(
      'Check this\n\n## Frames (2)\n\n- `design/home.html`\n- `design/pricing.html`',
    )
    expect(formatPromptWithFrames('', ['design/home.html'])).toBe('## Frames (1)\n\n- `design/home.html`')
  })
})
