import { describe, expect, it } from 'vitest'
import { applyAgentEvent, applyLoggedEvent, markDiffReviewed, newPanel, replaySession, subagentStatusLine, type PanelState } from './chat'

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

describe('a prompt with images', () => {
  it('replays from the Event Log with its images', () => {
    const images = [{ name: 'shot.png', mimeType: 'image/png' as const, data: 'AAAA' }]
    const panel = applyLoggedEvent(newPanel('panel-1', 'claude'), { type: 'user-prompt', id: 'user-0', text: 'what is this?', images })
    expect(panel.items).toEqual([{ kind: 'user', id: 'user-0', text: 'what is this?', images }])
  })

  it('replays a prompt logged without images as plain text', () => {
    const panel = applyLoggedEvent(newPanel('panel-1', 'claude'), { type: 'user-prompt', id: 'user-0', text: 'hi' })
    expect(panel.items).toEqual([{ kind: 'user', id: 'user-0', text: 'hi' }])
  })
})

describe('a failed turn', () => {
  it('holds pending prompts until a turn succeeds', () => {
    const failed = applyAgentEvent(streamingPanel(), { type: 'turn-ended', outcome: 'error', error: 'Claude Code stopped.' })
    expect(failed.queueHeld).toBe(true)

    const recovered = applyAgentEvent(applyAgentEvent(failed, { type: 'turn-started' }), { type: 'turn-ended', outcome: 'success' })
    expect(recovered.queueHeld).toBe(false)
  })

  it('offers Reconnect when it failed because the Agent is not signed in', () => {
    const failed = applyAgentEvent(streamingPanel(), {
      type: 'turn-ended',
      outcome: 'error',
      error: 'Claude Code is not signed in.',
      needsSignIn: true,
    })
    expect(failed.items.at(-1)).toEqual({ kind: 'error', id: 'error-1', text: 'Claude Code is not signed in.', needsSignIn: true })
  })

  it('shows any other failure without Reconnect', () => {
    const failed = applyAgentEvent(streamingPanel(), { type: 'turn-ended', outcome: 'error', error: 'Claude Code stopped.' })
    expect(failed.items.at(-1)).toEqual({ kind: 'error', id: 'error-1', text: 'Claude Code stopped.' })
  })
})

describe('a Subagent', () => {
  function spawned(): PanelState {
    let panel = applyAgentEvent(newPanel('panel-1', 'claude'), { type: 'turn-started' })
    panel = applyAgentEvent(panel, { type: 'tool-call-started', toolCallId: 'agent-1', toolName: 'Agent', kind: 'other', detail: 'Write note', input: {} })
    panel = applyAgentEvent(panel, { type: 'subagent-started', subagentId: 'sub-1', toolCallId: 'agent-1', name: 'Write note' })
    return applyAgentEvent(panel, {
      type: 'tool-call-started',
      toolCallId: 'write-1',
      subagentId: 'sub-1',
      toolName: 'Write',
      kind: 'edit',
      detail: 'note.txt',
      input: {},
    })
  }
  const parentCall = (panel: PanelState) => {
    const group = panel.items.find((item) => item.kind === 'tools')
    return group?.kind === 'tools' ? group.calls.find((call) => call.id === 'agent-1') : undefined
  }

  it('nests inside the tool call that spawned it, with its own tool calls inside it', () => {
    const panel = spawned()
    expect(panel.items).toHaveLength(1)
    const subagent = parentCall(panel)?.subagent
    expect(subagent).toMatchObject({ id: 'sub-1', name: 'Write note', status: 'running' })
    expect(subagent?.items).toEqual([
      { kind: 'tools', id: 'tools-write-1', calls: [{ id: 'write-1', toolName: 'Write', kind: 'edit', detail: 'note.txt', status: 'running' }] },
    ])
  })

  it("names the Subagent on its permission request, and the status line says it's waiting", () => {
    const panel = applyAgentEvent(spawned(), {
      type: 'permission-requested',
      requestId: 'write-1',
      toolCallId: 'write-1',
      subagentId: 'sub-1',
      toolName: 'Write',
      detail: 'note.txt',
      input: {},
    })
    expect(panel.permissions).toEqual([{ requestId: 'write-1', toolName: 'Write', detail: 'note.txt', subagentId: 'sub-1', subagentName: 'Write note' }])
    expect(subagentStatusLine(parentCall(panel)!.subagent!, panel)).toBe('Waiting for approval')
  })

  it('shows its latest activity live, then Done', () => {
    let panel = spawned()
    expect(subagentStatusLine(parentCall(panel)!.subagent!, panel)).toBe('Write note.txt')

    panel = applyAgentEvent(panel, { type: 'tool-call-completed', toolCallId: 'write-1', output: 'ok', isError: false })
    panel = applyAgentEvent(panel, { type: 'message-completed', messageId: 'm-sub', text: 'Created note.txt.\nAll good.', subagentId: 'sub-1' })
    const subagent = parentCall(panel)!.subagent!
    expect(subagent.items[0]).toMatchObject({ kind: 'tools', calls: [{ id: 'write-1', status: 'done', output: 'ok' }] })
    expect(subagentStatusLine(subagent, panel)).toBe('Created note.txt.')

    panel = applyAgentEvent(panel, { type: 'subagent-ended', subagentId: 'sub-1', outcome: 'success' })
    expect(subagentStatusLine(parentCall(panel)!.subagent!, panel)).toBe('Done')
  })

  it('shows as stopped if the turn ends before it does', () => {
    const panel = applyAgentEvent(spawned(), { type: 'turn-ended', outcome: 'interrupted' })
    expect(subagentStatusLine(parentCall(panel)!.subagent!, panel)).toBe('Stopped')

    const nextTurn = applyAgentEvent(panel, { type: 'turn-started' })
    expect(subagentStatusLine(parentCall(nextTurn)!.subagent!, nextTurn), 'and stays stopped in later turns').toBe('Stopped')
  })
})

