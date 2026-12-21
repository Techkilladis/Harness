import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentAdapter, AgentEvent } from '../../shared/agent'
import { adapterContract, untilTurnEnds } from '../adapter-contract'
import { EventQueue } from '../event-queue'
import type { AcpConnection, JsonRpcMessage, RequestId, SpawnAcp } from './acp'
import { createAntigravityAdapter, type AgyUsage } from './antigravity-adapter'
import { loadTranscript, replayTranscript, type TranscriptLine } from './replay'

const recording = (name: string) => loadTranscript(`test/fixtures/antigravity/${name}.jsonl`)
const twoTurnText = recording('two-turn-text')
const writeApproved = recording('write-approved')
const writeDenied = recording('write-denied')
const sameCommandTwice = recording('same-command-approved-for-session')
const interrupted = recording('interrupted')
const image = recording('image')
const subagent = recording('subagent')

/** `agy usage --json`, as recorded. */
const usage = JSON.parse(readFileSync('test/fixtures/antigravity/usage.json', 'utf8')) as AgyUsage
const [weekly, fiveHour] = usage.command.data.groups[0]!.buckets

/** The recorded quota with the five-hour bucket down to `remaining_fraction`. */
const withFiveHourLeft = (remaining: number): AgyUsage => {
  const buckets = [weekly!, { ...fiveHour!, remaining_fraction: remaining }]
  return { ...usage, command: { data: { groups: [{ ...usage.command.data.groups[0]!, buckets }] } } }
}

const adapterFor = (transcript: TranscriptLine[], quota: AgyUsage = usage): AgentAdapter =>
  createAntigravityAdapter({ spawn: replayTranscript(transcript), readUsage: async () => quota })
const cwd = 'C:\\project'

