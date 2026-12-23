import { describe, expect, it } from 'vitest'
import {
  fallbackRegionAround,
  formatAnnotationsPrompt,
  isSmallRegion,
  markAnnotationsSent,
  nextAnnotationIdFor,
  parseAnnotationsPrompt,
  planAnnotationImages,
  reconcileCanvasPin,
  reconcileCanvasPins,
  reconcilePinAttachment,
  resolveAllAnnotations,
  resolveAnnotation,
  resolveAnnotationTarget,
  resolveGesture,
  resolveRegionElements,
  resolveTarget,
  trimOuterHtml,
  type Annotation,
  type FrozenTree,
} from './annotations'

function tree(nodes: FrozenTree['nodes']): FrozenTree {
  return { url: 'http://127.0.0.1:4173/', viewport: { width: 960, height: 720 }, nodes }
}

describe('resolveTarget', () => {
  it('returns the deepest element containing the point', () => {
    const frozen = tree([
      { id: 1, tag: 'div', selector: 'div.card', outerHtml: '<div class="card"></div>', rect: { x: 0, y: 0, width: 400, height: 300 }, depth: 1, order: 0 },
      { id: 2, tag: 'button', selector: 'button#save', outerHtml: '<button id="save"><span>Save</span></button>', rect: { x: 20, y: 20, width: 120, height: 40 }, depth: 2, order: 1 },
      { id: 3, tag: 'span', selector: 'button#save > span', outerHtml: '<span>Save</span>', rect: { x: 40, y: 28, width: 60, height: 24 }, depth: 3, order: 2 },
    ])

    expect(resolveTarget(frozen, { x: 50, y: 35 })?.selector).toBe('button#save > span')
    expect(resolveTarget(frozen, { x: 25, y: 25 })?.selector).toBe('button#save')
    expect(resolveTarget(frozen, { x: 300, y: 200 })?.selector).toBe('div.card')
  })

  it('breaks depth ties by later DOM order (topmost painted sibling)', () => {
    const frozen = tree([
      { id: 1, tag: 'div', selector: 'div.first', outerHtml: '<div class="first"></div>', rect: { x: 10, y: 10, width: 100, height: 100 }, depth: 2, order: 1 },
      { id: 2, tag: 'div', selector: 'div.second', outerHtml: '<div class="second"></div>', rect: { x: 10, y: 10, width: 100, height: 100 }, depth: 2, order: 4 },
    ])

    expect(resolveTarget(frozen, { x: 50, y: 50 })?.selector).toBe('div.second')
  })

  it('returns null when no element covers the point', () => {
    const frozen = tree([
      { id: 1, tag: 'button', selector: 'button#save', outerHtml: '<button id="save">Save</button>', rect: { x: 20, y: 20, width: 100, height: 40 }, depth: 2, order: 1 },
    ])

    expect(resolveTarget(frozen, { x: 500, y: 500 })).toBeNull()
  })

  it('treats rect edges as inclusive', () => {
    const frozen = tree([
      { id: 1, tag: 'button', selector: 'button#save', outerHtml: '<button id="save">Save</button>', rect: { x: 20, y: 20, width: 100, height: 40 }, depth: 2, order: 1 },
    ])

    expect(resolveTarget(frozen, { x: 20, y: 20 })?.id).toBe(1)
    expect(resolveTarget(frozen, { x: 120, y: 60 })?.id).toBe(1)
  })

  describe('with paint order', () => {
    const node = (
      id: number,
      parentId: number | null,
      paint: number,
      [x, y, width, height]: [number, number, number, number],
      extra: Partial<FrozenTree['nodes'][number]> = {},
    ): FrozenTree['nodes'][number] => ({
      id, parentId, paint, tag: 'div', selector: `#n${id}`, outerHtml: '', rect: { x, y, width, height }, depth: id, order: id, ...extra,
    })
    // A shallow popup (5, holding 6 and 7) over a deeply nested page (1 to 4); 8 is grain over everything.
    const popup = tree([
      node(1, null, 0, [0, 0, 900, 700], { surface: 'solid' }),
      node(2, 1, 1, [0, 0, 900, 700]),
      node(3, 2, 2, [100, 100, 600, 400], { surface: 'solid' }),
      node(4, 3, 3, [120, 120, 60, 40], { surface: 'solid', depth: 20 }),
      node(5, 1, 4, [100, 100, 300, 200], { surface: 'solid', depth: 1 }),
      node(6, 5, 5, [110, 110, 200, 60], { depth: 2 }),
      node(7, 6, 6, [110, 110, 40, 20], { surface: 'solid', depth: 3 }),
      node(8, 1, 7, [0, 0, 900, 700], { surface: 'ghost', depth: 1 }),
    ])

    it('picks the popup, not the deeper element it covers', () => {
      expect(resolveTarget(popup, { x: 120, y: 120 })?.id).toBe(7)
      expect(resolveTarget(popup, { x: 160, y: 140 })?.id).toBe(6)
      expect(resolveTarget(popup, { x: 350, y: 250 })?.id).toBe(5)
      expect(resolveTarget(popup, { x: 600, y: 400 })?.id).toBe(3)
    })

    it('looks through a see-through layer that is not part of what is behind it', () => {
      const layered = tree([
        node(1, null, 0, [0, 0, 900, 700]),
        node(2, 1, 1, [100, 100, 80, 40], { surface: 'solid' }),
        node(3, 1, 2, [0, 0, 900, 700]),
      ])
      expect(resolveTarget(layered, { x: 120, y: 120 })?.id).toBe(2)
    })

    it('ignores the part of an element that is scrolled or clipped away', () => {
      const clipped = tree([
        node(1, null, 0, [0, 0, 900, 700], { surface: 'solid' }),
        node(2, 1, 1, [0, 0, 100, 900], { surface: 'solid', visible: { x: 0, y: 0, width: 100, height: 200 } }),
      ])
      expect(resolveTarget(clipped, { x: 50, y: 100 })?.id).toBe(2)
      expect(resolveTarget(clipped, { x: 50, y: 400 })?.id).toBe(1)
    })

    it('leaves covered elements out of a dragged region', () => {
      expect(resolveRegionElements(popup, { x: 90, y: 90, width: 320, height: 220 }).map(({ id }) => id)).toEqual([5])
    })
  })
})

