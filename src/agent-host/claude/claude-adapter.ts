import type { CanUseTool, Options, PermissionResult, SDKMessage, SDKSessionInfo, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { AgentAdapter, AgentEvent, PermissionOutcome, SessionSummary } from '../../shared/agent'
import { EventQueue } from '../event-queue'
import { describeClaudeTool, sessionApprovalKey } from './tool-display'

/** One running claude.exe process: its messages, and a way to stop it. */
export type ClaudeSession = AsyncIterable<SDKMessage> & { close(): void }

/** The slice of the Agent SDK's query() the adapter relies on; tests replace it with a recorded transcript. */
export type ClaudeQuery = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => ClaudeSession

/** The slice of the Agent SDK's listSessions() the adapter relies on. */
export type ClaudeListSessions = (options?: { dir?: string }) => Promise<SDKSessionInfo[]>

export interface ClaudeAdapterDeps {
  query: ClaudeQuery
  /** The user's native claude.exe. Never run with --bare: it drops subscription sign-in. */
  claudePath: string
  listSessions?: ClaudeListSessions
}

const NOT_SIGNED_IN = 'Claude Code is not signed in. Run `claude auth login` in a terminal, then send your prompt again.'
const DENIED = 'The user denied this tool call.'
const CANCELLED = 'The turn stopped before the user answered this permission request.'

/** A tool_result block's content: a string, or text (and other) blocks. */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block: { type?: string; text?: string }) => (block.type === 'text' && block.text ? [block.text] : []))
    .join('\n')
}

/**
 * Drives one Claude Code Session over the Agent SDK's streaming-input mode, in Ask mode: every tool
 * call that needs permission becomes a permission-requested event. If claude.exe exits, the next turn
 * starts it again, resuming the same Session.
 */
export function createClaudeAdapter({ query, claudePath, listSessions }: ClaudeAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let session: ClaudeSession | null = null
  let prompts = new EventQueue<SDKUserMessage>()
  let sessionId: string | null = null
  let turnOpen = false
  let authFailed = false
  let streamingMessageId = ''
  /** Open permission requests, by request id; settling one reports permission-resolved straight away. */
  const waiting = new Map<string, (outcome: PermissionOutcome) => void>()
  /** What the user approved for the rest of this Session (see sessionApprovalKey). */
  const approvedForSession = new Set<string>()

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    authFailed = false
    events.push(event)
  }

  const canUseTool: CanUseTool = async (toolName, input, { signal, suggestions, toolUseID, title }) => {
    const approvalKey = sessionApprovalKey(toolName, input)
    if (approvedForSession.has(approvalKey)) return { behavior: 'allow', updatedInput: input }

    const requestId = toolUseID
    events.push({
      type: 'permission-requested',
      requestId,
      toolCallId: toolUseID,
      toolName,
      detail: describeClaudeTool(toolName, input, cwd).detail,
      input,
      ...(title ? { title } : {}),
    })
    const decision = await new Promise<PermissionOutcome>((resolve) => {
      const settle = (answer: PermissionOutcome) => {
        if (!waiting.delete(requestId)) return
        events.push({ type: 'permission-resolved', requestId, decision: answer })
        resolve(answer)
      }
      waiting.set(requestId, settle)
      signal.addEventListener('abort', () => settle('cancelled'), { once: true })
    })

    switch (decision) {
      case 'approve':
        return { behavior: 'allow', updatedInput: input }
      case 'approve-session': {
        approvedForSession.add(approvalKey)
        const updatedPermissions = (suggestions ?? []).map((update) => ({ ...update, destination: 'session' as const }))
        return { behavior: 'allow', updatedInput: input, updatedPermissions } satisfies PermissionResult
      }
      case 'deny':
        return { behavior: 'deny', message: DENIED }
      case 'cancelled':
        return { behavior: 'deny', message: CANCELLED }
    }
  }

  function translate(message: SDKMessage): void {
    // Subagent traffic (parent_tool_use_id set) belongs to P1.15.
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
        const content = message.message.content
        const text = content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
        if (text !== '') events.push({ type: 'message-completed', messageId: message.message.id, text })
        for (const block of content) {
          if (block.type !== 'tool_use') continue
          const input = (block.input ?? {}) as Record<string, unknown>
          events.push({
            type: 'tool-call-started',
            toolCallId: block.id,
            toolName: block.name,
            ...describeClaudeTool(block.name, input, cwd),
            input,
          })
        }
        return
      }
      case 'user': {
        const content = message.message.content
        if (!Array.isArray(content)) return
        for (const block of content) {
          if (block.type !== 'tool_result') continue
          events.push({
            type: 'tool-call-completed',
            toolCallId: block.tool_use_id,
            output: toolResultText(block.content),
            isError: block.is_error === true,
          })
        }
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

  function cancelOpenRequests(): void {
    for (const settle of [...waiting.values()]) settle('cancelled')
  }

  async function pump(running: ClaudeSession): Promise<void> {
    let stopped = 'Claude Code stopped before finishing the turn.'
    try {
      for await (const message of running) translate(message)
    } catch (error) {
      stopped = error instanceof Error ? error.message : String(error)
    } finally {
      cancelOpenRequests()
      endTurn({ type: 'turn-ended', outcome: 'error', error: stopped })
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
        // Ask mode; the other permission modes arrive in P1.9.
        permissionMode: 'default',
        canUseTool,
        ...(sessionId ? { resume: sessionId } : {}),
      },
    })
    void pump(session)
  }

  return {
    events,
    async startSession(options) {
      cwd = options.cwd
      if (options.sessionId) sessionId = options.sessionId
      start()
    },
    async listSessions(dir): Promise<SessionSummary[]> {
      if (!listSessions) return []
      const sessions = await listSessions({ dir })
      return sessions
        .map((s) => ({ sessionId: s.sessionId, name: s.summary || s.sessionId, updatedAt: s.lastModified }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    async startTurn(prompt) {
      if (!cwd) throw new Error('startTurn before startSession')
      if (!session) start()
      turnOpen = true
      events.push({ type: 'turn-started' })
      prompts.push({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null })
    },
    respondToPermission(requestId, decision) {
      waiting.get(requestId)?.(decision)
    },
    close() {
      cancelOpenRequests()
      prompts.close()
      session?.close()
      session = null
      events.close()
    },
  }
}
