import { describe, expect, it } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentAdapter, AgentEvent, PermissionDecision } from '../../shared/agent'
import { createClaudeAdapter } from './claude-adapter'
import { loadTranscript, replayTranscript, type TranscriptLine } from './replay'

const twoTurnText = loadTranscript('test/fixtures/claude/two-turn-text.jsonl')

function adapterFor(transcript: TranscriptLine[] = twoTurnText): AgentAdapter {
  return createClaudeAdapter({ query: replayTranscript(transcript), claudePath: 'claude.exe' })
}

/** Reads events until the current turn ends, answering each permission request with `answer`. */
async function untilTurnEnds(adapter: AgentAdapter, answer?: PermissionDecision): Promise<AgentEvent[]> {
  const seen: AgentEvent[] = []
  for await (const event of adapter.events) {
    seen.push(event)
    if (event.type === 'permission-requested' && answer) adapter.respondToPermission(event.requestId, answer)
    if (event.type === 'turn-ended') return seen
  }
  return seen
}

describe('Claude AgentAdapter (recorded transcripts)', () => {
  it('streams a reply as text deltas, then the completed message, then ends the turn', async () => {
    const adapter = adapterFor()
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('Reply with exactly this sentence and nothing else: Hello from Harness, streaming works.')

    const events = await untilTurnEnds(adapter)
    const kinds = events.map((e) => e.type).filter((t) => t !== 'session-started')

    expect(kinds).toEqual(['turn-started', 'message-delta', 'message-delta', 'message-completed', 'turn-ended'])
    const deltas = events.flatMap((e) => (e.type === 'message-delta' ? [e.text] : []))
    expect(deltas).toEqual(['Hello from Harness, stre', 'aming works.'])
    expect(events.at(-2)).toMatchObject({ type: 'message-completed', text: 'Hello from Harness, streaming works.' })
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    adapter.close()
  })

  it('keeps one Session across turns, reporting its id once', async () => {
    const adapter = adapterFor()
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('first')
    const first = await untilTurnEnds(adapter)
    await adapter.startTurn('Now reply with exactly: Second turn.')
    const second = await untilTurnEnds(adapter)

    const sessionIds = [...first, ...second].flatMap((e) => (e.type === 'session-started' ? [e.sessionId] : []))
    expect(sessionIds).toEqual(['50ab0c8d-e551-4f0c-ae9d-8d6552026dff'])
    expect(second.map((e) => e.type)).toEqual(['turn-started', 'message-delta', 'message-completed', 'turn-ended'])
    expect(second).toContainEqual(expect.objectContaining({ type: 'message-completed', text: 'Second turn.' }))
    adapter.close()
  })

  it('restarts the CLI on the next turn after it exits, resuming the same Session', async () => {
    const resumed: (string | undefined)[] = []
    let runs = 0
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: (params) => {
        resumed.push(params.options.resume)
        runs += 1
        if (runs === 1) {
          // The first run reports its Session, then the process dies mid-turn.
          const init = twoTurnText.find((m) => m.type === 'system' && m.subtype === 'init')!
          return Object.assign(
            (async function* () {
              for await (const _prompt of params.prompt) {
                yield init
                throw new Error('Claude Code process exited with code 1')
              }
            })(),
            { close() {} },
          )
        }
        return replayTranscript(twoTurnText)(params)
      },
    })
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('first')
    expect((await untilTurnEnds(adapter)).at(-1)).toMatchObject({ type: 'turn-ended', outcome: 'error' })

    await adapter.startTurn('try again')
    const retry = await untilTurnEnds(adapter)
    expect(retry.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(resumed).toEqual([undefined, '50ab0c8d-e551-4f0c-ae9d-8d6552026dff'])
    adapter.close()
  })

  it('tells the user to sign in when Claude Code is not signed in', async () => {
    // Hand-built from the SDK's types: an assistant message flagged authentication_failed, then an error result.
    const notSignedIn = [
      {
        type: 'assistant',
        error: 'authentication_failed',
        message: { id: 'msg_auth', content: [{ type: 'text', text: 'Invalid API key · Please run /login' }] },
        parent_tool_use_id: null,
      },
      { type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key · Please run /login' },
    ] as unknown as SDKMessage[]
    const adapter = adapterFor(notSignedIn)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('hello')

    const events = await untilTurnEnds(adapter)
    expect(events.at(-1)).toEqual({
      type: 'turn-ended',
      outcome: 'error',
      error: 'Claude Code is not signed in. Run `claude auth login` in a terminal, then send your prompt again.',
    })
  })

  it('ends the turn with an error when the CLI cannot run', async () => {
    const adapter = createClaudeAdapter({
      claudePath: 'missing.exe',
      query: () =>
        Object.assign(
          (async function* () {
            throw new Error('Claude Code executable not found at missing.exe')
          })(),
          { close() {} },
        ),
    })
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('hello')

    const events = await untilTurnEnds(adapter)
    expect(events.at(-1)).toEqual({
      type: 'turn-ended',
      outcome: 'error',
      error: 'Claude Code executable not found at missing.exe',
    })
  })
})