describe('trimOuterHtml', () => {
  it('collapses whitespace and trims ends', () => {
    expect(trimOuterHtml('  <button\n  id="save">\n   Save  \n</button>  ')).toBe('<button id="save"> Save </button>')
  })

  it('truncates long HTML with an ellipsis', () => {
    const long = `<div class="box">${'x'.repeat(400)}</div>`
    const trimmed = trimOuterHtml(long, 60)
    expect(trimmed.length).toBeLessThanOrEqual(60)
    expect(trimmed.endsWith('…')).toBe(true)
  })
})

describe('formatAnnotationsPrompt', () => {
  const sample: Annotation = {
    id: 1,
    panelId: 'panel-1',
    kind: 'element',
    selector: 'button#save',
    outerHtml: '<button id="save" class="cta">Save</button>',
    rect: { x: 20, y: 40, width: 120, height: 40 },
    url: 'http://127.0.0.1:4173/',
    viewport: { width: 960, height: 720 },
    timestamp: 1700000000000,
    comment: 'Make this button primary',
    snapshot: 'data:image/png;base64,AAAA',
  }

  it('keeps a slash command or skill first in the prompt, and reads the message back', () => {
    const text = formatAnnotationsPrompt('/unslop this page', [sample])
    expect(text.startsWith('/unslop this page\n\n## Annotations (1)')).toBe(true)
    const parsed = parseAnnotationsPrompt(text)
    expect(parsed.prompt).toBe('/unslop this page')
    expect(parsed.annotations.map((a) => a.id)).toEqual([1])
  })

  it('formats a single annotation with selector, comment, HTML and page info', () => {
    const output = formatAnnotationsPrompt('', [sample])
    expect(output).toBe(
      [
        '## Annotations (1)',
        '',
        '#1 [element] `button#save` — "Make this button primary"',
        '- HTML: `<button id="save" class="cta">Save</button>`',
        '- Page: http://127.0.0.1:4173/ (960×720)',
      ].join('\n'),
    )
  })

  it('appends the user prompt after the annotations block', () => {
    const output = formatAnnotationsPrompt('Please update the styling.', [sample])
    expect(output).toContain('## Annotations (1)')
    expect(output.endsWith('\n\nPlease update the styling.')).toBe(true)
  })

  it('returns the prompt unchanged when there are no annotations', () => {
    expect(formatAnnotationsPrompt('Hello', [])).toBe('Hello')
  })
})

