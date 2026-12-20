import type { AgentAdapter, AgentEvent, PermissionDecision, PermissionOutcome, SessionSummary } from '../../shared/agent'
import { EventQueue } from '../event-queue'
import type {
  ApprovalDecision,
  CodexConnection,
  CommandApprovalParams,
  FileChangeApprovalParams,
  JsonRpcMessage,
  RequestId,
  SpawnCodex,
  ThreadItem,
  Turn,
  TurnError,
} from './protocol'
import { codexItemResult, describeCodexItem, describeCommand, type CodexTool } from './tool-display'

export interface CodexAdapterDeps {
  spawn: SpawnCodex
}

const CLIENT_INFO = { name: 'harness', title: 'Harness', version: '0.1.0' }
/** Ask mode: Codex runs read-only and asks before anything that writes or reaches the network. P1.9 adds the others. */
const ASK_MODE = { approvalPolicy: 'on-request', sandbox: 'read-only' } as const
const NOT_SIGNED_IN = 'Codex is not signed in. Run `codex login` in a terminal, then send your prompt again.'
const STOPPED = 'Codex stopped before finishing the turn.'

const DECISIONS: Record<PermissionOutcome, ApprovalDecision> = {
  approve: 'accept',
  'approve-session': 'acceptForSession',
  deny: 'decline',
  cancelled: 'cancel',
}

function turnErrorText(error: TurnError | null): string | null {
  if (!error) return null
  if (error.codexErrorInfo === 'unauthorized') return NOT_SIGNED_IN
  return error.additionalDetails ? `${error.message}\n${error.additionalDetails}` : error.message
}

/**
 * Drives one Codex Session (a Codex thread) over `codex app-server` JSON-RPC, in Ask mode: each approval
 * request becomes a permission-requested event. If codex.exe exits, the next turn starts it again and
 * resumes the same thread.
 */
