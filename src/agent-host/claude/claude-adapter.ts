import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentAdapter, AgentEvent } from '../../shared/agent'
import { EventQueue } from '../event-queue'

/** One running claude.exe process: its messages, and a way to stop it. */
export type ClaudeSession = AsyncIterable<SDKMessage> & { close(): void }

/** The slice of the Agent SDK's query() the adapter relies on; tests replace it with a recorded transcript. */
export type ClaudeQuery = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => ClaudeSession

export interface ClaudeAdapterDeps {
  query: ClaudeQuery
  /** The user's native claude.exe. Never run with --bare: it drops subscription sign-in. */
  claudePath: string
}

const NOT_SIGNED_IN = 'Claude Code is not signed in. Run `claude auth login` in a terminal, then send your prompt again.'

/**
 * Drives one Claude Code Session over the Agent SDK's streaming-input mode. If claude.exe exits,
 * the next turn starts it again, resuming the same Session.
 */
export function createClaudeAdapter({ query, claudePath }: ClaudeAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let session: ClaudeSession | null = null
  let prompts = new EventQueue<SDKUserMessage>()
  let sessionId: string | null = null
  let turnOpen = false
  let authFailed = false
  let streamingMessageId = ''

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    authFailed = false
    events.push(event)
  }

  function translate(message: SDKMessage): void {
    // Subagent traffic (parent_tool_use_id set) belongs to later slices.
    if ('parent_tool_use_id' in message && message.parent_tool_use_id !== null) return

    switch (message.type) {
      case 'system':
        if (message.subtype === 'init' && message.session_id !== sessionId) {
          sessionId = message.session_id
          events.push({ type: 'session-started', sessionId })
        }
        return
      case 'stream_event': {
        const event = message.event
        if (event.type === 'message_start') streamingMessageId = event.message.id
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          events.push({ type: 'message-delta', messageId: streamingMessageId, text: event.delta.text })
        }
        return
      }
      case 'assistant': {
        if (message.error === 'authentication_failed') {
          authFailed = true
          return
        }
        const text = message.message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
        if (text !== '') events.push({ type: 'message-completed', messageId: message.message.id, text })
        return
      }
      case 'result':
        if (authFailed) {
          endTurn({ type: 'turn-ended', outcome: 'error', error: NOT_SIGNED_IN })
        } else if (message.subtype === 'success' && !message.is_error) {
          endTurn({ type: 'turn-ended', outcome: 'success' })
        } else {
          const error = message.subtype === 'success' ? message.result : message.errors.join('\n')
          endTurn({ type: 'turn-ended', outcome: 'error', error: error || message.subtype })
        }
        return
    }
  }

  async function pump(running: ClaudeSession): Promise<void> {
    try {
      for await (const message of running) translate(message)
      endTurn({ type: 'turn-ended', outcome: 'error', error: 'Claude Code stopped before finishing the turn.' })
    } catch (error) {
      endTurn({ type: 'turn-ended', outcome: 'error', error: error instanceof Error ? error.message : String(error) })
    } finally {
      if (session === running) session = null
    }
  }

  function start(): void {
    prompts = new EventQueue<SDKUserMessage>()
    session = query({
      prompt: prompts,
      options: {
        cwd,
        pathToClaudeCodeExecutable: claudePath,
        includePartialMessages: true,
        ...(sessionId ? { resume: sessionId } : {}),
      },
    })
    void pump(session)
  }

  return {
    events,
    async startSession(options) {
      cwd = options.cwd
      start()
    },
    async startTurn(prompt) {
      if (!cwd) throw new Error('startTurn before startSession')
      if (!session) start()
      turnOpen = true
      events.push({ type: 'turn-started' })
      prompts.push({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null })
    },
    close() {
      prompts.close()
      session?.close()
      session = null
      events.close()
    },
  }
}
