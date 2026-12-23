import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentAdapter, AgentEvent } from '../../shared/agent'
import { adapterContract, fixtureImage, untilTurnEnds } from '../adapter-contract'
import { EventQueue } from '../event-queue'
import { createCodexAdapter } from './codex-adapter'
import type { CodexConnection, JsonRpcMessage, SpawnCodex } from './protocol'
import { loadTranscript, replayTranscript, type TranscriptLine } from './replay'

const recording = (name: string) => loadTranscript(`test/fixtures/codex/${name}.jsonl`)
const twoTurnText = recording('two-turn-text')
const writeApproved = recording('write-approved')
const writeDenied = recording('write-denied')
const sameCommandTwice = recording('same-command-approved-for-session')
const modelNotSupported = recording('model-not-supported')
const interrupted = recording('interrupted')
const image = recording('image')
const subagent = recording('subagent')
const signedOut = recording('signed-out')

const adapterFor = (transcript: TranscriptLine[]): AgentAdapter => createCodexAdapter({ spawn: replayTranscript(transcript) })
const cwd = 'C:\\project'

/** A recording with every account/rateLimits/updated report's primary window `usedPercent` used up. */
const withPrimaryUsed = (transcript: TranscriptLine[], usedPercent: number): TranscriptLine[] =>
  transcript.map((line) => {
    const { message } = line
    if (!('method' in message) || message.method !== 'account/rateLimits/updated') return line
    const { rateLimits } = message.params as { rateLimits: { primary: object } }
    const params = { rateLimits: { ...rateLimits, primary: { ...rateLimits.primary, usedPercent } } }
    return { ...line, message: { ...message, params } }
  })

adapterContract('Codex', {
  cwd,
  version: '0.172.0',
  usageLimit: {
    near: () => adapterFor(withPrimaryUsed(twoTurnText, 92)),
    hit: () => adapterFor(withPrimaryUsed(twoTurnText, 100)),
    resetsAt: 1800356752_000,
  },
  twoTurnText: {
    adapter: () => adapterFor(twoTurnText),
    sessionId: '01a29321-4ea1-7680-bc34-21d1451a1df6',
    replies: ['Hello from Harness, streaming works.', 'Second turn'],
  },
  approved: () => adapterFor(writeApproved),
  denied: () => adapterFor(writeDenied),
  approvedForSession: () => adapterFor(sameCommandTwice),
  interrupted: { adapter: () => adapterFor(interrupted), nextReply: 'ok' },
  image: () => adapterFor(image),
  subagent: { adapter: () => adapterFor(subagent), name: 'create_note' },
  signedOut: () => adapterFor(signedOut),
  refusedAtLimit: () =>
    adapterFor(
      signedOut.map((line) =>
        JSON.parse(JSON.stringify(line).replaceAll('{"httpConnectionFailed":{"httpStatusCode":401}}', '"usageLimitExceeded"')),
      ),
    ),
  listedSessions: {
    adapter: () =>
      createCodexAdapter({
        spawn: fakeCodex((message, server) => {
          if ('method' in message && 'id' in message && message.method === 'thread/list') {
            server.push({
              id: message.id,
              result: {
                data: [
                  { id: 'old-1', name: null, preview: 'First prompt', updatedAt: 1 },
                  { id: 'new-2', name: 'Latest thread', preview: 'Second prompt', updatedAt: 2 },
                ],
              },
            })
          }
        }).spawn,
      }),
    expected: [
      { sessionId: 'new-2', name: 'Latest thread', updatedAt: 2000 },
      { sessionId: 'old-1', name: 'First prompt', updatedAt: 1000 },
    ],
  },
  listedModels: {
    adapter: () =>
      createCodexAdapter({
        spawn: fakeCodex((message, server) => {
          if ('method' in message && message.method === 'turn/start') {
            server.push(turnCompleted('completed'))
          }
          if ('method' in message && 'id' in message && message.method === 'model/list') {
            server.push({
              id: message.id,
              result: {
                data: [
                  {
                    model: 'gpt-5-codex',
                    displayName: 'GPT-5 Codex',
                    supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }],
                    defaultReasoningEffort: 'high',
                    isDefault: true,
                  },
                ],
              },
            })
          }
        }).spawn,
      }),
    expected: [{ id: 'gpt-5-codex', label: 'GPT-5 Codex', efforts: ['low', 'high'], defaultEffort: 'high', isDefault: true }],
  },
  listedCommands: {
    adapter: () =>
      createCodexAdapter({
        spawn: fakeCodex((message, server) => {
          if ('method' in message && message.method === 'turn/start') {
            server.push(turnCompleted('completed'))
          }
          if ('method' in message && 'id' in message && message.method === 'skills/list') {
            server.push({
              id: message.id,
              result: {
                data: [{ skills: [{ name: 'tdd', description: 'Test-driven development' }] }],
              },
            })
          }
        }).spawn,
      }),
    expected: [
      { name: 'tdd', description: 'Test-driven development', kind: 'skill' },
      { name: 'compact', description: 'Compact conversation history', kind: 'command' },
      { name: 'review', description: 'Review current changes', kind: 'command' },
      { name: 'init', description: 'Create AGENTS.md in this project', kind: 'command' },
    ],
  },
})

