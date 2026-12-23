import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentAdapter, AgentEvent } from '../../shared/agent'
import { adapterContract, untilTurnEnds } from '../adapter-contract'
import { createClaudeAdapter } from './claude-adapter'
import { loadTranscript, replayTranscript, type TranscriptLine } from './replay'

const twoTurnText = loadTranscript('test/fixtures/claude/two-turn-text.jsonl')
const writeApproved = loadTranscript('test/fixtures/claude/write-approved.jsonl')
const writeDenied = loadTranscript('test/fixtures/claude/write-denied.jsonl')
const writeTwice = loadTranscript('test/fixtures/claude/write-twice-approved-for-session.jsonl')
const interrupted = loadTranscript('test/fixtures/claude/interrupted.jsonl')
const image = loadTranscript('test/fixtures/claude/image.jsonl')
const subagent = loadTranscript('test/fixtures/claude/subagent.jsonl')
const signedOut = loadTranscript('test/fixtures/claude/signed-out.jsonl')

function adapterFor(transcript: TranscriptLine[] = twoTurnText): AgentAdapter {
  return createClaudeAdapter({ query: replayTranscript(transcript), claudePath: 'claude.exe' })
}

/** A recording with every rate_limit_event's status replaced, as if the account were nearing or at its limit. */
const withRateLimitStatus = (transcript: TranscriptLine[], status: 'allowed_warning' | 'rejected'): TranscriptLine[] =>
  transcript.map((line) =>
    line.type === 'rate_limit_event' ? { ...line, rate_limit_info: { ...line.rate_limit_info, status } } : line,
  )

adapterContract('Claude', {
  cwd: 'C:\\project',
  version: '2.1.300',
  usageLimit: {
    near: () => adapterFor(withRateLimitStatus(twoTurnText, 'allowed_warning')),
    hit: () => adapterFor(withRateLimitStatus(twoTurnText, 'rejected')),
    resetsAt: 1797773400_000,
  },
  twoTurnText: {
    adapter: () => adapterFor(twoTurnText),
    sessionId: '50ab0c8d-e551-4f0c-ae9d-8d6552026dff',
    replies: ['Hello from Harness, streaming works.', 'Second turn.'],
  },
  approved: () => adapterFor(writeApproved),
  denied: () => adapterFor(writeDenied),
  approvedForSession: () => adapterFor(writeTwice),
  interrupted: { adapter: () => adapterFor(interrupted), nextReply: 'ok' },
  image: () => adapterFor(image),
  subagent: { adapter: () => adapterFor(subagent), name: 'Write note' },
  signedOut: () => adapterFor(signedOut),
  refusedAtLimit: () =>
    adapterFor(signedOut.map((line) => JSON.parse(JSON.stringify(line).replace('"error":"authentication_failed"', '"error":"rate_limit"')))),
  listedSessions: {
    adapter: () =>
      createClaudeAdapter({
        query: replayTranscript(twoTurnText),
        claudePath: 'claude.exe',
        listSessions: async () => [
          { sessionId: 'old-1', summary: 'First prompt', lastModified: 1000, fileSize: 10 },
          { sessionId: 'new-2', summary: 'Latest prompt', lastModified: 2000, fileSize: 20 },
        ],
      }),
    expected: [
      { sessionId: 'new-2', name: 'Latest prompt', updatedAt: 2000 },
      { sessionId: 'old-1', name: 'First prompt', updatedAt: 1000 },
    ],
  },
  listedModels: {
    adapter: () =>
      createClaudeAdapter({
        claudePath: 'claude.exe',
        query: (params) =>
          Object.assign(replayTranscript(twoTurnText)(params), {
            supportedModels: async () => [
              {
                value: 'claude-sonnet-4-5',
                displayName: 'Sonnet 4.5',
                description: 'Balanced',
                supportsEffort: true,
                supportedEffortLevels: ['low', 'medium', 'high'],
              },
            ],
          }),
      }),
    expected: [{ id: 'claude-sonnet-4-5', label: 'Sonnet 4.5', efforts: ['low', 'medium', 'high'] }],
  },
  listedCommands: {
    adapter: () => adapterFor(twoTurnText),
    expected: [
      { name: 'doctor', kind: 'command', terminalOnly: true },
      { name: 'color', kind: 'command', terminalOnly: true },
      { name: 'focus', kind: 'command', terminalOnly: true },
      { name: 'reload-plugins', kind: 'command', terminalOnly: true },
    ],
  },
})

describe('Claude AgentAdapter (recorded transcripts)', () => {
  it('reports the most limited usage window: a window that is fine does not clear a warning on another', async () => {
    // Before the recording's five-hour window resets, so its warning still counts.
    vi.useFakeTimers({ toFake: ['Date'], now: 1797770000_000 })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    let seen = 0
    const windows = [
      { status: 'allowed_warning', rateLimitType: 'five_hour' },
      { status: 'allowed', rateLimitType: 'seven_day' },
    ] as const
    const transcript = twoTurnText.map((line) =>
      line.type === 'rate_limit_event' ? { ...line, rate_limit_info: { ...line.rate_limit_info, ...windows[seen++ % 2] } } : line,
    )
    const adapter = adapterFor(transcript)
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('first')
    const first = await untilTurnEnds(adapter)
    await adapter.startTurn('second')
    const second = await untilTurnEnds(adapter)

    expect([...first, ...second].filter((e) => e.type === 'usage-limit')).toEqual([
      { type: 'usage-limit', level: 'near', resetsAt: 1797773400_000 },
    ])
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
      error: 'Claude Code is not signed in.',
      needsSignIn: true,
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

  it('maps model, effort and all permission modes onto the Claude SDK', async () => {
    const calls: string[] = []
    let startOptions: Record<string, unknown> | undefined
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: (params) => {
        startOptions = params.options as unknown as Record<string, unknown>
        return Object.assign(replayTranscript(twoTurnText)(params), {
          setModel: async (m?: string) => void calls.push(`model:${m}`),
          applyFlagSettings: async (s: { effortLevel?: string | null }) => void calls.push(`effort:${s.effortLevel}`),
          setPermissionMode: async (mode: string) => void calls.push(`mode:${mode}`),
        })
      },
    })
    await adapter.startSession({ cwd: 'C:\\project', model: 'opus', effort: 'high', permissionMode: 'auto-edit' })
    expect(startOptions).toMatchObject({ model: 'opus', effort: 'high', permissionMode: 'acceptEdits', allowDangerouslySkipPermissions: true })

    await adapter.setModel('sonnet')
    await adapter.setEffort('low')
    await adapter.setPermissionMode('ask')
    await adapter.setPermissionMode('auto-edit')
    await adapter.setPermissionMode('plan')
    await adapter.setPermissionMode('full-auto')
    expect(calls).toEqual(['model:sonnet', 'effort:low', 'mode:default', 'mode:acceptEdits', 'mode:plan', 'mode:bypassPermissions'])
    adapter.close()
  })

  it('passes @file mentions straight through in the prompt text for Claude', async () => {
    const sent: string[] = []
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: ({ prompt }) =>
        Object.assign(
          (async function* () {
            for await (const msg of prompt) {
              if (typeof msg.message.content === 'string') sent.push(msg.message.content)
              yield { type: 'result', subtype: 'success', is_error: false, result: '' } as unknown as SDKMessage
            }
          })(),
          { close() {} },
        ),
    })
    await adapter.startSession({ cwd: 'C:\\project' })
    await adapter.startTurn('explain @src/app.ts')
    await untilTurnEnds(adapter)
    expect(sent).toEqual(['explain @src/app.ts'])
    adapter.close()
  })
})