describe('parseAnnotationsPrompt', () => {
  it('extracts annotations and trailing user prompt from formatted markdown', () => {
    const text = [
      '## Annotations (2)',
      '',
      '#1 [element] `h1.gate-title > span` — "Change this text colour alone to yellow"',
      '- HTML: `<span>Transmission</span>`',
      '- Page: http://127.0.0.1:8000/ (1096×718)',
      '',
      '#2 [element] `div.gate-status > span` — "remove this"',
      '- HTML: `<span>SOL-19 READY</span>`',
      '- Page: http://127.0.0.1:8000/ (1096×718)',
      '',
      'do what i told',
    ].join('\n')

    expect(parseAnnotationsPrompt(text)).toEqual({
      annotations: [
        { id: 1, kind: 'element', selector: 'h1.gate-title > span', comment: 'Change this text colour alone to yellow' },
        { id: 2, kind: 'element', selector: 'div.gate-status > span', comment: 'remove this' },
      ],
      prompt: 'do what i told',
    })
  })

  it('handles annotations with no trailing prompt', () => {
    const text = [
      '## Annotations (1)',
      '',
      '#1 [element] `button#save` — "Make this blue"',
      '- HTML: `<button id="save">Save</button>`',
      '- Page: http://127.0.0.1:4173/ (960×720)',
    ].join('\n')

    expect(parseAnnotationsPrompt(text)).toEqual({
      annotations: [{ id: 1, kind: 'element', selector: 'button#save', comment: 'Make this blue' }],
      prompt: '',
    })
  })

  it('returns plain prompts untouched', () => {
    expect(parseAnnotationsPrompt('Just a regular message')).toEqual({
      annotations: [],
      prompt: 'Just a regular message',
    })
  })
})

