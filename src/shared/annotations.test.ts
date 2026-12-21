import { describe, expect, it } from 'vitest'
import {
  formatAnnotationsPrompt,
  parseAnnotationsPrompt,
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