/** Records what the adapter sends to a replayed Codex. */
function spying(spawn: SpawnCodex): { spawn: SpawnCodex; sent: JsonRpcMessage[] } {
  const sent: JsonRpcMessage[] = []
  return {
    sent,
    spawn: (options) => {
      const connection = spawn(options)
      return { ...connection, send: (message) => (sent.push(message), connection.send(message)) }
    },
  }
}

/**
 * A hand-driven `codex app-server`: answers the handshake and turn/start itself, and hands every other
 * message the adapter sends to `onSend`, which can reply through `server`.
 */
function fakeCodex(onSend: (message: JsonRpcMessage, server: FakeServer) => void = () => {}) {
  const spawned: FakeServer[] = []
  const spawn: SpawnCodex = () => {
    const messages = new EventQueue<JsonRpcMessage>()
    const server: FakeServer = {
      sent: [],
      push: (message) => messages.push(message),
      exit: (error) => messages.close(error),
    }
    spawned.push(server)
    const connection: CodexConnection = {
      messages,
      close: () => messages.close(),
      send(message) {
        server.sent.push(message)
        if (!('method' in message) || !('id' in message)) return onSend(message, server)
        const result =
          message.method === 'initialize'
            ? { userAgent: 'codex' }
            : message.method === 'thread/start' || message.method === 'thread/resume'
              ? { thread: { id: 'thread-1' } }
              : message.method === 'turn/start'
                ? { turn: { id: 'turn-1', status: 'inProgress', error: null } }
                : undefined
        if (result) queueMicrotask(() => server.push({ id: message.id, result }))
        queueMicrotask(() => onSend(message, server))
      },
    }
    return connection
  }
  return { spawn, spawned }
}

interface FakeServer {
  sent: JsonRpcMessage[]
  push(message: JsonRpcMessage): void
  exit(error?: Error): void
}

const notification = (method: string, params: Record<string, unknown>): JsonRpcMessage => ({
  method,
  params: { threadId: 'thread-1', turnId: 'turn-1', ...params },
})
const turnCompleted = (status: string, error: unknown = null) => notification('turn/completed', { turn: { id: 'turn-1', status, error } })

