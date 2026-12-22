import { describe, expect, it } from 'vitest'
import wpfFixtureJson from '../../test/fixtures/uia/wpf-fixture.json'
import { formatAnnotationsPrompt, parseAnnotationsPrompt, resolveGesture } from './annotations'
import {
  formatUiaAncestorPath,
  formatUiaOuterHtml,
  formatUiaSelector,
  resolveUiaGesture,
  uiaElementToHit,
  uiaTreeToFrozenTree,
  type UiaTree,
} from './uia'

const wpfFixture = wpfFixtureJson as UiaTree

describe('UIA target resolution against recorded UIA JSON', () => {
  it('captures AutomationId, ControlType, Name, and ancestor path on click', () => {
    // Point inside IncrementButton (x: 24..120, y: 120..156)
    const target = resolveUiaGesture(wpfFixture, { type: 'click', point: { x: 60, y: 135 } })

    expect(target.kind).toBe('element')
    expect(target.selector).toBe('#IncrementButton')
    expect(target.element).toMatchObject({
      automationId: 'IncrementButton',
      controlType: 'Button',
      name: 'Increment',
    })
    expect(target.ancestorPath).toBe('Window#MainWindow > Group#RootPanel > Group#ButtonRow > Button#IncrementButton')
  })

  it('passes the shared FrozenTree resolveGesture contract (deepest wins, Alt+scroll, region, miss)', () => {
    const frozen = uiaTreeToFrozenTree(wpfFixture)

    // Deepest element wins over overlapping parent containers
    const hit = resolveGesture(frozen, { type: 'click', point: { x: 160, y: 135 } })
    expect(hit.kind).toBe('element')
    expect(hit.selector).toBe('#CrashButton')
    expect(hit.node?.outerHtml).toBe('<Button AutomationId="CrashButton" Name="Simulate Crash" />')

    // Alt+scroll walks up to parent container
    const parent = resolveGesture(frozen, { type: 'click', point: { x: 160, y: 135 }, altScrollSteps: 1 })
    expect(parent.kind).toBe('element')
    expect(parent.selector).toBe('#ButtonRow')

    // Drag across both buttons collects enclosed element selectors
    const drag = resolveGesture(frozen, { type: 'drag', start: { x: 20, y: 115 }, end: { x: 260, y: 160 } })
    expect(drag.kind).toBe('region')
    expect(drag.elements).toContain('#IncrementButton')
    expect(drag.elements).toContain('#CrashButton')

    // Click outside window bounds falls back to a small region
    const miss = resolveGesture(frozen, { type: 'click', point: { x: 999, y: 999 } })
    expect(miss.kind).toBe('region')
  })

  it('formats selectors, ancestor paths, and annotation prompts cleanly', () => {
    expect(formatUiaSelector({ automationId: '', controlType: 'Button', name: 'Save' })).toBe('Button[name="Save"]')
    expect(formatUiaSelector({ automationId: '', controlType: 'Group', name: '' })).toBe('Group')
    expect(formatUiaOuterHtml({ automationId: 'NoteInput', controlType: 'Edit', name: 'Type & "test"' })).toBe(
      '<Edit AutomationId="NoteInput" Name="Type &amp; &quot;test&quot;" />',
    )
    expect(
      formatUiaAncestorPath(
        [
          { automationId: 'MainWindow', controlType: 'Window', name: 'Harness WPF Fixture' },
          { automationId: '', controlType: 'Group', name: '' },
        ],
        { automationId: 'SaveBtn', controlType: 'Button', name: 'Save' },
      ),
    ).toBe('Window#MainWindow > Group > Button#SaveBtn')

    const hit = uiaElementToHit(
      {
        automationId: 'IncrementButton',
        controlType: 'Button',
        name: 'Increment',
        rect: { x: 124, y: 220, width: 96, height: 36 },
        ancestorPath: [
          { automationId: 'MainWindow', controlType: 'Window', name: 'Harness WPF Fixture' },
          { automationId: 'ButtonRow', controlType: 'Group', name: '' },
        ],
      },
      { x: 100, y: 100, width: 480, height: 360 },
    )
    expect(hit.normalizedRect.x).toBeCloseTo(24 / 480)
    expect(hit.normalizedRect.y).toBeCloseTo(120 / 360)
    expect(hit.uiaPath).toEqual(['Window#MainWindow', 'Group#ButtonRow', 'Button#IncrementButton'])
    expect(hit.ancestors).toBeUndefined()

    const hitWithAncestors = uiaElementToHit(
      {
        automationId: 'IncrementButton',
        controlType: 'Button',
        name: 'Increment',
        rect: { x: 450, y: 400, width: 100, height: 100 },
        ancestorPath: [
          {
            automationId: 'MainWindow',
            controlType: 'Window',
            name: 'Harness WPF Fixture',
            rect: { x: 100, y: 100, width: 480, height: 360 },
          },
          {
            automationId: 'ButtonRow',
            controlType: 'Group',
            name: '',
            rect: { x: 120, y: 200, width: 300, height: 60 },
          },
        ],
      },
      { x: 100, y: 100, width: 480, height: 360 },
    )
    expect(hitWithAncestors.normalizedRect.x + hitWithAncestors.normalizedRect.width).toBeLessThanOrEqual(1)
    expect(hitWithAncestors.normalizedRect.y + hitWithAncestors.normalizedRect.height).toBeLessThanOrEqual(1)
    expect(hitWithAncestors.ancestors).toHaveLength(3)
    expect(hitWithAncestors.ancestors?.map((a) => a.selector)).toEqual([
      '#MainWindow',
      '#ButtonRow',
      '#IncrementButton',
    ])
    expect(hitWithAncestors.ancestors?.[1]?.uiaPath).toEqual(['Window#MainWindow', 'Group#ButtonRow'])

    const prompt = formatAnnotationsPrompt('Make this button larger', [
      {
        id: 1,
        panelId: 'p1',
        kind: 'element',
        selector: hit.selector,
        outerHtml: hit.outerHtml,
        uiaPath: hit.uiaPath,
        rect: { x: 24, y: 120, width: 96, height: 36 },
        url: 'windows://HarnessFixture',
        viewport: { width: 480, height: 360 },
        comment: 'Too small',
        snapshot: 'data:image/png;base64,AA==',
        timestamp: 1,
      },
    ])
    expect(prompt).toContain('- UIA: `Window#MainWindow > Group#ButtonRow > Button#IncrementButton`')
    expect(prompt).toContain('- HTML: `<Button AutomationId="IncrementButton" Name="Increment" />`')
    expect(parseAnnotationsPrompt(prompt)).toEqual({
      annotations: [{ id: 1, kind: 'element', selector: '#IncrementButton', comment: 'Too small' }],
      prompt: 'Make this button larger',
    })
  })
})
