import { describe, expect, it } from 'vitest'
import { applyAgentEvent, newPanel, type PanelState } from './chat'

function streamingPanel(): PanelState {
  let panel = newPanel('panel-1', 'claude')
  panel = applyAgentEvent(panel, { type: 'turn-started' })
  return applyAgentEvent(panel, { type: 'message-delta', messageId: 'm1', text: 'For more than' })
}

describe('an interrupted turn', () => {
  it('returns the Agent Panel to idle, with the partial reply kept and marked as interrupted', () => {
    const panel = applyAgentEvent({ ...streamingPanel(), interrupting: true }, { type: 'turn-ended', outcome: 'interrupted' })

    expect(panel.working).toBe(false)
    expect(panel.interrupting).toBe(false)
    expect(panel.items).toEqual([
      { kind: 'assistant', id: 'm1', text: 'For more than', streaming: false },
      { kind: 'interrupted', id: 'interrupted-1' },
    ])
  })

  it('lets pending prompts go out, as after a turn that succeeds', () => {
    const panel = applyAgentEvent(streamingPanel(), { type: 'turn-ended', outcome: 'interrupted' })
    expect(panel.queueHeld).toBe(false)
  })

  it('is not shown as an error', () => {
    const panel = applyAgentEvent(streamingPanel(), { type: 'turn-ended', outcome: 'interrupted' })
    expect(panel.items.some((item) => item.kind === 'error')).toBe(false)
  })
})

describe('a failed turn', () => {
  it('holds pending prompts until a turn succeeds', () => {
    const failed = applyAgentEvent(streamingPanel(), { type: 'turn-ended', outcome: 'error', error: 'Claude Code stopped.' })
    expect(failed.queueHeld).toBe(true)

    const recovered = applyAgentEvent(applyAgentEvent(failed, { type: 'turn-started' }), { type: 'turn-ended', outcome: 'success' })
    expect(recovered.queueHeld).toBe(false)
  })
})