describe('Codex AgentAdapter (recorded transcripts)', () => {
  it('starts a Codex thread in Ask mode in the project folder', async () => {
    const { spawn, sent } = spying(replayTranscript(twoTurnText))
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('first')
    await untilTurnEnds(adapter)

    expect(sent.map((m) => ('method' in m ? m.method : 'response'))).toEqual(['initialize', 'initialized', 'thread/start', 'turn/start'])
    expect(sent[2]).toMatchObject({ params: { cwd, approvalPolicy: 'on-request', sandbox: 'read-only' } })
    expect(sent[3]).toMatchObject({ params: { input: [{ type: 'text', text: 'first' }] } })
    adapter.close()
  })

  it('runs a skill from /name as a $name mention plus the skill file, and leaves other prompts alone', async () => {
    const { spawn, spawned } = fakeCodex((message, server) => {
      if (!('method' in message) || !('id' in message)) return
      if (message.method === 'turn/start') server.push(turnCompleted('completed'))
      if (message.method === 'skills/list') {
        const skills = [
          { name: 'tdd', path: 'C:\\skills\\tdd\\SKILL.md', enabled: true },
          { name: 'off', path: 'C:\\skills\\off\\SKILL.md', enabled: false },
        ]
        server.push({ id: message.id, result: { data: [{ skills }] } })
      }
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    for (const prompt of ['/tdd the parser', '/off now']) {
      await adapter.startTurn(prompt)
      await untilTurnEnds(adapter)
    }

    const inputs = spawned[0]!.sent.flatMap((m) => ('method' in m && m.method === 'turn/start' ? [(m.params as { input: unknown }).input] : []))
    expect(inputs).toEqual([
      [
        { type: 'text', text: '$tdd the parser', text_elements: [] },
        { type: 'skill', name: 'tdd', path: 'C:\\skills\\tdd\\SKILL.md' },
      ],
      [{ type: 'text', text: '/off now', text_elements: [] }],
    ])
    expect((await adapter.listCommands()).map((c) => c.name)).not.toContain('off')
    adapter.close()
  })

  it('shows a shell command by what it runs, not the PowerShell wrapper, and asks in Codex’s words', async () => {
    const adapter = adapterFor(writeApproved)
    await adapter.startSession({ cwd })
    await adapter.startTurn('Create a file named note.txt containing the single word hello.')
    const events = await untilTurnEnds(adapter, 'approve')

    const request = events.find((e) => e.type === 'permission-requested')
    expect(request).toMatchObject({
      toolName: 'Shell',
      detail: "Set-Content -LiteralPath note.txt -Value 'hello' -NoNewline",
      title: expect.stringContaining('note.txt'),
    })
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'tool-call-started', toolCallId: request?.toolCallId, kind: 'run', toolName: 'Shell' }),
    )
    adapter.close()
  })

  it('shows a Codex patch as an edit by its path, and asks about it before applying', async () => {
    const adapter = adapterFor(recording('edit-approved'))
    await adapter.startSession({ cwd })
    await adapter.startTurn('Use apply_patch to create note.txt containing hello.')
    const events = await untilTurnEnds(adapter, 'approve')

    const request = events.find((e) => e.type === 'permission-requested')
    expect(request).toMatchObject({ toolName: 'Edit', detail: 'note.txt' })
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'tool-call-started', toolCallId: request?.toolCallId, kind: 'edit', detail: 'note.txt' }),
    )
    const started = events.find((e) => e.type === 'tool-call-started' && e.toolCallId === request?.toolCallId)
    expect(started, "a new file's content, for its diff outside git").toMatchObject({ input: { content: 'hello\n' } })
    expect(events).toContainEqual({ type: 'tool-call-completed', toolCallId: request?.toolCallId, isError: false, output: 'hello\n' })
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    adapter.close()
  })

  it('ends the turn with Codex’s own error when the model is not available', async () => {
    const adapter = adapterFor(modelNotSupported)
    await adapter.startSession({ cwd })
    await adapter.startTurn('hello')
    const events = await untilTurnEnds(adapter)

    expect(events.at(-1)).toEqual({
      type: 'turn-ended',
      outcome: 'error',
      error: "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.",
    })
  })
})