describe('resolveGesture (frozen tree + gesture → target)', () => {
  const sampleTree = tree([
    { id: 1, parentId: null, tag: 'main', selector: 'main#app', outerHtml: '<main id="app"></main>', rect: { x: 0, y: 0, width: 960, height: 720 }, depth: 0, order: 0 },
    { id: 2, parentId: 1, tag: 'section', selector: 'section.card', outerHtml: '<section class="card"></section>', rect: { x: 20, y: 20, width: 420, height: 220 }, depth: 1, order: 1 },
    { id: 3, parentId: 2, tag: 'h1', selector: 'h1#heading', outerHtml: '<h1 id="heading">Hi</h1>', rect: { x: 40, y: 40, width: 200, height: 32 }, depth: 2, order: 2 },
    { id: 4, parentId: 2, tag: 'div', selector: 'div.actions', outerHtml: '<div class="actions"></div>', rect: { x: 40, y: 100, width: 300, height: 60 }, depth: 2, order: 3 },
    { id: 5, parentId: 4, tag: 'button', selector: 'button#save', outerHtml: '<button id="save">Save</button>', rect: { x: 48, y: 108, width: 120, height: 40 }, depth: 3, order: 4 },
    { id: 6, parentId: 5, tag: 'span', selector: 'button#save > span', outerHtml: '<span>Save</span>', rect: { x: 64, y: 116, width: 60, height: 24 }, depth: 4, order: 5 },
    { id: 7, parentId: 4, tag: 'button', selector: 'button#cancel', outerHtml: '<button id="cancel">Cancel</button>', rect: { x: 180, y: 108, width: 100, height: 40 }, depth: 3, order: 6 },
  ])

  it('walks up parents when altScrollSteps is positive and clamps at the root', () => {
    const deepest = resolveGesture(sampleTree, { type: 'click', point: { x: 70, y: 120 }, altScrollSteps: 0 })
    expect(deepest).toMatchObject({ kind: 'element', selector: 'button#save > span' })

    const oneUp = resolveGesture(sampleTree, { type: 'click', point: { x: 70, y: 120 }, altScrollSteps: 1 })
    expect(oneUp).toMatchObject({ kind: 'element', selector: 'button#save' })

    const twoUp = resolveGesture(sampleTree, { type: 'click', point: { x: 70, y: 120 }, altScrollSteps: 2 })
    expect(twoUp).toMatchObject({ kind: 'element', selector: 'div.actions' })

    const clamped = resolveGesture(sampleTree, { type: 'click', point: { x: 70, y: 120 }, altScrollSteps: 99 })
    expect(clamped).toMatchObject({ kind: 'element', selector: 'main#app' })
  })

  it('falls back to a small region when element lookup fails', () => {
    const sparse = tree([
      { id: 1, tag: 'button', selector: 'button#save', outerHtml: '<button id="save">Save</button>', rect: { x: 20, y: 20, width: 100, height: 40 }, depth: 1, order: 0 },
    ])
    const result = resolveGesture(sparse, { type: 'click', point: { x: 5, y: 5 } })
    expect(result.kind).toBe('region')
    expect(result.rect).toEqual({ x: 0, y: 0, width: 48, height: 48 })
    expect(result.selector).toBe('region (48×48 at 0,0)')
  })

  it('resolves a drag gesture to a normalized region with top-level elements inside', () => {
    const result = resolveGesture(sampleTree, {
      type: 'drag',
      start: { x: 320, y: 180 },
      end: { x: 30, y: 90 },
    })
    expect(result.kind).toBe('region')
    expect(result.rect).toEqual({ x: 30, y: 90, width: 290, height: 90 })
    expect(result.selector).toBe('region (290×90 at 30,90)')
    expect(result.elements).toEqual(['button#save', 'button#cancel'])
  })

  it('resolves a point gesture with bare coordinates and an element hint', () => {
    const result = resolveGesture(sampleTree, { type: 'point', point: { x: 70, y: 120 } })
    expect(result).toEqual({
      kind: 'point',
      selector: 'point (70,120)',
      rect: { x: 70, y: 120, width: 0, height: 0 },
      hintSelector: 'button#save > span',
    })
  })

  it('resolves Windows empty frozen tree drag and click gestures to clamped region targets', () => {
    const emptyTree: FrozenTree = { url: 'windows://HarnessFixture', viewport: { width: 640, height: 480 }, nodes: [] }
    const dragged = resolveGesture(emptyTree, { type: 'drag', start: { x: -10, y: 20 }, end: { x: 200, y: 150 } })
    expect(dragged).toEqual({
      kind: 'region',
      selector: 'region (200×130 at 0,20)',
      rect: { x: 0, y: 20, width: 200, height: 130 },
      elements: [],
    })
    const clicked = resolveGesture(emptyTree, { type: 'click', point: { x: 100, y: 100 } })
    expect(clicked).toEqual({
      kind: 'region',
      selector: 'region (48×48 at 76,76)',
      rect: { x: 76, y: 76, width: 48, height: 48 },
      elements: [],
    })
  })

  it('resolves Android empty frozen tree drag and click gestures to clamped region targets', () => {
    const emptyTree: FrozenTree = { url: 'android://emulator-5554', viewport: { width: 360, height: 640 }, nodes: [] }
    const dragged = resolveGesture(emptyTree, { type: 'drag', start: { x: 30, y: 80 }, end: { x: 210, y: 200 } })
    expect(dragged).toEqual({
      kind: 'region',
      selector: 'region (180×120 at 30,80)',
      rect: { x: 30, y: 80, width: 180, height: 120 },
      elements: [],
    })
    const clicked = resolveGesture(emptyTree, { type: 'click', point: { x: 5, y: 10 } })
    expect(clicked).toEqual({
      kind: 'region',
      selector: 'region (48×48 at 0,0)',
      rect: { x: 0, y: 0, width: 48, height: 48 },
      elements: [],
    })
  })
})

describe('resolveRegionElements', () => {
  it('returns shallowest elements fully contained in the region', () => {
    const frozen = tree([
      { id: 1, tag: 'div', selector: 'div.outer', outerHtml: '<div></div>', rect: { x: 0, y: 0, width: 500, height: 500 }, depth: 0, order: 0 },
      { id: 2, tag: 'button', selector: 'button#a', outerHtml: '<button>A</button>', rect: { x: 20, y: 20, width: 80, height: 30 }, depth: 1, order: 1 },
      { id: 3, tag: 'span', selector: 'button#a > span', outerHtml: '<span>A</span>', rect: { x: 30, y: 25, width: 40, height: 20 }, depth: 2, order: 2 },
      { id: 4, tag: 'button', selector: 'button#b', outerHtml: '<button>B</button>', rect: { x: 120, y: 20, width: 80, height: 30 }, depth: 1, order: 3 },
    ])
    expect(resolveRegionElements(frozen, { x: 10, y: 10, width: 210, height: 60 }).map((n) => n.selector)).toEqual([
      'button#a',
      'button#b',
    ])
  })
})

