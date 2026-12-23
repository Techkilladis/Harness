import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentAdapter,
  AgentEvent,
  ImageAttachment,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  PermissionOutcome,
  SessionSummary,
  SlashCommand,
  UsageLevel,
} from '../../shared/agent'
import { imageExtension } from '../../shared/attachments'
import { CODEX_BUILTIN_COMMANDS, extractFileMentions, parseLeadingCommand } from '../../shared/composer'
import { EventQueue } from '../event-queue'
import { usageReporter } from '../usage-limit'
import {
  subagentName,
  type ApprovalDecision,
  type CodexConnection,
  type CodexRateLimits,
  type RateLimitWindow,
  type CommandApprovalParams,
  type FileChangeApprovalParams,
  type JsonRpcMessage,
  type RequestId,
  type SpawnCodex,
  type ThreadItem,
  type Turn,
  type TurnError,
} from './protocol'
import { codexItemResult, describeCodexItem, describeCommand, type CodexTool } from './tool-display'

export interface CodexAdapterDeps {
  spawn: SpawnCodex
  /** Where attached images are written for Codex's `localImage` input. Defaults to a Harness folder in the temp dir. */
  imageDir?: string
}

/** Writes an image where Codex can read it, named by its content so re-sending it reuses the file. */
function saveImage(dir: string, image: ImageAttachment): string {
  const bytes = Buffer.from(image.data, 'base64')
  const path = join(dir, `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${imageExtension(image.mimeType)}`)
  mkdirSync(dir, { recursive: true })
  if (!existsSync(path)) writeFileSync(path, bytes)
  return path
}

