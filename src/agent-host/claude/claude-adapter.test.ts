import { describe, expect, it } from 'vitest'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentAdapter, AgentEvent } from '../../shared/agent'
import { createClaudeAdapter } from './claude-adapter'
import { loadTranscript, replayTranscript } from './replay'

const twoTurnText = loadTranscript('test/fixtures/claude/two-turn-text.jsonl')

function adapterFor(transcript = twoTurnText): AgentAdapter {
  return createClaudeAdapter({ query: replayTranscript(transcript), claudePath: 'claude.exe' })
}

/** Reads events until the current turn ends. */
async function untilTurnEnds(adapter: AgentAdapter): Promise<AgentEvent[]> {
  const seen: AgentEvent[] = []
  for await (const event of adapter.events) {
    seen.push(event)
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