describe('isSmallRegion and fallbackRegionAround', () => {
  it('flags regions under 25% of the viewport area as small', () => {
    const viewport = { width: 1000, height: 800 }
    expect(isSmallRegion({ x: 0, y: 0, width: 400, height: 400 }, viewport)).toBe(true) // 20%
    expect(isSmallRegion({ x: 0, y: 0, width: 500, height: 400 }, viewport)).toBe(false) // 25%
    expect(isSmallRegion({ x: 0, y: 0, width: 0, height: 100 }, viewport)).toBe(false)
  })

  it('centers the fallback region and clamps it inside the viewport', () => {
    expect(fallbackRegionAround({ x: 100, y: 100 }, { width: 500, height: 400 }, 48)).toEqual({
      x: 76,
      y: 76,
      width: 48,
      height: 48,
    })
    expect(fallbackRegionAround({ x: 495, y: 395 }, { width: 500, height: 400 }, 48)).toEqual({
      x: 452,
      y: 352,
      width: 48,
      height: 48,
    })
  })
})

describe('formatAnnotationsPrompt target kinds', () => {
  it('includes React component path and computed styles for element annotations', () => {
    const annotation: Annotation = {
      id: 1,
      panelId: 'panel-1',
      kind: 'element',
      selector: 'button#save',
      outerHtml: '<button id="save">Save</button>',
      rect: { x: 20, y: 40, width: 120, height: 40 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 960, height: 720 },
      timestamp: 1700000000000,
      comment: 'Tighten padding',
      snapshot: 'data:image/png;base64,AAAA',
      reactPath: ['App', 'Card', 'SaveButton'],
      computedStyles: { color: 'rgb(255, 255, 255)', padding: '10px 18px' },
    }
    const output = formatAnnotationsPrompt('', [annotation])
    expect(output).toContain('- React: `App > Card > SaveButton`')
    expect(output).toContain('- Styles: `color: rgb(255, 255, 255); padding: 10px 18px`')
  })

  it('formats region and point annotations with their metadata', () => {
    const region: Annotation = {
      id: 2,
      panelId: 'panel-1',
      kind: 'region',
      selector: 'region (200×120 at 10,20)',
      rect: { x: 10, y: 20, width: 200, height: 120 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 960, height: 720 },
      timestamp: 1700000000000,
      comment: 'Align these buttons',
      snapshot: 'data:image/png;base64,AAAA',
      elements: ['button#save', 'button#cancel'],
    }
    const point: Annotation = {
      id: 3,
      panelId: 'panel-1',
      kind: 'point',
      selector: 'point (70,120)',
      rect: { x: 70, y: 120, width: 0, height: 0 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 960, height: 720 },
      timestamp: 1700000000000,
      comment: 'Add an icon here',
      snapshot: 'data:image/png;base64,AAAA',
      hintSelector: 'h1#heading',
    }
    const output = formatAnnotationsPrompt('', [region, point])
    expect(output).toContain('#2 [region] `region (200×120 at 10,20)` — "Align these buttons"')
    expect(output).toContain('- Elements: `button#save`, `button#cancel`')
    expect(output).toContain('#3 [point] `point (70,120)` — "Add an icon here"')
    expect(output).toContain('- Hint: `h1#heading`')
  })

  it('includes source file:line in the annotation header and parses it back', () => {
    const annotation: Annotation = {
      id: 4,
      panelId: 'panel-1',
      kind: 'element',
      selector: 'button#save',
      outerHtml: '<button id="save">Save</button>',
      rect: { x: 20, y: 40, width: 120, height: 40 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 960, height: 720 },
      timestamp: 1700000000000,
      comment: 'Fix hover contrast',
      snapshot: 'data:image/png;base64,AAAA',
      source: 'src/App.tsx:42',
    }
    const output = formatAnnotationsPrompt('Please fix it.', [annotation])
    expect(output).toContain('#4 [element] `button#save` — src/App.tsx:42 — "Fix hover contrast"')
    expect(parseAnnotationsPrompt(output)).toEqual({
      annotations: [
        { id: 4, kind: 'element', selector: 'button#save', source: 'src/App.tsx:42', comment: 'Fix hover contrast' },
      ],
      prompt: 'Please fix it.',
    })
  })

  it('does not mis-parse a comment containing em-dash and quote when source is absent', () => {
    const text = [
      '## Annotations (1)',
      '',
      '#1 [element] `button#save` — "Match the label — "Save" exactly"',
      '- Page: http://127.0.0.1:4173/ (960×720)',
    ].join('\n')
    expect(parseAnnotationsPrompt(text)).toEqual({
      annotations: [{ id: 1, kind: 'element', selector: 'button#save', comment: 'Match the label — "Save" exactly' }],
      prompt: '',
    })
  })
})