const CLIENT_INFO = { name: 'harness', title: 'Harness', version: '0.1.0' }
const CODEX_PERMISSION_MODES: Record<PermissionMode, { approvalPolicy: string; sandbox: string; sandboxPolicy: { type: string } }> = {
  ask: { approvalPolicy: 'on-request', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly' } },
  'auto-edit': { approvalPolicy: 'on-request', sandbox: 'workspace-write', sandboxPolicy: { type: 'workspaceWrite' } },
  plan: { approvalPolicy: 'on-request', sandbox: 'read-only', sandboxPolicy: { type: 'readOnly' } },
  'full-auto': { approvalPolicy: 'never', sandbox: 'danger-full-access', sandboxPolicy: { type: 'dangerFullAccess' } },
}
const NOT_SIGNED_IN = 'Codex is not signed in.'
const AT_USAGE_LIMIT = 'Codex has hit its usage limit.'
const STOPPED = 'Codex stopped before finishing the turn.'

const DECISIONS: Record<PermissionOutcome, ApprovalDecision> = {
  approve: 'accept',
  'approve-session': 'acceptForSession',
  deny: 'decline',
  cancelled: 'cancel',
}

type TurnFailure = { error: string; needsSignIn?: true; usageLimit?: true }

/** Codex reports a missing sign-in as `unauthorized`, or as an HTTP 401 (`{ httpConnectionFailed: { httpStatusCode: 401 } }`). */
const isUnauthorized = (info: unknown) =>
  info === 'unauthorized' ||
  (typeof info === 'object' &&
    info !== null &&
    Object.values(info).some((detail) => (detail as { httpStatusCode?: unknown } | null)?.httpStatusCode === 401))

/** The Codex version in the app-server's user agent ("harness/0.172.0 (Windows …) …"). */
const codexVersion = (userAgent: string | undefined): string | null => /^[^/\s]+\/(\d[^\s]*)/.exec(userAgent ?? '')?.[1] ?? null

/** A window at least this full counts as nearing the limit. */
const NEAR_PERCENT = 90

/** The usage level of the fullest window, and when that window resets. */
function codexUsage(limits: CodexRateLimits): { level: UsageLevel; resetsAt?: number } {
  const windows = [limits.primary, limits.secondary].filter((w): w is RateLimitWindow => w != null)
  const fullest = windows.reduce<RateLimitWindow | undefined>((a, b) => (a && a.usedPercent >= b.usedPercent ? a : b), undefined)
  const resetsAt = fullest?.resetsAt ? fullest.resetsAt * 1000 : undefined
  const used = fullest?.usedPercent ?? 0
  const level = limits.rateLimitReachedType != null || used >= 100 ? 'hit' : used >= NEAR_PERCENT ? 'near' : 'ok'
  return { level, ...(resetsAt ? { resetsAt } : {}) }
}

function turnFailure(error: TurnError | null): TurnFailure | null {
  if (!error) return null
  if (isUnauthorized(error.codexErrorInfo)) return { error: NOT_SIGNED_IN, needsSignIn: true }
  if (error.codexErrorInfo === 'usageLimitExceeded') return { error: AT_USAGE_LIMIT, usageLimit: true }
  return { error: error.additionalDetails ? `${error.message}\n${error.additionalDetails}` : error.message }
}

/**
 * Drives one Codex Session (a Codex thread) over `codex app-server` JSON-RPC. If codex.exe exits, the
 * next turn starts it again and resumes the same thread with the chosen model, effort and permission mode.
 */
export function createCodexAdapter({ spawn, imageDir = join(tmpdir(), 'harness-images') }: CodexAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let connection: CodexConnection | null = null
  /** The handshake (initialize, then thread/start or thread/resume) of the running connection. */
  let ready: Promise<void> | null = null
  let threadId: string | null = null
  let model: string | undefined
  let effort: string | undefined
  let permissionMode: PermissionMode = 'ask'
  let modeDirty = false
  let cachedModels: ModelOption[] = []
  let cachedCommands: SlashCommand[] = []
  /** Each listed skill's SKILL.md, which a prompt that uses the skill must name. */
  const skillPaths = new Map<string, string>()
  let nextId = 1
  const responses = new Map<RequestId, { resolve(result: unknown): void; reject(error: Error): void }>()
  let turnOpen = false
  /** The running turn's id, which turn/interrupt needs; null until Codex reports it. */
  let turnId: string | null = null
  /** interruptTurn came before Codex reported the turn's id: interrupt as soon as it does. */
  let interruptPending = false
  /** The last error Codex reported without retrying, in case turn/completed carries none. */
  let lastError: TurnFailure | null = null
  /** Tool calls seen this Session, so an approval request (which names only the item) can show its detail. */
  const tools = new Map<string, CodexTool>()
  /** Open permission requests, by request id; settling one answers Codex and reports permission-resolved. */
  const waiting = new Map<string, (outcome: PermissionOutcome) => void>()
  /** What the user approved for the rest of this Session: edits as a whole, shell commands one by one. */
  const approvedForSession = new Set<string>()
  /** Subagent threads seen this Session; a Subagent's id is its thread id. */
  const subagentThreads = new Set<string>()
  /** The Subagents that haven't ended yet, so each ends once. */
  const runningSubagents = new Set<string>()
  let capabilitiesReported = false
  const usage = usageReporter((event) => events.push(event))
  /** When the fullest usage window resets, from Codex's last report. */
  let limitResetsAt: number | undefined

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    turnId = null
    interruptPending = false
    lastError = null
    if (event.usageLimit) usage.report('hit', limitResetsAt)
    events.push(event)
  }

  function request(to: CodexConnection, method: string, params: unknown): Promise<unknown> {
    const id = nextId++
    return new Promise((resolve, reject) => {
      responses.set(id, { resolve, reject })
      to.send({ id, method, params })
    })
  }

  function sendInterrupt(): void {
    if (!connection || !turnId) {
      interruptPending = true
      return
    }
    interruptPending = false
    request(connection, 'turn/interrupt', { threadId, turnId }).catch(() => {})
  }

  function onTurnId(id: string): void {
    if (!turnOpen || turnId === id) return
    turnId = id
    if (interruptPending) sendInterrupt()
  }

  /** The Subagent a thread belongs to, if it isn't the Session's own thread. */
  const subagentOf = (thread: string | undefined) => (thread && subagentThreads.has(thread) ? { subagentId: thread } : {})

  function askPermission(
    id: RequestId,
    approvalKey: string,
    tool: CodexTool,
    toolCallId: string,
    title: string | null | undefined,
    thread: string | undefined,
  ): void {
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
      ...subagentOf(thread),
    })
  }

  function onServerRequest(id: RequestId, method: string, params: unknown): void {
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const { itemId, command, commandActions, reason, threadId: thread } = params as CommandApprovalParams
        const tool = command ? describeCommand(command, commandActions ?? [], cwd) : (tools.get(itemId) ?? describeCommand('', [], cwd))
        return askPermission(id, `Shell\n${tool.input.command}`, tool, itemId, reason, thread)
      }
      case 'item/fileChange/requestApproval': {
        const { itemId, reason, threadId: thread } = params as FileChangeApprovalParams
        const tool = tools.get(itemId) ?? { toolName: 'Edit', kind: 'edit', detail: '', input: {} }
        return askPermission(id, 'Edit', tool, itemId, reason, thread)
      }
      default:
        // Questions, MCP elicitations, network permissions and the rest come in later slices.
        connection?.send({ id, error: { code: -32601, message: `Harness does not support ${method} yet.` } })
    }
  }

  /** A thread item starting or finishing, on the Session's thread or (tagged with its id) a Subagent's. */
  function onItem(method: 'item/started' | 'item/completed', item: ThreadItem, tagged: { subagentId?: string }): void {
    if (method === 'item/started') {
      const tool = describeCodexItem(item, cwd)
      if (tool) {
        tools.set(item.id, tool)
        events.push({ type: 'tool-call-started', toolCallId: item.id, ...tagged, ...tool })
      }
    } else if (item.type === 'agentMessage') {
      if (item.text !== '') events.push({ type: 'message-completed', messageId: item.id, text: item.text, ...tagged })
    } else if (tools.has(item.id)) {
      events.push({ type: 'tool-call-completed', toolCallId: item.id, ...codexItemResult(item) })
    }
    // After its spawning tool call has started, so the Subagent has a call to nest in.
    if (item.type === 'subAgentActivity') onSubagentActivity(item)
  }

  function onSubagentActivity(item: Extract<ThreadItem, { type: 'subAgentActivity' }>): void {
    const id = item.agentThreadId
    if (item.kind === 'started' && !subagentThreads.has(id)) {
      subagentThreads.add(id)
      runningSubagents.add(id)
      events.push({ type: 'subagent-started', subagentId: id, toolCallId: item.id, name: subagentName(item.agentPath) })
    } else if (item.kind === 'completed' && runningSubagents.delete(id)) {
      events.push({ type: 'subagent-ended', subagentId: id, outcome: 'success' })
    } else if (item.kind === 'interrupted') {
      // Stopped, not failed: the Agent Panel shows it as stopped when the turn ends.
      runningSubagents.delete(id)
    }
  }

  function onNotification(method: string, params: Record<string, unknown>): void {
    if ('threadId' in params && params.threadId !== threadId) {
      // A Subagent's own turns and streaming leave the Session's turn alone.
      const thread = params.threadId as string
      if (!subagentThreads.has(thread)) return
      if (method === 'serverRequest/resolved') waiting.get(String(params.requestId))?.('cancelled')
      if (method === 'item/started' || method === 'item/completed') onItem(method, params.item as ThreadItem, { subagentId: thread })
      return
    }
    switch (method) {
      case 'turn/started':
        onTurnId((params.turn as Turn).id)
        return
      case 'item/agentMessage/delta':
        events.push({ type: 'message-delta', messageId: params.itemId as string, text: params.delta as string })
        return
      case 'item/started':
      case 'item/completed':
        return onItem(method, params.item as ThreadItem, {})
      case 'serverRequest/resolved':
        // Codex withdrew a request (e.g. the turn ended) before the user answered it.
        waiting.get(String(params.requestId))?.('cancelled')
        return
      case 'error':
        if (!params.willRetry) lastError = turnFailure(params.error as TurnError)
        return
      case 'account/rateLimits/updated': {
        const { level, resetsAt } = codexUsage(params.rateLimits as CodexRateLimits)
        limitResetsAt = resetsAt
        return usage.report(level, level === 'ok' ? undefined : resetsAt)
      }
      case 'turn/completed': {
        cancelOpenRequests()
        const turn = params.turn as Turn
        if (turn.status === 'completed') return endTurn({ type: 'turn-ended', outcome: 'success' })
        if (turn.status === 'interrupted') return endTurn({ type: 'turn-ended', outcome: 'interrupted' })
        return endTurn({ type: 'turn-ended', outcome: 'error', ...(turnFailure(turn.error) ?? lastError ?? { error: 'The turn failed.' }) })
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
    const init = (await request(running, 'initialize', { clientInfo: CLIENT_INFO, capabilities: null })) as { userAgent?: string }
    running.send({ method: 'initialized' })
    if (!capabilitiesReported) {
      capabilitiesReported = true
      events.push({
        type: 'capabilities',
        capabilities: { agentName: 'Codex', version: codexVersion(init.userAgent), images: true, resumeSessions: true },
      })
    }
    const { approvalPolicy, sandbox } = CODEX_PERMISSION_MODES[permissionMode]
    const extra = model ? { model } : {}
    if (threadId) {
      await request(running, 'thread/resume', { threadId, cwd, approvalPolicy, sandbox, ...extra })
      return
    }
    const { thread } = (await request(running, 'thread/start', { cwd, approvalPolicy, sandbox, ...extra })) as { thread: { id: string } }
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

  async function withTempConnection<T>(dir: string, run: (ask: (method: string, params: unknown) => Promise<unknown>) => Promise<T>): Promise<T> {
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
      return await run(ask)
    } finally {
      temp.close()
      await reader.catch(() => {})
    }
  }

  async function listThreads(dir: string): Promise<SessionSummary[]> {
    return withTempConnection(dir, async (ask) => {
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
    })
  }

  async function listCodexModels(): Promise<ModelOption[]> {
    if (cachedModels.length > 0) return cachedModels
    const parse = (raw: unknown): ModelOption[] => {
      const result = raw as {
        data?: {
          id?: string
          model?: string
          displayName?: string
          supportedReasoningEfforts?: { reasoningEffort: string }[]
          defaultReasoningEffort?: string
          isDefault?: boolean
        }[]
      }
      return (result.data ?? []).map((m) => ({
        id: m.model || m.id || '',
        label: m.displayName || m.model || m.id || '',
        efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort),
        ...(m.defaultReasoningEffort ? { defaultEffort: m.defaultReasoningEffort } : {}),
        ...(m.isDefault ? { isDefault: true } : {}),
      }))
    }
    if (ready) await ready.catch(() => {})
    const models = connection
      ? parse(await request(connection, 'model/list', {}))
      : await withTempConnection(cwd, async (ask) => parse(await ask('model/list', {})))
    cachedModels = models
    return models
  }

  async function listCodexCommands(): Promise<SlashCommand[]> {
    const parse = (raw: unknown): SlashCommand[] => {
      const result = raw as {
        data?: { skills?: { name?: string; description?: string; path?: string; enabled?: boolean }[] }[]
      }
      const skills: SlashCommand[] = []
      skillPaths.clear()
      for (const entry of result.data ?? []) {
        for (const skill of entry.skills ?? []) {
          if (skill.name && skill.enabled !== false) {
            // The menu shows the first of two skills with one name, so that is the one to run.
            if (skill.path && !skillPaths.has(skill.name)) skillPaths.set(skill.name, skill.path)
            skills.push({
              name: skill.name,
              ...(skill.description ? { description: skill.description } : {}),
              kind: 'skill',
            })
          }
        }
      }
      return [...skills, ...CODEX_BUILTIN_COMMANDS]
    }
    if (ready) await ready.catch(() => {})
    // Codex keeps its own skills cache, so a live connection is asked every time and new skills show up.
    if (!connection && cachedCommands.length > 0) return cachedCommands
    try {
      const commands = connection
        ? parse(await request(connection, 'skills/list', { cwds: [cwd] }))
        : await withTempConnection(cwd, async (ask) => parse(await ask('skills/list', { cwds: [cwd] })))
      cachedCommands = commands
      return commands
    } catch {
      return cachedCommands.length > 0 ? cachedCommands : [...CODEX_BUILTIN_COMMANDS]
    }
  }

  /** Codex reads `/name` as plain text: a skill runs from a `$name` mention plus a skill input naming its file. */
  async function skillInput(prompt: string): Promise<{ text: string; skill: { type: 'skill'; name: string; path: string }[] }> {
    const command = parseLeadingCommand(prompt)
    if (!command) return { text: prompt, skill: [] }
    if (cachedCommands.length === 0) await listCodexCommands()
    const path = skillPaths.get(command.name)
    if (!path) return { text: prompt, skill: [] }
    return { text: `$${command.name}${command.rest}`, skill: [{ type: 'skill', name: command.name, path }] }
  }

  function codexTextElements(prompt: string): { byteRange: { start: number; end: number }; placeholder: string }[] {
    const mentions = extractFileMentions(prompt)
    if (mentions.length === 0) return []
    const elements: { byteRange: { start: number; end: number }; placeholder: string }[] = []
    for (const file of mentions) {
      const token = `@${file}`
      const idx = prompt.indexOf(token)
      if (idx === -1) continue
      const start = Buffer.byteLength(prompt.slice(0, idx), 'utf8')
      const end = start + Buffer.byteLength(token, 'utf8')
      elements.push({ byteRange: { start, end }, placeholder: token })
    }
    return elements
  }

  return {
    events,
    async startSession(options) {
      cwd = options.cwd
      if (options.sessionId) threadId = options.sessionId
      if (options.model !== undefined) model = options.model
      if (options.effort !== undefined) effort = options.effort
      if (options.permissionMode !== undefined) permissionMode = options.permissionMode
      ready = connect()
      // Errors surface on the first turn, which starts codex.exe again.
      await ready.catch(() => {})
    },
    listSessions(dir) {
      return listThreads(dir)
    },
    listModels() {
      return listCodexModels()
    },
    listCommands() {
      return listCodexCommands()
    },
    async setModel(nextModel) {
      model = nextModel
    },
    async setEffort(nextEffort) {
      effort = nextEffort
    },
    async setPermissionMode(nextMode) {
      permissionMode = nextMode
      modeDirty = true
    },
    async startTurn(prompt, images = []) {
      if (!cwd) throw new Error('startTurn before startSession')
      turnOpen = true
      events.push({ type: 'turn-started' })
      try {
        ready ??= connect()
        await ready
        const mode = CODEX_PERMISSION_MODES[permissionMode]
        const { text, skill } = await skillInput(prompt)
        const params: Record<string, unknown> = {
          threadId,
          input: [
            { type: 'text', text, text_elements: codexTextElements(text) },
            ...skill,
            ...images.map((image) => ({ type: 'localImage', path: saveImage(imageDir, image) })),
          ],
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          ...(modeDirty ? { approvalPolicy: mode.approvalPolicy, sandboxPolicy: mode.sandboxPolicy } : {}),
        }
        modeDirty = false
        const { turn } = (await request(connection!, 'turn/start', params)) as { turn: Turn }
        onTurnId(turn.id)
      } catch (error) {
        endTurn({ type: 'turn-ended', outcome: 'error', error: error instanceof Error ? error.message : String(error) })
      }
    },
    respondToPermission(requestId, decision: PermissionDecision) {
      waiting.get(requestId)?.(decision)
    },
    interruptTurn() {
      // Codex withdraws open approval requests itself (serverRequest/resolved).
      if (turnOpen && !interruptPending) sendInterrupt()
    },
    close() {
      cancelOpenRequests()
      usage.close()
      connection?.close()
      connection = null
      ready = null
      events.close()
    },
  }
}