adapterContract('Antigravity', {
  cwd,
  version: '1.6.1',
  usageLimit: {
    near: () => adapterFor(twoTurnText, withFiveHourLeft(0.08)),
    hit: () => adapterFor(twoTurnText, withFiveHourLeft(0)),
    resetsAt: Date.parse(fiveHour!.reset_time),
  },
  twoTurnText: {
    adapter: () => adapterFor(twoTurnText),
    sessionId: '7bb67349-39d8-4499-8689-774c946e535c',
    replies: [
      'Hello from Harness, streaming works, and this reply is long enough to arrive in several separate chunks of text.',
      'Second turn',
    ],
  },
  approved: () => adapterFor(writeApproved),
  denied: () => adapterFor(writeDenied),
  answersAfterDenial: false,
  approvedForSession: () => adapterFor(sameCommandTwice),
  interrupted: { adapter: () => adapterFor(interrupted), nextReply: 'ok' },
  image: () => adapterFor(image),
  subagent: { adapter: () => adapterFor(subagent), name: 'File Creator' },
  listedSessions: {
    adapter: () =>
      createAntigravityAdapter({
        spawn: fakeAgy((message, server) => {
          if ('method' in message && 'id' in message && message.method === 'session/list') {
            server.push({
              id: message.id,
              result: {
                sessions: [
                  { sessionId: 'old-1', title: 'First prompt', updatedAt: '2026-01-01T00:00:01.000Z' },
                  { sessionId: 'new-2', title: 'Latest prompt', updatedAt: '2026-01-01T00:00:02.000Z' },
                ],
              },
            })
          }
        }).spawn,
      }),
    expected: [
      { sessionId: 'new-2', name: 'Latest prompt', updatedAt: Date.parse('2026-01-01T00:00:02.000Z') },
      { sessionId: 'old-1', name: 'First prompt', updatedAt: Date.parse('2026-01-01T00:00:01.000Z') },
    ],
  },
  listedModels: {
    adapter: () =>
      createAntigravityAdapter({
        spawn: fakeAgy(
          (message, server) => {
            if (isPrompt(message)) server.endTurn()
          },
          {
            models: {
              currentModelId: 'gemini-helium-high',
              availableModels: [
                { modelId: 'gemini-helium-high', name: 'Gemini Helium (High)' },
                { modelId: 'gemini-helium-low', name: 'Gemini Helium (Low)' },
              ],
            },
            configOptions: [
              {
                id: 'model',
                category: 'model',
                currentValue: 'gemini-helium',
                options: [
                  { value: 'gemini-helium', name: 'Gemini Helium' },
                  { value: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
                ],
              },
              {
                id: 'thought_level',
                category: 'thought_level',
                currentValue: 'high',
                options: [
                  { value: 'low', name: 'Low' },
                  { value: 'medium', name: 'Medium' },
                  { value: 'high', name: 'High' },
                  { value: 'xhigh', name: 'Extra' },
                ],
              },
            ],
          },
        ).spawn,
      }),
    expected: [
      { id: 'gemini-helium', label: 'Gemini Helium', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high', isDefault: true },
      { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high' },
    ],
  },
  listedCommands: {
    adapter: () =>
      createAntigravityAdapter({
        spawn: fakeAgy((message, server) => {
          if (isPrompt(message)) {
            server.push(
              update({
                sessionUpdate: 'available_commands_update',
                availableCommands: [{ name: 'plan', description: 'Plan before editing' }],
              }),
            )
            server.endTurn()
          }
        }).spawn,
      }),
    expected: [{ name: 'plan', description: 'Plan before editing', kind: 'command' }],
  },
})

/** Records what the adapter sends to a replayed agy. */
function spying(spawn: SpawnAcp): { spawn: SpawnAcp; sent: JsonRpcMessage[] } {
  const sent: JsonRpcMessage[] = []
  return {
    sent,
    spawn: (options) => {
      const connection = spawn(options)
      return { ...connection, send: (message) => (sent.push(message), connection.send(message)) }
    },
  }
}

interface FakeServer {
  sent: JsonRpcMessage[]
  push(message: JsonRpcMessage): void
  /** Answers the open session/prompt request. */
  endTurn(stopReason?: string): void
  exit(error?: Error): void
}

/**
 * A hand-driven `agy acp`: answers the handshake itself, and hands every other message the adapter sends
 * to `onSend`, which can reply through `server`.
 */
function fakeAgy(
  onSend: (message: JsonRpcMessage, server: FakeServer) => void = () => {},
  {
    signedIn = true,
    models,
    configOptions,
  }: {
    signedIn?: boolean
    models?: { currentModelId?: string; availableModels: { modelId: string; name?: string }[] }
    configOptions?: { id: string; category?: string; currentValue?: string; options: { value: string; name?: string }[] }[]
  } = {},
) {
  const spawned: FakeServer[] = []
  const spawn: SpawnAcp = () => {
    const messages = new EventQueue<JsonRpcMessage>()
    let prompt: RequestId | null = null
    const server: FakeServer = {
      sent: [],
      push: (message) => messages.push(message),
      endTurn: (stopReason = 'end_turn') => prompt !== null && messages.push({ id: prompt, result: { stopReason } }),
      exit: (error) => messages.close(error),
    }
    spawned.push(server)
    const connection: AcpConnection = {
      messages,
      close: () => messages.close(),
      send(message) {
        server.sent.push(message)
        if (!('method' in message) || !('id' in message)) return onSend(message, server)
        const result =
          message.method === 'initialize'
            ? {
                protocolVersion: 1,
                agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
                agentInfo: { name: 'Antigravity ACP Server', version: '1.6.1' },
              }
            : message.method === 'session/new'
              ? { sessionId: 'session-1', ...(models ? { models } : {}), ...(configOptions ? { configOptions } : {}) }
              : message.method === 'session/resume' || message.method === 'session/set_model' || message.method === 'session/set_config_option' || message.method === 'session/set_mode'
                ? {}
                : undefined
        if (message.method === 'session/prompt') prompt = message.id
        if (message.method === 'session/new' && !signedIn) {
          queueMicrotask(() => server.push({ id: message.id, error: { code: -32000, message: 'Authentication required' } }))
        } else if (result) {
          queueMicrotask(() => server.push({ id: message.id, result }))
        }
        queueMicrotask(() => onSend(message, server))
      },
    }
    return connection
  }
  return { spawn, spawned }
}

const update = (update: Record<string, unknown>): JsonRpcMessage => ({
  method: 'session/update',
  params: { sessionId: 'session-1', update },
})
const isPrompt = (message: JsonRpcMessage) => 'method' in message && message.method === 'session/prompt'
const shell = (toolCallId: string, command: string) => ({
  toolCallId,
  name: 'run_command',
  kind: 'execute',
  title: command,
  status: 'pending',
  rawInput: { CommandLine: command },
})
const askPermission = (id: string, toolCall: Record<string, unknown>): JsonRpcMessage => ({
  id,
  method: 'session/request_permission',
  params: {
    sessionId: 'session-1',
    toolCall,
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
    ],
  },
})

describe('Antigravity AgentAdapter (recorded transcripts)', () => {
  it('starts an ACP session in the project folder, then sends the prompt as text', async () => {
    const { spawn, sent } = spying(replayTranscript(twoTurnText))
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('first')
    await untilTurnEnds(adapter)

    expect(sent.map((m) => ('method' in m ? m.method : 'response'))).toEqual(['initialize', 'session/new', 'session/prompt'])
    expect(sent[0]).toMatchObject({ params: { protocolVersion: 1 } })
    expect(sent[1]).toMatchObject({ params: { cwd, mcpServers: [] } })
    expect(sent[2]).toMatchObject({ params: { prompt: [{ type: 'text', text: 'first' }] } })
    adapter.close()
  })

  it('reports the capabilities agy declares in its handshake', async () => {
    const adapter = adapterFor(twoTurnText)
    await adapter.startSession({ cwd })
    await adapter.startTurn('first')
    const events = await untilTurnEnds(adapter)

    expect(events[0]).toEqual({
      type: 'capabilities',
      capabilities: { agentName: 'Antigravity ACP Server', version: '1.6.1', images: true, resumeSessions: true },
    })
    adapter.close()
  })

  it('shows a shell command by what it runs, and asks before running it', async () => {
    const adapter = adapterFor(writeApproved)
    await adapter.startSession({ cwd })
    await adapter.startTurn('do it')
    const events = await untilTurnEnds(adapter, 'approve')

    const request = events.find((e) => e.type === 'permission-requested')
    expect(request).toMatchObject({ toolName: 'Shell', detail: 'Set-Content -Path note.txt -Value hello' })
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'tool-call-started', toolCallId: request?.toolCallId, kind: 'run', toolName: 'Shell' }),
    )
    adapter.close()
  })

  it('reports agy’s reason when a denied command fails', async () => {
    const adapter = adapterFor(writeDenied)
    await adapter.startSession({ cwd })
    await adapter.startTurn('do it')
    const events = await untilTurnEnds(adapter, 'deny')

    const completed = events.find((e) => e.type === 'tool-call-completed')
    expect(completed).toMatchObject({ isError: true, output: expect.stringContaining('user denied permission') })
    adapter.close()
  })
})