describe('Codex AgentAdapter (hand-driven app-server)', () => {
  it('writes each attached image to a file and sends its path as a localImage input', async () => {
    const imageDir = mkdtempSync(join(tmpdir(), 'harness-codex-images-'))
    try {
      const codex = fakeCodex()
      const adapter = createCodexAdapter({ spawn: codex.spawn, imageDir })
      await adapter.startSession({ cwd })
      const image = fixtureImage()
      await adapter.startTurn('describe it', [image])

      const turnStart = codex.spawned[0]!.sent.find((m) => 'method' in m && m.method === 'turn/start')
      const input = (turnStart as { params: { input: { type: string; path?: string }[] } }).params.input
      expect(input.map((item) => item.type)).toEqual(['text', 'localImage'])
      expect(readFileSync(input[1]!.path!)).toEqual(Buffer.from(image.data, 'base64'))
      expect(input[1]!.path!.endsWith('.png')).toBe(true)
      adapter.close()
    } finally {
      rmSync(imageDir, { recursive: true, force: true })
    }
  })

  it('tells the user to sign in when Codex is not signed in', async () => {
    const { spawn } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') {
        server.push(turnCompleted('failed', { message: '401 Unauthorized', codexErrorInfo: 'unauthorized', additionalDetails: null }))
      }
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('hello')

    expect((await untilTurnEnds(adapter)).at(-1)).toEqual({
      type: 'turn-ended',
      outcome: 'error',
      error: 'Codex is not signed in.',
      needsSignIn: true,
    })
  })

  it('ends the turn with an error when codex.exe cannot run', async () => {
    const { spawn } = fakeCodex()
    const adapter = createCodexAdapter({
      spawn: (options) => {
        const connection = spawn(options)
        return { ...connection, send: () => {}, messages: (async function* () { throw new Error('spawn codex.exe ENOENT') })() }
      },
    })
    await adapter.startSession({ cwd })
    await adapter.startTurn('hello')

    expect((await untilTurnEnds(adapter)).at(-1)).toEqual({ type: 'turn-ended', outcome: 'error', error: 'spawn codex.exe ENOENT' })
    adapter.close()
  })

  it('cancels an open permission request when Codex exits mid-turn, then resumes the thread on the next turn', async () => {
    const { spawn, spawned } = fakeCodex((message, server) => {
      if (!('method' in message) || message.method !== 'turn/start') return
      if (spawned.length === 1) {
        server.push({ id: 7, method: 'item/commandExecution/requestApproval', params: { threadId: 'thread-1', itemId: 'exec-1', command: 'npm test' } })
        queueMicrotask(() => server.exit())
      } else {
        server.push(turnCompleted('completed'))
      }
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('run the tests')
    const first = await untilTurnEnds(adapter)

    expect(first.map((e) => e.type)).toEqual(['capabilities', 'session-started', 'turn-started', 'permission-requested', 'permission-resolved', 'turn-ended'])
    expect(first[4]).toEqual({ type: 'permission-resolved', requestId: '7', decision: 'cancelled' })
    expect(first.at(-1)).toMatchObject({ outcome: 'error', error: 'Codex stopped before finishing the turn.' })

    await adapter.startTurn('try again')
    expect((await untilTurnEnds(adapter)).at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    const methods = spawned[1]!.sent.map((m) => ('method' in m ? m.method : 'response'))
    expect(methods).toEqual(['initialize', 'initialized', 'thread/resume', 'turn/start'])
    expect(spawned[1]!.sent[2]).toMatchObject({ params: { threadId: 'thread-1', cwd, approvalPolicy: 'on-request' } })
    adapter.close()
  })

  it('approves a shell command for the Session by its exact command, not every command', async () => {
    const ask = (id: number, command: string): JsonRpcMessage => ({
      id,
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'thread-1', itemId: `exec-${id}`, command, commandActions: [{ type: 'unknown', command }] },
    })
    const { spawn, spawned } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') server.push(ask(1, 'npm test'))
      if (!('method' in message) && message.id === 1) server.push(ask(2, 'npm test'))
      if (!('method' in message) && message.id === 2) server.push(ask(3, 'rm -rf build'))
      if (!('method' in message) && message.id === 3) server.push(turnCompleted('completed'))
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('run the tests, then clean')
    const asked: string[] = []
    for await (const event of adapter.events) {
      if (event.type === 'permission-requested') {
        asked.push(event.toolCallId)
        adapter.respondToPermission(event.requestId, event.toolCallId === 'exec-1' ? 'approve-session' : 'deny')
      }
      if (event.type === 'turn-ended') break
    }

    expect(asked).toEqual(['exec-1', 'exec-3'])
    expect(spawned[0]!.sent.filter((m) => !('method' in m))).toEqual([
      { id: 1, result: { decision: 'acceptForSession' } },
      { id: 2, result: { decision: 'acceptForSession' } },
      { id: 3, result: { decision: 'decline' } },
    ])
    adapter.close()
  })

  it('shows file changes as edits, and asks about them by their paths', async () => {
    const change = {
      type: 'fileChange',
      id: 'patch-1',
      changes: [{ path: 'C:\\project\\src\\app.ts', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b' }],
    }
    const { spawn } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') {
        server.push(notification('item/started', { item: { ...change, status: 'inProgress' } }))
        server.push({ id: 5, method: 'item/fileChange/requestApproval', params: { threadId: 'thread-1', itemId: 'patch-1', reason: null } })
      }
      if (!('method' in message) && message.id === 5) {
        server.push(notification('item/completed', { item: { ...change, status: 'completed' } }))
        server.push(turnCompleted('completed'))
      }
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('change app.ts')
    const events = await untilTurnEnds(adapter, 'approve')

    const detail = 'src\\app.ts'
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-call-started', toolCallId: 'patch-1', toolName: 'Edit', kind: 'edit', detail }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'permission-requested', requestId: '5', toolCallId: 'patch-1', toolName: 'Edit', detail }))
    expect(events).toContainEqual({ type: 'tool-call-completed', toolCallId: 'patch-1', isError: false, output: '@@ -1 +1 @@\n-a\n+b' })
    adapter.close()
  })

  it('refuses requests Harness cannot answer yet, so the turn is not left waiting', async () => {
    const { spawn, spawned } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') {
        server.push({ id: 9, method: 'item/tool/requestUserInput', params: { threadId: 'thread-1' } })
      }
      if (!('method' in message) && message.id === 9) server.push(turnCompleted('completed'))
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('ask me something')
    const events: AgentEvent[] = await untilTurnEnds(adapter)

    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(spawned[0]!.sent.at(-1)).toMatchObject({ id: 9, error: { code: -32601 } })
    adapter.close()
  })

  it('applies model, effort and permission mode changes from the next turn', async () => {
    const { spawn, spawned } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') server.push(turnCompleted('completed'))
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd, permissionMode: 'auto-edit' })
    expect(spawned[0]!.sent.find((m) => 'method' in m && m.method === 'thread/start')).toMatchObject({
      params: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
    })

    await adapter.setModel('gpt-5-codex')
    await adapter.setEffort('high')
    await adapter.setPermissionMode('full-auto')
    await adapter.startTurn('go')
    await untilTurnEnds(adapter)
    const turnStart = spawned[0]!.sent.find((m) => 'method' in m && m.method === 'turn/start')
    expect(turnStart).toMatchObject({
      params: { model: 'gpt-5-codex', effort: 'high', approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } },
    })
    adapter.close()
  })

  it('sends @file mentions as text_elements byte ranges to Codex', async () => {
    const { spawn, spawned } = fakeCodex((message, server) => {
      if ('method' in message && message.method === 'turn/start') server.push(turnCompleted('completed'))
    })
    const adapter = createCodexAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('explain @src/app.ts')
    await untilTurnEnds(adapter)
    const turnStart = spawned[0]!.sent.find((m) => 'method' in m && m.method === 'turn/start')
    expect(turnStart).toMatchObject({
      params: {
        input: [
          {
            type: 'text',
            text: 'explain @src/app.ts',
            text_elements: [{ byteRange: { start: 8, end: 19 }, placeholder: '@src/app.ts' }],
          },
        ],
      },
    })
    adapter.close()
  })
})