export function createCodexAdapter({ spawn }: CodexAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let connection: CodexConnection | null = null
  /** The handshake (initialize, then thread/start or thread/resume) of the running connection. */
  let ready: Promise<void> | null = null
  let threadId: string | null = null
  let nextId = 1
  const responses = new Map<RequestId, { resolve(result: unknown): void; reject(error: Error): void }>()
  let turnOpen = false
  /** The last error Codex reported without retrying, in case turn/completed carries none. */
  let lastError: string | null = null
  /** Tool calls seen this Session, so an approval request (which names only the item) can show its detail. */
  const tools = new Map<string, CodexTool>()
  /** Open permission requests, by request id; settling one answers Codex and reports permission-resolved. */
  const waiting = new Map<string, (outcome: PermissionOutcome) => void>()
  /** What the user approved for the rest of this Session: edits as a whole, shell commands one by one. */
  const approvedForSession = new Set<string>()

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    lastError = null
    events.push(event)
  }

  function request(to: CodexConnection, method: string, params: unknown): Promise<unknown> {
    const id = nextId++
    return new Promise((resolve, reject) => {
      responses.set(id, { resolve, reject })
      to.send({ id, method, params })
    })
  }

  function askPermission(id: RequestId, approvalKey: string, tool: CodexTool, toolCallId: string, title?: string | null): void {
    // Only the codex.exe that asked can take the answer; a restarted one never saw the request.
    const asker = connection
    const reply = (decision: ApprovalDecision) => {
      if (connection === asker) asker?.send({ id, result: { decision } })
    }
    if (approvedForSession.has(approvalKey)) return reply('acceptForSession')

    const requestId = String(id)
    waiting.set(requestId, (outcome) => {
      if (!waiting.delete(requestId)) return
      if (outcome === 'approve-session') approvedForSession.add(approvalKey)
      events.push({ type: 'permission-resolved', requestId, decision: outcome })
      reply(DECISIONS[outcome])
    })
    events.push({
      type: 'permission-requested',
      requestId,
      toolCallId,
      toolName: tool.toolName,
      detail: tool.detail,
      input: tool.input,
      ...(title ? { title } : {}),
    })
  }

  function onServerRequest(id: RequestId, method: string, params: unknown): void {
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const { itemId, command, commandActions, reason } = params as CommandApprovalParams
        const tool = command ? describeCommand(command, commandActions ?? [], cwd) : (tools.get(itemId) ?? describeCommand('', [], cwd))
        return askPermission(id, `Shell\n${tool.input.command}`, tool, itemId, reason)
      }
      case 'item/fileChange/requestApproval': {
        const { itemId, reason } = params as FileChangeApprovalParams
        const tool = tools.get(itemId) ?? { toolName: 'Edit', kind: 'edit', detail: '', input: {} }
        return askPermission(id, 'Edit', tool, itemId, reason)
      }
      default:
        // Questions, MCP elicitations, network permissions and the rest come in later slices.
        connection?.send({ id, error: { code: -32601, message: `Harness does not support ${method} yet.` } })
    }
  }

  function onNotification(method: string, params: Record<string, unknown>): void {
    if ('threadId' in params && params.threadId !== threadId) return // Subagent threads belong to P1.15.
    switch (method) {
      case 'item/agentMessage/delta':
        events.push({ type: 'message-delta', messageId: params.itemId as string, text: params.delta as string })
        return
      case 'item/started': {
        const item = params.item as ThreadItem
        const tool = describeCodexItem(item, cwd)
        if (!tool) return
        tools.set(item.id, tool)
        events.push({ type: 'tool-call-started', toolCallId: item.id, ...tool })
        return
      }
      case 'item/completed': {
        const item = params.item as ThreadItem
        if (item.type === 'agentMessage') {
          if (item.text !== '') events.push({ type: 'message-completed', messageId: item.id, text: item.text })
        } else if (tools.has(item.id)) {
          events.push({ type: 'tool-call-completed', toolCallId: item.id, ...codexItemResult(item) })
        }
        return
      }
      case 'serverRequest/resolved':
        // Codex withdrew a request (e.g. the turn ended) before the user answered it.
        waiting.get(String(params.requestId))?.('cancelled')
        return
      case 'error':
        if (!params.willRetry) lastError = turnErrorText(params.error as TurnError)
        return
      case 'turn/completed': {
        cancelOpenRequests()
        const turn = params.turn as Turn
        if (turn.status === 'completed') return endTurn({ type: 'turn-ended', outcome: 'success' })
        const fallback = turn.status === 'interrupted' ? 'The turn was interrupted.' : 'The turn failed.'
        return endTurn({ type: 'turn-ended', outcome: 'error', error: turnErrorText(turn.error) ?? lastError ?? fallback })
      }
    }
  }

  function receive(message: JsonRpcMessage): void {
    if ('method' in message) {
      if ('id' in message) onServerRequest(message.id, message.method, message.params)
      else onNotification(message.method, (message.params ?? {}) as Record<string, unknown>)
      return
    }
    const waiter = responses.get(message.id)
    responses.delete(message.id)
    if ('error' in message) waiter?.reject(new Error(message.error.message))
    else waiter?.resolve(message.result)
  }

  function cancelOpenRequests(): void {
    for (const settle of [...waiting.values()]) settle('cancelled')
  }

  async function pump(running: CodexConnection): Promise<void> {
    let stopped = STOPPED
    try {
      for await (const message of running.messages) receive(message)
    } catch (error) {
      stopped = error instanceof Error ? error.message : String(error)
    } finally {
      if (connection === running) {
        connection = null
        ready = null
      }
      cancelOpenRequests()
      for (const waiter of responses.values()) waiter.reject(new Error(stopped))
      responses.clear()
      endTurn({ type: 'turn-ended', outcome: 'error', error: stopped })
    }
  }

  async function handshake(running: CodexConnection): Promise<void> {
    await request(running, 'initialize', { clientInfo: CLIENT_INFO, capabilities: null })
    running.send({ method: 'initialized' })
    if (threadId) {
      await request(running, 'thread/resume', { threadId, cwd, ...ASK_MODE })
      return
    }
    const { thread } = (await request(running, 'thread/start', { cwd, ...ASK_MODE })) as { thread: { id: string } }
    threadId = thread.id
    events.push({ type: 'session-started', sessionId: thread.id })
  }

  function connect(): Promise<void> {
    const running = spawn({ cwd })
    connection = running
    void pump(running)
    return handshake(running).catch((error: unknown) => {
      // A failed handshake leaves nothing usable: the next turn starts codex.exe again.
      running.close()
      if (connection === running) {
        connection = null
        ready = null
      }
      throw error
    })
  }

  async function listThreads(dir: string): Promise<SessionSummary[]> {
    const temp = spawn({ cwd: dir })
    const waiters = new Map<RequestId, { resolve(result: unknown): void; reject(error: Error): void }>()
    let tempId = 1
    const ask = (method: string, params: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const id = tempId++
        waiters.set(id, { resolve, reject })
        temp.send({ id, method, params })
      })
    const reader = (async () => {
      try {
        for await (const message of temp.messages) {
          if ('method' in message || !('id' in message)) continue
          const waiter = waiters.get(message.id)
          waiters.delete(message.id)
          if ('error' in message) waiter?.reject(new Error(message.error.message))
          else waiter?.resolve(message.result)
        }
      } catch (error) {
        for (const waiter of waiters.values()) waiter.reject(error instanceof Error ? error : new Error(String(error)))
        waiters.clear()
      }
    })()
    try {
      await ask('initialize', { clientInfo: CLIENT_INFO, capabilities: null })
      temp.send({ method: 'initialized' })
      const result = (await ask('thread/list', { cwd: dir })) as {
        data?: { id: string; name?: string | null; preview?: string | null; updatedAt?: number }[]
      }
      return (result.data ?? [])
        .map((t) => {
          const raw = t.updatedAt ?? 0
          return {
            sessionId: t.id,
            name: t.name?.trim() || t.preview?.trim() || t.id,
            updatedAt: raw > 0 && raw < 1e12 ? raw * 1000 : raw,
          }
        })
        .sort((a, b) => b.updatedAt - a.updatedAt)
    } finally {
      temp.close()
      await reader.catch(() => {})
    }
  }

  return {
    events,
    async startSession(options) {
      cwd = options.cwd
      if (options.sessionId) threadId = options.sessionId
      ready = connect()
      // Errors surface on the first turn, which starts codex.exe again.
      await ready.catch(() => {})
    },
    listSessions(dir) {
      return listThreads(dir)
    },
    async startTurn(prompt) {
      if (!cwd) throw new Error('startTurn before startSession')
      turnOpen = true
      events.push({ type: 'turn-started' })
      try {
        ready ??= connect()
        await ready
        await request(connection!, 'turn/start', { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }] })
      } catch (error) {
        endTurn({ type: 'turn-ended', outcome: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    },
    respondToPermission(requestId, decision: PermissionDecision) {
      waiting.get(requestId)?.(decision)
    },
    close() {
      cancelOpenRequests()
      connection?.close()
      connection = null
      ready = null
      events.close()
    },
  }
}