describe('Claude AgentAdapter: tool calls and permissions (recorded transcripts)', () => {
  const writeApproved = loadTranscript('test/fixtures/claude/write-approved.jsonl')
  const writeDenied = loadTranscript('test/fixtures/claude/write-denied.jsonl')
  const writeTwice = loadTranscript('test/fixtures/claude/write-twice-approved-for-session.jsonl')
  const prompt = 'Use the Write tool to create a file named note.txt containing the single word hello.'
  const note = 'C:\\project\\note.txt'

  /** Tool-call and permission events only, which is what these tests are about. */
  const toolTraffic = (events: AgentEvent[]) =>
    events.filter((e) => e.type.startsWith('tool-call') || e.type.startsWith('permission'))

  it('asks before running a tool, and runs it once approved', async () => {
    const adapter = adapterFor(writeApproved)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn(prompt)
    const events = await untilTurnEnds(adapter, 'approve')

    const toolCallId = 'toolu_01DJEKFxS7tgTxdvmBA1SA5G'
    expect(toolTraffic(events)).toEqual([
      {
        type: 'tool-call-started',
        toolCallId,
        toolName: 'Write',
        kind: 'edit',
        detail: 'note.txt',
        input: { file_path: note, content: 'hello' },
      },
      expect.objectContaining({ type: 'permission-requested', requestId: toolCallId, toolCallId, toolName: 'Write', detail: 'note.txt' }),
      { type: 'permission-resolved', requestId: toolCallId, decision: 'approve' },
      {
        type: 'tool-call-completed',
        toolCallId,
        isError: false,
        output: `File created successfully at: ${note} (file state is current in your context — no need to Read it back)`,
      },
    ])
    expect(events).toContainEqual(expect.objectContaining({ type: 'message-completed', text: 'done' }))
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    adapter.close()
  })

  it('reports a denied tool call as failed, and the turn carries on', async () => {
    const adapter = adapterFor(writeDenied)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn(prompt)
    const events = await untilTurnEnds(adapter, 'deny')

    const toolCallId = 'toolu_01VN6vByYvNKuKgNkjCR2xCr'
    expect(toolTraffic(events).slice(2)).toEqual([
      { type: 'permission-resolved', requestId: toolCallId, decision: 'deny' },
      { type: 'tool-call-completed', toolCallId, isError: true, output: 'The user denied this tool call.' },
    ])
    expect(events).toContainEqual(expect.objectContaining({ type: 'message-completed', text: expect.stringContaining("didn't create note.txt") }))
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    adapter.close()
  })

  it('stops asking for a tool once it is approved for the Session', async () => {
    const adapter = adapterFor(writeTwice)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('Write a.txt, then b.txt')
    const events = await untilTurnEnds(adapter, 'approve-session')

    expect(events.filter((e) => e.type === 'permission-requested')).toHaveLength(1)
    expect(events.filter((e) => e.type === 'tool-call-completed')).toEqual([
      expect.objectContaining({ isError: false, output: expect.stringContaining('a.txt') }),
      expect.objectContaining({ isError: false, output: expect.stringContaining('b.txt') }),
    ])
    adapter.close()
  })

  it('answers a repeat request for a Session-approved tool itself, without asking again', async () => {
    // Derived from the recording: the CLI asks a second time (as it can when it has no rule to save),
    // so the adapter's own Session approval must answer it.
    const first = writeTwice.find((line) => line.type === 'harness:can_use_tool')!
    const secondResult = writeTwice.findIndex(
      (line) => line.type === 'user' && JSON.stringify(line).includes('toolu_01RrFCLi4gVzGuZ4zdaKYqqA'),
    )
    const askedTwice: TranscriptLine[] = [
      ...writeTwice.slice(0, secondResult),
      { ...first, tool_use_id: 'toolu_01RrFCLi4gVzGuZ4zdaKYqqA', input: { file_path: 'C:\\project\\b.txt', content: 'two' } },
      ...writeTwice.slice(secondResult),
    ]
    const adapter = adapterFor(askedTwice)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('Write a.txt, then b.txt')
    const events = await untilTurnEnds(adapter, 'approve-session')

    expect(events.filter((e) => e.type === 'permission-requested')).toHaveLength(1)
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    adapter.close()
  })

  it('approves a shell command for the Session by its exact command, not every command', async () => {
    const answers: (string | undefined)[] = []
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: ({ prompt, options }) =>
        Object.assign(
          (async function* () {
            for await (const _prompt of prompt) {
              const ask = async (toolUseID: string, command: string) => {
                const answer = await options.canUseTool!('Bash', { command }, {
                  signal: new AbortController().signal,
                  requestId: `req_${toolUseID}`,
                  toolUseID,
                })
                answers.push(answer?.behavior)
              }
              await ask('toolu_1', 'npm test')
              await ask('toolu_2', 'npm test')
              await ask('toolu_3', 'rm -rf build')
              yield { type: 'result', subtype: 'success', is_error: false, result: '' } as unknown as SDKMessage
            }
          })(),
          { close() {} },
        ),
    })
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('run the tests, then clean')
    const asked: string[] = []
    for await (const event of adapter.events) {
      if (event.type === 'permission-requested') {
        asked.push(event.toolCallId)
        adapter.respondToPermission(event.requestId, event.toolCallId === 'toolu_1' ? 'approve-session' : 'deny')
      }
      if (event.type === 'turn-ended') break
    }

    expect(asked).toEqual(['toolu_1', 'toolu_3'])
    expect(answers).toEqual(['allow', 'allow', 'deny'])
    adapter.close()
  })

  it('cancels an open permission request when the CLI stops mid-turn', async () => {
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: ({ prompt, options }) =>
        Object.assign(
          (async function* () {
            for await (const _prompt of prompt) {
              void options.canUseTool!('Write', {}, { signal: new AbortController().signal, requestId: 'req_x', toolUseID: 'toolu_x' })
              await new Promise((resolve) => setTimeout(resolve, 0))
              throw new Error('Claude Code process exited with code 1')
            }
          })(),
          { close() {} },
        ),
    })
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('write something')
    const events = await untilTurnEnds(adapter)

    expect(events.map((e) => e.type)).toEqual([
      'turn-started',
      'permission-requested',
      'permission-resolved',
      'turn-ended',
    ])
    expect(events[2]).toEqual({ type: 'permission-resolved', requestId: 'toolu_x', decision: 'cancelled' })
  })
})
