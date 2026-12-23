import { describe, expect, it } from 'vitest'
import {
  ANNOTATE_HOST_ID,
  buildAnnotateOverlayScript,
  buildSetAnnotateVisibleScript,
  buildUpdateAnnotatePinsScript,
  REMOVE_ANNOTATE_OVERLAY_SCRIPT,
} from './annotate-overlay'

describe('annotate-overlay scripts', () => {
  it('embeds the session token, host id, and initial pins safely as JSON', () => {
    const script = buildAnnotateOverlayScript('__TOKEN__:', [
      {
        id: 1,
        selector: 'button#save',
        rect: { x: 10, y: 20, width: 80, height: 32 },
        url: 'http://127.0.0.1:4173/',
        comment: 'Quote "test" </script>',
      },
    ])
    expect(script).toContain(JSON.stringify(ANNOTATE_HOST_ID))
    expect(script).toContain(JSON.stringify('__TOKEN__:'))
    expect(script).toContain(JSON.stringify('button#save'))
    expect(script).toContain(JSON.stringify('Quote "test" </script>'))
    expect(script).toContain('attachShadow')
    expect(script).toContain('elementsFromPoint')
    expect(script).toContain('querySelector')
    expect(script).toContain('__reactFiber$')
    expect(script).toContain('_debugStack')
    expect(script).toContain('_debugSource')
    expect(script).toContain('getComputedStyle')
    expect(script).toContain('pointerdown')
    expect(script).toContain('wheel')
    expect(script).toContain('data-status="sent"')
    expect(script).toContain('data-detached="true"')
    expect(script).toContain('reconcilePinAttachment')
  })

  it('builds pin update, visibility toggle, and removal scripts', () => {
    expect(buildUpdateAnnotatePinsScript([])).toBe('window.__harnessAnnotateSetPins?.([])')
    expect(buildSetAnnotateVisibleScript(false)).toBe('window.__harnessAnnotateSetVisible?.(false)')
    expect(buildSetAnnotateVisibleScript(true)).toBe('window.__harnessAnnotateSetVisible?.(true)')
    expect(REMOVE_ANNOTATE_OVERLAY_SCRIPT).toContain('__harnessAnnotateCleanup')
    expect(REMOVE_ANNOTATE_OVERLAY_SCRIPT).toContain(JSON.stringify(ANNOTATE_HOST_ID))
  })
})