describe('usage limits', () => {
  it('shows an inline notice when the Agent nears, then hits, its limit, and keeps the latest level', () => {
    let panel = applyAgentEvent(newPanel('panel-1', 'claude'), { type: 'usage-limit', level: 'near', resetsAt: 5000 })
    expect(panel.usage).toEqual({ level: 'near', resetsAt: 5000 })
    panel = applyAgentEvent(panel, { type: 'usage-limit', level: 'hit', resetsAt: 5000 })
    expect(panel.items).toEqual([
      { kind: 'usage', id: 'usage-0', level: 'near', resetsAt: 5000 },
      { kind: 'usage', id: 'usage-1', level: 'hit', resetsAt: 5000 },
    ])
    expect(panel.usage).toEqual({ level: 'hit', resetsAt: 5000 })
  })

  it('clears once the limit resets, without a notice', () => {
    let panel = applyAgentEvent(newPanel('panel-1', 'codex'), { type: 'usage-limit', level: 'hit' })
    panel = applyAgentEvent({ ...panel, usageDismissed: true }, { type: 'usage-limit', level: 'ok' })
    expect(panel.usage).toEqual({ level: 'ok' })
    expect(panel.items).toHaveLength(1)
  })

  it('brings a dismissed Tray card back when the level changes', () => {
    let panel = applyAgentEvent(newPanel('panel-1', 'claude'), { type: 'usage-limit', level: 'near' })
    panel = applyAgentEvent({ ...panel, usageDismissed: true }, { type: 'usage-limit', level: 'hit' })
    expect(panel.usageDismissed).toBe(false)
  })
})

describe('turn diffs', () => {
  const diff = { type: 'turn-diff' as const, id: 'diff-turn-1', source: 'tools' as const, files: [] }

  it('arrive unreviewed', () => {
    expect(applyLoggedEvent(newPanel('panel-1', 'claude'), diff).items).toEqual([
      { kind: 'diff', id: 'diff-turn-1', source: 'tools', files: [], reviewed: false },
    ])
  })

  it('count as reviewed once opened', () => {
    const panel = markDiffReviewed(applyLoggedEvent(newPanel('panel-1', 'claude'), diff), 'diff-turn-1')
    expect(panel.items[0]).toMatchObject({ kind: 'diff', reviewed: true })
  })
})

describe('a replayed Session', () => {
  it('shows its history, but its old diffs and usage reports raise no badges or Tray cards', () => {
    const panel = replaySession(newPanel('panel-1', 'claude'), [
      { type: 'usage-limit', level: 'hit', resetsAt: 5000 },
      { type: 'turn-diff', id: 'diff-turn-1', source: 'tools', files: [] },
    ])
    expect(panel.items.map((item) => item.kind)).toEqual(['usage', 'diff'])
    expect(panel.items[1]).toMatchObject({ reviewed: true })
    expect(panel.usage).toEqual({ level: 'ok' })
  })

  it('deduplicates repeated user and diff IDs from older resumed logs', () => {
    const panel = replaySession(newPanel('panel-1', 'antigravity'), [
      { type: 'user-prompt', id: 'user-0', text: 'first' },
      { type: 'turn-diff', id: 'diff-turn-1', source: 'tools', files: [] },
      { type: 'user-prompt', id: 'user-0', text: 'second' },
      { type: 'turn-diff', id: 'diff-turn-1', source: 'tools', files: [] },
    ])
    const ids = panel.items.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('replays recording-batch events as recordings chat items with unique IDs', () => {
    const pack = {
      id: 'cap-1',
      dir: 'C:\\captures\\cap-1',
      durationSec: 4.5,
      keyframes: [{ filename: 'keyframe-01.png', path: 'C:\\captures\\cap-1\\keyframe-01.png', timeSec: 0, reason: 'first' as const }],
      transcript: [{ startSec: 0, endSec: 2, text: 'hello world' }],
      events: [],
      contextMd: '# Recording Context Pack\n',
      contextMdPath: 'C:\\captures\\cap-1\\context.md',
      createdAt: 1000,
    }
    const panel = replaySession(newPanel('panel-1', 'claude'), [
      { type: 'recording-batch', id: 'recordings-0', recordings: [pack] },
      { type: 'user-prompt', id: 'user-0', text: 'Check this recording' },
      { type: 'recording-batch', id: 'recordings-0', recordings: [pack] },
    ])
    expect(panel.items.map((item) => item.kind)).toEqual(['recordings', 'user', 'recordings'])
    expect(panel.items[0]).toEqual({ kind: 'recordings', id: 'recordings-0', recordings: [pack] })
    const ids = panel.items.map((item) => item.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('a turn refused at the usage limit', () => {
  it('shows only the usage notice, not a second error, and holds pending prompts', () => {
    let panel = applyAgentEvent(newPanel('panel-1', 'claude'), { type: 'turn-started' })
    panel = applyAgentEvent(panel, { type: 'usage-limit', level: 'hit', resetsAt: 5000 })
    panel = applyAgentEvent(panel, { type: 'turn-ended', outcome: 'error', error: 'Claude Code has hit its usage limit.', usageLimit: true })
    expect(panel.items.map((item) => item.kind)).toEqual(['usage'])
    expect(panel.queueHeld).toBe(true)
    expect(panel.working).toBe(false)
  })
})