describe('resolveAnnotationTarget', () => {
  it('prefers explicit target when still open, else focused, else first panel', () => {
    expect(resolveAnnotationTarget('panel-2', 'panel-1', ['panel-1', 'panel-2'])).toBe('panel-2')
    expect(resolveAnnotationTarget(null, 'panel-2', ['panel-1', 'panel-2'])).toBe('panel-2')
    expect(resolveAnnotationTarget('panel-closed', 'panel-2', ['panel-1', 'panel-2'])).toBe('panel-2')
    expect(resolveAnnotationTarget('panel-closed', 'panel-gone', ['panel-1', 'panel-2'])).toBe('panel-1')
    expect(resolveAnnotationTarget(null, null, [])).toBeNull()
  })
})

describe('planAnnotationImages', () => {
  function makeAnnotation(overrides: Partial<Annotation> & { id: number; snapshot: string }): Annotation {
    const { id, snapshot, ...rest } = overrides
    return {
      id,
      panelId: 'panel-1',
      kind: 'element',
      selector: `button#b${id}`,
      outerHtml: `<button id="b${id}"></button>`,
      rect: { x: 10, y: 10, width: 80, height: 32 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 1000, height: 800 },
      timestamp: 1700000000000,
      comment: `note ${id}`,
      snapshot,
      ...rest,
    } as Annotation
  }

  it('deduplicates snapshots to one per distinct screen and includes small-region crops', () => {
    const plan = planAnnotationImages([
      makeAnnotation({ id: 1, snapshot: 'snap-a' }),
      makeAnnotation({
        id: 2,
        snapshot: 'snap-a',
        kind: 'region',
        rect: { x: 20, y: 20, width: 120, height: 80 },
      }),
      makeAnnotation({ id: 3, snapshot: 'snap-b' }),
    ])
    expect(plan.snapshotGroups.map((g) => g.snapshot)).toEqual(['snap-a', 'snap-b'])
    expect(plan.snapshotGroups[0]!.annotations.map((a) => a.id)).toEqual([1, 2])
    expect(plan.cropAnnotations.map((a) => a.id)).toEqual([2])
  })

  it('never exceeds 6 total images even with many distinct screens and small regions', () => {
    const manyScreens = Array.from({ length: 8 }, (_, i) =>
      makeAnnotation({
        id: i + 1,
        snapshot: `snap-${i + 1}`,
        kind: 'region',
        rect: { x: 0, y: 0, width: 100, height: 100 },
      }),
    )
    const screenPlan = planAnnotationImages(manyScreens)
    expect(screenPlan.snapshotGroups).toHaveLength(6)
    expect(screenPlan.cropAnnotations).toHaveLength(0)

    const manyCrops = Array.from({ length: 8 }, (_, i) =>
      makeAnnotation({
        id: i + 1,
        snapshot: 'snap-1',
        kind: 'region',
        rect: { x: 0, y: 0, width: 100, height: 100 },
      }),
    )
    const cropPlan = planAnnotationImages(manyCrops)
    expect(cropPlan.snapshotGroups).toHaveLength(1)
    expect(cropPlan.cropAnnotations).toHaveLength(5)
    expect(cropPlan.snapshotGroups.length + cropPlan.cropAnnotations.length).toBe(6)
  })
})

