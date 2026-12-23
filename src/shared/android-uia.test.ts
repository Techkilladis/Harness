import { describe, expect, it } from 'vitest'
import FIXTURE_XML from '../../test/fixtures/android/uiautomator-fixture.xml?raw'
import {
  formatAndroidOuterHtml,
  formatAndroidSelector,
  hitTestAndroidUiTree,
  parseAndroidBounds,
  parseUiAutomatorXml,
  resolveAndroidGesture,
} from './android-uia'

describe('parseAndroidBounds', () => {
  it('parses [x1,y1][x2,y2] into a Rect', () => {
    expect(parseAndroidBounds('[96,540][984,680]')).toEqual({
      x: 96,
      y: 540,
      width: 888,
      height: 140,
    })
  })

  it('rejects malformed or inverted bounds', () => {
    expect(parseAndroidBounds('')).toBeNull()
    expect(parseAndroidBounds('[100,100][50,200]')).toBeNull()
    expect(parseAndroidBounds('invalid')).toBeNull()
  })
})

describe('parseUiAutomatorXml', () => {
  it('parses hierarchy nodes with resource-id, class, text, bounds, depth, and parentId', () => {
    const tree = parseUiAutomatorXml(FIXTURE_XML, 'emulator-5554')
    expect(tree.deviceId).toBe('emulator-5554')
    expect(tree.viewport).toEqual({ width: 1080, height: 2400 })
    expect(tree.nodes.length).toBe(9)

    const title = tree.nodes.find((n) => n.resourceId === 'com.harness.fixture:id/title')
    expect(title).toBeDefined()
    expect(title!.className).toBe('android.widget.TextView')
    expect(title!.text).toBe('Harness Fixture & "Demo"')
    expect(title!.rect).toEqual({ x: 64, y: 180, width: 952, height: 100 })
    expect(title!.depth).toBe(3)

    const submit = tree.nodes.find((n) => n.resourceId === 'com.harness.fixture:id/submit_button')
    const card = tree.nodes.find((n) => n.resourceId === 'com.harness.fixture:id/card')
    expect(submit!.parentId).toBe(card!.id)
  })

  it('returns an empty tree when XML has no hierarchy nodes', () => {
    const tree = parseUiAutomatorXml('ERROR: could not get idle state.')
    expect(tree.nodes).toEqual([])
    expect(tree.viewport).toEqual({ width: 0, height: 0 })
  })
})

describe('formatAndroidSelector & formatAndroidOuterHtml', () => {
  it('prefers short resource-id, then text, then short class', () => {
    expect(
      formatAndroidSelector({
        resourceId: 'com.harness.fixture:id/submit_button',
        className: 'android.widget.Button',
        text: 'Submit',
      }),
    ).toBe('#submit_button')

    expect(
      formatAndroidSelector({
        resourceId: '',
        className: 'android.widget.Button',
        text: 'Cancel',
      }),
    ).toBe('Button[text="Cancel"]')

    expect(
      formatAndroidSelector({
        resourceId: '',
        className: 'android.view.View',
        text: '',
      }),
    ).toBe('View')
  })

  it('includes resource-id, class, text, and bounds in outerHtml', () => {
    const html = formatAndroidOuterHtml({
      resourceId: 'com.harness.fixture:id/submit_button',
      className: 'android.widget.Button',
      text: 'Submit & Go',
      rect: { x: 96, y: 540, width: 888, height: 140 },
    })
    expect(html).toBe(
      '<Button resource-id="com.harness.fixture:id/submit_button" class="android.widget.Button" text="Submit &amp; Go" bounds="[96,540][984,680]" />',
    )
  })
})

describe('a popup over an Android screen', () => {
  const view = (cls: string, id: string, bounds: string, order: number, inner = '', attrs = '') =>
    `<node class="android.${cls}" resource-id="app:id/${id}" text="" bounds="${bounds}" drawing-order="${order}" ${attrs}>${inner}</node>`
  const list = view('widget.FrameLayout', 'a', '[0,0][1000,2000]', 1,
    view('widget.FrameLayout', 'b', '[0,0][1000,2000]', 1,
      view('widget.FrameLayout', 'c', '[0,0][1000,2000]', 1, view('widget.TextView', 'row', '[0,900][1000,1100]', 1))))
  const sheet = view('widget.FrameLayout', 'sheet', '[100,800][900,1300]', 2, view('widget.Button', 'confirm', '[200,950][500,1050]', 1))
  // The sheet comes first in the XML but is drawn last.
  const tree = parseUiAutomatorXml(`<hierarchy>${view('widget.FrameLayout', 'root', '[0,0][1000,2000]', 1, sheet + list)}</hierarchy>`)
  const at = (x: number, y: number) => hitTestAndroidUiTree(tree, x / 1000, y / 2000)?.element.resourceId

  it('picks what is in the popup, not the deeper view behind it', () => {
    expect(at(300, 1000)).toBe('app:id/confirm')
    expect(at(700, 1000)).toBe('app:id/sheet')
    expect(at(50, 1000)).toBe('app:id/row')
  })
})

