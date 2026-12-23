import { describe, expect, it } from 'vitest'
import { buildRecordingEventsScript, REMOVE_RECORDING_EVENTS_SCRIPT } from './recording-events'

describe('recording-events script', () => {
  it('embeds the session token and registers click/keydown capture listeners with cleanup', () => {
    const script = buildRecordingEventsScript('__HARNESS_REC_TEST__:')
    expect(script).toContain('"__HARNESS_REC_TEST__:"')
    expect(script).toContain("addEventListener('click'")
    expect(script).toContain("addEventListener('keydown'")
    expect(script).toContain('window.__harnessRecordCleanup')
    expect(script).toContain("type === 'password'")
    expect(script).toContain('__harness-annotate-host')
  })

  it('provides a cleanup script that invokes window.__harnessRecordCleanup safely', () => {
    expect(REMOVE_RECORDING_EVENTS_SCRIPT).toContain('window.__harnessRecordCleanup')
  })
})