describe('annotation pin lifecycle', () => {
  function makeAnnotation(id: number, overrides: Partial<Annotation> = {}): Annotation {
    return {
      id,
      panelId: 'panel-1',
      kind: 'element',
      selector: `button#b${id}`,
      outerHtml: `<button id="b${id}"></button>`,
      rect: { x: 10, y: 20, width: 80, height: 32 },
      url: 'http://127.0.0.1:4173/',
      viewport: { width: 1000, height: 800 },
      timestamp: 1700000000000,
      comment: `note ${id}`,
      snapshot: 'data:image/png;base64,AAAA',
      ...overrides,
    } as Annotation
  }

  it('computes the next annotation id above existing annotations', () => {
    expect(nextAnnotationIdFor([])).toBe(1)
    expect(nextAnnotationIdFor([makeAnnotation(2), makeAnnotation(7), makeAnnotation(4)])).toBe(8)
  })

  it('marks only the targeted unsent annotations as sent without dropping others', () => {
    const list = [
      makeAnnotation(1, { panelId: 'panel-1', status: 'unsent' }),
      makeAnnotation(2, { panelId: 'panel-2', status: 'unsent' }),
      makeAnnotation(3, { panelId: 'panel-1', status: 'sent' }),
    ]
    const updated = markAnnotationsSent(list, [1])
    expect(updated.map((a) => ({ id: a.id, status: a.status }))).toEqual([
      { id: 1, status: 'sent' },
      { id: 2, status: 'unsent' },
      { id: 3, status: 'sent' },
    ])
  })

  it('resolves one sent annotation or all sent annotations while keeping unsent ones', () => {
    const list = [
      makeAnnotation(1, { status: 'sent' }),
      makeAnnotation(2, { status: 'unsent' }),
      makeAnnotation(3, { status: 'sent' }),
    ]
    expect(resolveAnnotation(list, 1).map((a) => a.id)).toEqual([2, 3])
    expect(resolveAllAnnotations(list, 'panel-1').map((a) => a.id)).toEqual([2])
    expect(resolveAllAnnotations(list, 'panel-2').map((a) => a.id)).toEqual([1, 2, 3])
  })

  it('re-attaches element pins to a found rect or marks them Detached at their last position', () => {
    const lastRect = { x: 40, y: 80, width: 100, height: 32 }
    const elementPin = { id: 1, kind: 'element' as const, selector: 'button#save', rect: lastRect, url: 'http://x/', comment: 'fix' }
    expect(reconcilePinAttachment(elementPin, { x: 55.4, y: 92.6, width: 100, height: 32 })).toEqual({
      x: 55,
      y: 93,
      detached: false,
    })
    expect(reconcilePinAttachment(elementPin, null)).toEqual({ x: 40, y: 80, detached: true })
    expect(reconcilePinAttachment(elementPin, { x: 10, y: 10, width: 0, height: 0 })).toEqual({ x: 40, y: 80, detached: true })

    const regionPin = { id: 2, kind: 'region' as const, selector: 'region', rect: lastRect, url: 'http://x/', comment: 'drag' }
    expect(reconcilePinAttachment(regionPin, null)).toEqual({ x: 40, y: 80, detached: false })
  })
})

describe('Canvas annotations (frame kind and cross-Frame clamping)', () => {
  const frameTree = (): FrozenTree => ({
    url: 'harness-canvas://frame/home.html?v=1',
    viewport: { width: 390, height: 800 },
    nodes: [
      { id: 1, parentId: null, tag: 'main', selector: 'main.card', outerHtml: '<main class="card"></main>', rect: { x: 0, y: 0, width: 390, height: 800 }, depth: 0, order: 0 },
      { id: 2, parentId: 1, tag: 'button', selector: '[data-id="btn-1"]', dataId: 'btn-1', outerHtml: '<button data-id="btn-1">Continue</button>', rect: { x: 24, y: 120, width: 342, height: 44 }, depth: 1, order: 1 },
    ],
  })

  it('resolves a whole-Frame gesture to frame kind covering the viewport', () => {
    const result = resolveGesture(frameTree(), { type: 'frame', frame: 'design/home.html' })
    expect(result).toEqual({
      kind: 'frame',
      selector: 'design/home.html',
      rect: { x: 0, y: 0, width: 390, height: 800 },
    })
  })

  it('clamps drag regions to the Frame viewport so regions cannot span Frames', () => {
    const result = resolveGesture(frameTree(), {
      type: 'drag',
      start: { x: -40, y: 100 },
      end: { x: 520, y: 920 },
    })
    expect(result.kind).toBe('region')
    expect(result.rect).toEqual({ x: 0, y: 100, width: 390, height: 700 })
    expect(result.selector).toBe('region (390×700 at 0,100)')
    expect(result.elements).toEqual(['[data-id="btn-1"]'])
  })

  it('formats and parses whole-Frame and Canvas element annotations with Frame as source', () => {
    const frameAnnotation: Annotation = {
      id: 1,
      panelId: 'panel-1',
      kind: 'frame',
      frame: 'design/home.html',
      selector: 'design/home.html',
      rect: { x: 0, y: 0, width: 390, height: 800 },
      url: 'harness-canvas://frame/home.html?v=1',
      viewport: { width: 390, height: 800 },
      timestamp: 1700000000000,
      comment: 'Increase vertical rhythm',
      snapshot: 'data:image/png;base64,AAAA',
    }
    const elementAnnotation: Annotation = {
      id: 2,
      panelId: 'panel-1',
      kind: 'element',
      frame: 'design/home.html',
      dataId: 'btn-1',
      selector: '[data-id="btn-1"]',
      outerHtml: '<button data-id="btn-1">Continue</button>',
      rect: { x: 24, y: 120, width: 342, height: 44 },
      url: 'harness-canvas://frame/home.html?v=1',
      viewport: { width: 390, height: 800 },
      timestamp: 1700000000001,
      comment: 'Make button primary',
      snapshot: 'data:image/png;base64,AAAA',
    }
    const output = formatAnnotationsPrompt('', [frameAnnotation, elementAnnotation])
    expect(output).toContain('#1 [frame] `design/home.html` — "Increase vertical rhythm"')
    expect(output).toContain('#2 [element] `[data-id="btn-1"]` — design/home.html — "Make button primary"')
    const parsed = parseAnnotationsPrompt(output)
    expect(parsed.annotations).toEqual([
      { id: 1, kind: 'frame', selector: 'design/home.html', comment: 'Increase vertical rhythm' },
      { id: 2, kind: 'element', selector: '[data-id="btn-1"]', source: 'design/home.html', comment: 'Make button primary' },
    ])
  })
})