describe('Antigravity AgentAdapter (hand-driven agy acp)', () => {
  it('tells the user to sign in when agy is not signed in', async () => {
    const { spawn } = fakeAgy(undefined, { signedIn: false })
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('hello')

    expect((await untilTurnEnds(adapter)).at(-1)).toEqual({
      type: 'turn-ended',
      outcome: 'error',
      error: 'Antigravity is not signed in.',
      needsSignIn: true,
    })
    adapter.close()
  })

  it('keeps messages on either side of a tool call apart, completing each', async () => {
    const { spawn } = fakeAgy((message, server) => {
      if (!isPrompt(message)) return
      server.push(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking.' }, messageId: 'step-1' }))
      server.push(update({ sessionUpdate: 'tool_call', toolCallId: 'read-1', kind: 'read', title: 'a.ts', status: 'completed', locations: [{ path: '/C:/project/src/a.ts' }] }))
      server.push(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done.' }, messageId: 'step-1' }))
      server.endTurn()
    })
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('look')
    const events = await untilTurnEnds(adapter)

    const completed = events.filter((e) => e.type === 'message-completed')
    expect(completed.map((e) => e.text)).toEqual(['Looking.', 'Done.'])
    expect(new Set(completed.map((e) => e.messageId)).size).toBe(2)
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-call-started', toolName: 'Read', kind: 'read', detail: 'src\\a.ts' }))
    expect(events).toContainEqual({ type: 'tool-call-completed', toolCallId: 'read-1', output: '', isError: false })
    adapter.close()
  })

  it('uses distinct message IDs across adapter instances so resumed turns do not overwrite history', async () => {
    const replyOnce = () =>
      fakeAgy((message, server) => {
        if (!isPrompt(message)) return
        server.push(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Reply.' } }))
        server.endTurn()
      })
    const first = createAntigravityAdapter({ spawn: replyOnce().spawn })
    await first.startSession({ cwd })
    await first.startTurn('one')
    const firstId = (await untilTurnEnds(first)).find((e) => e.type === 'message-completed')?.messageId
    first.close()

    const second = createAntigravityAdapter({ spawn: replyOnce().spawn })
    await second.startSession({ cwd })
    await second.startTurn('two')
    const secondId = (await untilTurnEnds(second)).find((e) => e.type === 'message-completed')?.messageId
    second.close()

    expect(firstId).toBeTruthy()
    expect(secondId).toBeTruthy()
    expect(firstId).not.toBe(secondId)
  })

  it('approves a shell command for the Session by its exact command, not every command', async () => {
    const { spawn, spawned } = fakeAgy((message, server) => {
      if (isPrompt(message)) server.push(askPermission('1', shell('exec-1', 'npm test')))
      if (!('method' in message) && message.id === '1') server.push(askPermission('2', shell('exec-2', 'npm test')))
      if (!('method' in message) && message.id === '2') server.push(askPermission('3', shell('exec-3', 'rm -rf build')))
      if (!('method' in message) && message.id === '3') server.endTurn()
    })
    const adapter = createAntigravityAdapter({ spawn })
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
      { id: '1', result: { outcome: { outcome: 'selected', optionId: 'allow' } } },
      { id: '2', result: { outcome: { outcome: 'selected', optionId: 'allow' } } },
      { id: '3', result: { outcome: { outcome: 'selected', optionId: 'deny' } } },
    ])
    adapter.close()
  })

  it('cancels an open permission request when agy exits mid-turn, then resumes the Session on the next turn', async () => {
    const { spawn, spawned } = fakeAgy((message, server) => {
      if (!isPrompt(message)) return
      if (spawned.length === 1) {
        server.push(askPermission('7', shell('exec-1', 'npm test')))
        queueMicrotask(() => server.exit())
      } else {
        server.endTurn()
      }
    })
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('run the tests')
    const first = await untilTurnEnds(adapter)

    expect(first.map((e) => e.type)).toEqual([
      'capabilities',
      'session-started',
      'turn-started',
      'tool-call-started',
      'permission-requested',
      'permission-resolved',
      'turn-ended',
    ])
    expect(first[5]).toEqual({ type: 'permission-resolved', requestId: '7', decision: 'cancelled' })
    expect(first.at(-1)).toMatchObject({ outcome: 'error', error: 'Antigravity stopped before finishing the turn.' })

    await adapter.startTurn('try again')
    const second = await untilTurnEnds(adapter)
    expect(second.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(second.some((e) => e.type === 'capabilities' || e.type === 'session-started')).toBe(false)
    const methods = spawned[1]!.sent.map((m) => ('method' in m ? m.method : 'response'))
    expect(methods).toEqual(['initialize', 'session/resume', 'session/prompt'])
    expect(spawned[1]!.sent[1]).toMatchObject({ params: { sessionId: 'session-1', cwd, mcpServers: [] } })
    adapter.close()
  })

  it('ends the turn with an error when agy stops for a reason other than finishing', async () => {
    const { spawn } = fakeAgy((message, server) => isPrompt(message) && server.endTurn('refusal'))
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('hello')

    expect((await untilTurnEnds(adapter)).at(-1)).toEqual({ type: 'turn-ended', outcome: 'error', error: 'Antigravity refused to continue.' })
    adapter.close()
  })

  it('refuses requests Harness cannot answer yet, so the turn is not left waiting', async () => {
    const { spawn, spawned } = fakeAgy((message, server) => {
      if (isPrompt(message)) server.push({ id: 'fs-1', method: 'fs/read_text_file', params: { sessionId: 'session-1', path: 'C:\\project\\a.ts' } })
      if (!('method' in message) && message.id === 'fs-1') server.endTurn()
    })
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('read a.ts')
    const events: AgentEvent[] = await untilTurnEnds(adapter)

    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(spawned[0]!.sent.at(-1)).toMatchObject({ id: 'fs-1', error: { code: -32601 } })
    adapter.close()
  })

  it('sends model, effort and permission mode changes over ACP and updates settings.json', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-agy-settings-'))
    const settingsPath = join(dir, 'settings.json')
    writeFileSync(settingsPath, JSON.stringify({ notifications: true, toolPermission: 'always-proceed' }))
    try {
      const { spawn, spawned } = fakeAgy()
      const adapter = createAntigravityAdapter({ spawn, settingsPath })
      await adapter.startSession({ cwd, permissionMode: 'ask' })
      expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({ notifications: true, toolPermission: 'request-review' })

      await adapter.setModel('gemini-flash')
      await adapter.setEffort('high')
      await adapter.setPermissionMode('auto-edit')
      await adapter.setPermissionMode('plan')
      await adapter.setPermissionMode('full-auto')
      expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual({ notifications: true, toolPermission: 'always-proceed' })

      const methods = spawned[0]!.sent.filter((m) => 'method' in m).map((m) => ({ method: m.method, params: m.params }))
      expect(methods).toContainEqual({ method: 'session/set_model', params: { sessionId: 'session-1', modelId: 'gemini-flash' } })
      expect(methods).toContainEqual({
        method: 'session/set_config_option',
        params: { sessionId: 'session-1', configId: 'thought_level', value: 'high' },
      })
      expect(methods).toContainEqual({ method: 'session/set_mode', params: { sessionId: 'session-1', modeId: 'accept-edits' } })
      expect(methods).toContainEqual({ method: 'session/set_mode', params: { sessionId: 'session-1', modeId: 'plan' } })
      expect(methods).toContainEqual({ method: 'session/set_mode', params: { sessionId: 'session-1', modeId: 'auto' } })
      adapter.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sends @file mentions as ACP resource_link blocks to Antigravity', async () => {
    const { spawn, spawned } = fakeAgy((message, server) => {
      if (isPrompt(message)) server.endTurn()
    })
    const adapter = createAntigravityAdapter({ spawn })
    await adapter.startSession({ cwd })
    await adapter.startTurn('explain @src/app.ts')
    await untilTurnEnds(adapter)
    const promptMsg = spawned[0]!.sent.find((m) => isPrompt(m))
    expect(promptMsg).toMatchObject({
      params: {
        prompt: [
          { type: 'text', text: 'explain @src/app.ts' },
          { type: 'resource_link', name: 'src/app.ts', uri: expect.stringContaining('src/app.ts') },
        ],
      },
    })
    adapter.close()
  })
})