describe('resolveAndroidGesture & hitTestAndroidUiTree', () => {
  const tree = parseUiAutomatorXml(FIXTURE_XML, 'emulator-5554')

  it('resolves click to the deepest node and captures resource-id, class, text, bounds', () => {
    const resolved = resolveAndroidGesture(tree, { type: 'click', point: { x: 300, y: 600 } })
    expect(resolved.kind).toBe('element')
    expect(resolved.selector).toBe('#submit_button')
    expect(resolved.rect).toEqual({ x: 96, y: 540, width: 888, height: 140 })
    expect(resolved.element?.resourceId).toBe('com.harness.fixture:id/submit_button')
    expect(resolved.element?.className).toBe('android.widget.Button')
    expect(resolved.element?.text).toBe('Submit')
    expect(resolved.element?.rect).toEqual({ x: 96, y: 540, width: 888, height: 140 })
    expect(resolved.element?.ancestorPath.map((a) => a.resourceId)).toEqual([
      '',
      'android:id/content',
      'com.harness.fixture:id/root_container',
      'com.harness.fixture:id/card',
    ])
  })

  it('supports Alt+scroll stepping up to parent container', () => {
    const resolved = resolveAndroidGesture(tree, {
      type: 'click',
      point: { x: 300, y: 600 },
      altScrollSteps: 1,
    })
    expect(resolved.kind).toBe('element')
    expect(resolved.selector).toBe('#card')
    expect(resolved.element?.className).toBe('android.view.ViewGroup')
  })

  it('supports region drag, point hint, and fallback region outside nodes', () => {
    const region = resolveAndroidGesture(tree, {
      type: 'drag',
      start: { x: 40, y: 310 },
      end: { x: 1040, y: 770 },
    })
    expect(region.kind).toBe('region')
    expect(region.elements).toEqual(['#card'])

    const point = resolveAndroidGesture(tree, {
      type: 'point',
      point: { x: 200, y: 880 },
    })
    expect(point.kind).toBe('point')
    expect(point.hintSelector).toBe('Button[text="Cancel"]')

    const empty = resolveAndroidGesture(parseUiAutomatorXml(''), {
      type: 'click',
      point: { x: 50, y: 50 },
    })
    expect(empty.kind).toBe('region')
  })

  it('hit-tests normalized coordinates and returns walkable ancestors', () => {
    // Submit button spans x:[96..984] / 1080 (~0.09..0.91), y:[540..680] / 2400 (~0.225..0.283)
    const hit = hitTestAndroidUiTree(tree, 0.5, 0.25)
    expect(hit).not.toBeNull()
    expect(hit!.selector).toBe('#submit_button')
    expect(hit!.outerHtml).toContain('resource-id="com.harness.fixture:id/submit_button"')
    expect(hit!.outerHtml).toContain('class="android.widget.Button"')
    expect(hit!.outerHtml).toContain('text="Submit"')
    expect(hit!.outerHtml).toContain('bounds="[96,540][984,680]"')
    expect(hit!.normalizedRect.x).toBeCloseTo(96 / 1080, 4)
    expect(hit!.normalizedRect.y).toBeCloseTo(540 / 2400, 4)
    expect(hit!.normalizedRect.width).toBeCloseTo(888 / 1080, 4)
    expect(hit!.normalizedRect.height).toBeCloseTo(140 / 2400, 4)
    expect(hit!.ancestors).toBeDefined()
    expect(hit!.ancestors!.at(-1)?.selector).toBe('#submit_button')
    expect(hit!.ancestors!.at(-2)?.selector).toBe('#card')
  })

  it('returns null when tree is empty', () => {
    expect(hitTestAndroidUiTree(parseUiAutomatorXml(''), 0.5, 0.5)).toBeNull()
  })
})