describe('reconcileCanvasPin / reconcileCanvasPins', () => {
  const sampleTree = (): FrozenTree => ({
    url: 'harness-canvas://frame/mobile-login.html?v=2',
    viewport: { width: 390, height: 700 },
    nodes: [
      { id: 1, parentId: null, tag: 'h1', selector: 'h1.title', dataId: 'el-aaa', outerHtml: '<h1 data-id="el-aaa">Sign in</h1>', rect: { x: 32.4, y: 88.6, width: 200, height: 36 }, depth: 1, order: 0 },
      { id: 2, parentId: null, tag: 'h1', selector: '[data-id="el-bbb"]', dataId: 'el-bbb', outerHtml: '<h1 data-id="el-bbb">Other</h1>', rect: { x: 100, y: 300, width: 120, height: 32 }, depth: 1, order: 1 },
      { id: 3, parentId: null, tag: 'button', selector: 'button.submit', outerHtml: '<button class="submit">Go</button>', rect: { x: 24, y: 210, width: 342, height: 44 }, depth: 1, order: 2 },
    ],
  })

  it('re-attaches an element pin to its moved data-id node and ignores unrelated nodes', () => {
    const pin = {
      id: 1,
      kind: 'element' as const,
      selector: '[data-id="el-aaa"]',
      dataId: 'el-aaa',
      rect: { x: 20, y: 40, width: 180, height: 32 },
    }
    expect(reconcileCanvasPin(pin, sampleTree())).toEqual({ x: 32, y: 89, detached: false })
  })

  it('marks an element pin Detached when its data-id disappears even if another node shares the selector', () => {
    const pin = {
      id: 2,
      kind: 'element' as const,
      selector: 'h1.title',
      dataId: 'el-missing',
      rect: { x: 24, y: 64, width: 180, height: 32 },
    }
    expect(reconcileCanvasPin(pin, sampleTree())).toEqual({ x: 24, y: 64, detached: true })
  })

  it('falls back to selector matching when dataId is absent', () => {
    const pin = {
      id: 3,
      kind: 'element' as const,
      selector: 'button.submit',
      rect: { x: 10, y: 10, width: 100, height: 30 },
    }
    expect(reconcileCanvasPin(pin, sampleTree())).toEqual({ x: 24, y: 210, detached: false })
  })

  it('keeps region, point, and frame pins attached (offsetting frame origin inside the frame)', () => {
    const list = [
      { id: 4, kind: 'region' as const, selector: 'region', rect: { x: 40, y: 80, width: 120, height: 60 } },
      { id: 5, kind: 'point' as const, selector: 'point', rect: { x: 120, y: 200, width: 0, height: 0 } },
      { id: 6, kind: 'frame' as const, selector: 'design/mobile-login.html', rect: { x: 0, y: 0, width: 390, height: 700 } },
    ]
    expect(reconcileCanvasPins(list, sampleTree())).toEqual([
      { id: 4, x: 40, y: 80, detached: false },
      { id: 5, x: 120, y: 200, detached: false },
      { id: 6, x: 16, y: 16, detached: false },
    ])
  })
})
