import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  AgentAdapter,
  AgentEvent,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  PermissionOutcome,
  SessionSummary,
  SlashCommand,
  UsageLevel,
} from '../../shared/agent'
import { AGY_BUILTIN_COMMANDS, extractFileMentions } from '../../shared/composer'
import { EventQueue } from '../event-queue'
import { usageReporter } from '../usage-limit'
import {
  PROTOCOL_VERSION,
  type AcpConnection,
  type InitializeResult,
  type JsonRpcMessage,
  type PermissionOptionKind,
  type PermissionOutcome as AcpPermissionOutcome,
  type RequestId,
  type RequestPermissionParams,
  type SessionUpdate,
  type SpawnAcp,
  type StopReason,
  type ToolCall,
} from './acp'
import { acpToolOutput, describeAcpTool, sessionApprovalKey } from './tool-display'

export interface AntigravityAdapterDeps {
  spawn: SpawnAcp
  /** Optional path to Antigravity CLI's settings.json; when set, permission mode changes update `toolPermission`. */
  settingsPath?: string
  /** Runs `agy usage --json`. ACP reports no usage, so the adapter asks as the Session starts and after each turn. */
  readUsage?: () => Promise<AgyUsage>
}

/** The slice of `agy usage --json` Harness reads: quota buckets, each with what is left and when it refills. */
export interface AgyUsage {
  command: { data: { groups: { name: string; buckets: { id: string; remaining_fraction: number; reset_time: string }[] }[] } }
}

/** A bucket with at most this much left counts as nearing the limit (as Codex's 90% used). */
const NEAR_REMAINING = 0.1

/** The usage level of the emptiest bucket, and when it refills. */
function agyUsage(usage: AgyUsage): { level: UsageLevel; resetsAt?: number } {
  const buckets = usage.command.data.groups.flatMap((group) => group.buckets)
  const emptiest = buckets.reduce<(typeof buckets)[number] | undefined>((a, b) => (a && a.remaining_fraction <= b.remaining_fraction ? a : b), undefined)
  if (!emptiest) return { level: 'ok' }
  const level = emptiest.remaining_fraction <= 0 ? 'hit' : emptiest.remaining_fraction <= NEAR_REMAINING ? 'near' : 'ok'
  const resetsAt = Date.parse(emptiest.reset_time)
  return { level, ...(Number.isNaN(resetsAt) ? {} : { resetsAt }) }
}

const CLIENT_INFO = { name: 'harness', title: 'Harness', version: '0.1.0' }
/** Harness doesn't serve files or terminals to the Agent: agy uses its own tools. */
const CLIENT_CAPABILITIES = { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
const NOT_SIGNED_IN = 'Antigravity is not signed in.'
/** How long listing commands waits for agy's first list. */
const COMMANDS_WAIT_MS = 5000
const STOPPED = 'Antigravity stopped before finishing the turn.'
/** ACP's "authentication required" error code. */
const AUTH_REQUIRED = -32000

const STOP_ERRORS: Partial<Record<StopReason, string>> = {
  refusal: 'Antigravity refused to continue.',
  max_tokens: 'Antigravity reached its output limit before finishing.',
  max_turn_requests: 'Antigravity reached its limit of model requests for one turn.',
}

/** The option kinds that answer each decision, best first. */
const OPTION_KINDS: Record<PermissionDecision, PermissionOptionKind[]> = {
  approve: ['allow_once', 'allow_always'],
  'approve-session': ['allow_always', 'allow_once'],
  deny: ['reject_once', 'reject_always'],
}

const ACP_PERMISSION_MODES: Record<PermissionMode, string> = {
  ask: 'default',
  'auto-edit': 'accept-edits',
  plan: 'plan',
  'full-auto': 'auto',
}

const ACP_TOOL_PERMISSIONS: Record<PermissionMode, string> = {
  ask: 'request-review',
  'auto-edit': 'request-review',
  plan: 'request-review',
  'full-auto': 'always-proceed',
}

function writeAgyToolPermission(settingsPath: string, mode: PermissionMode): void {
  let settings: Record<string, unknown> = {}
  try {
    settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
  } catch {
    // Missing or unreadable file: start a minimal settings object.
  }
  const nextPermission = ACP_TOOL_PERMISSIONS[mode]
  if (settings.toolPermission === nextPermission) return
  settings.toolPermission = nextPermission
  mkdirSync(dirname(settingsPath), { recursive: true })
  const temp = `${settingsPath}.tmp`
  writeFileSync(temp, JSON.stringify(settings, null, 2))
  renameSync(temp, settingsPath)
}

interface AcpConfigOption {
  id: string
  category?: string
  currentValue?: string
  options?: { value: string; name?: string }[]
}

interface AcpSessionResponse {
  sessionId?: string
  models?: {
    currentModelId?: string
    availableModels?: { modelId: string; name?: string }[]
  }
  configOptions?: AcpConfigOption[]
}

function findModelConfig(response: AcpSessionResponse): AcpConfigOption | undefined {
  return response.configOptions?.find((opt) => opt.category === 'model' || opt.id === 'model')
}

function findEffortConfig(response: AcpSessionResponse): AcpConfigOption | undefined {
  return response.configOptions?.find(
    (opt) => opt.category === 'thought_level' || opt.id === 'thought_level' || opt.id === 'effort' || opt.id === 'reasoning_effort',
  )
}

function mapAcpModels(response: AcpSessionResponse): ModelOption[] {
  const effortConfig = findEffortConfig(response)
  const efforts = (effortConfig?.options ?? []).map((o) => o.value)
  const modelConfig = findModelConfig(response)
  if (modelConfig?.options && modelConfig.options.length > 0) {
    return modelConfig.options.map((m) => ({
      id: m.value,
      label: m.name || m.value,
      efforts,
      ...(effortConfig?.currentValue ? { defaultEffort: effortConfig.currentValue } : {}),
      ...(modelConfig.currentValue === m.value ? { isDefault: true } : {}),
    }))
  }
  const available = response.models?.availableModels
  if (!available || available.length === 0) return []
  return available.map((m) => ({
    id: m.modelId,
    label: m.name || m.modelId,
    efforts,
  }))
}

class AcpError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message)
  }
}

const failure = (error: unknown): { error: string; needsSignIn?: true } =>
  error instanceof AcpError && error.code === AUTH_REQUIRED
    ? { error: NOT_SIGNED_IN, needsSignIn: true }
    : { error: error instanceof Error ? error.message : String(error) }

/**
 * Drives one Antigravity Session over `agy acp` (Agent Client Protocol v1), in agy's default mode: it asks
 * before edits and commands as the user's agy permission settings say, and each request becomes a
 * permission-requested event. agy 1.6.1 offers only "allow once" and "reject once", so "approve for this
 * session" is Harness's own allowlist (it still picks agy's "allow always" if one is offered). Capabilities come from the initialize handshake. If agy.exe exits, the next turn starts
 * it again and resumes the same Session.
 */
export function createAntigravityAdapter({ spawn, settingsPath, readUsage }: AntigravityAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let connection: AcpConnection | null = null
  /** The handshake (initialize, then session/new, /resume or /load) of the running connection. */
  let ready: Promise<void> | null = null
  let sessionId: string | null = null
  let model: string | undefined
  let effort: string | undefined
  let permissionMode: PermissionMode = 'ask'
  let cachedModels: ModelOption[] = []
  let cachedCommands: SlashCommand[] = []
  /** agy sends its commands and skills just after the Session opens; resolves with the first list. */
  let commandsArrived = () => {}
  const commandsKnown = new Promise<void>((resolve) => (commandsArrived = resolve))
  let hasModelConfigOption = false
  let modelConfigId = 'model'
  let effortConfigId = 'thought_level'
  let capabilitiesReported = false
  const usage = usageReporter((event) => events.push(event))
  /** While session/load replays history, its updates are not new events. */
  let loading = false
  let nextId = 1
  const responses = new Map<RequestId, { resolve(result: unknown): void; reject(error: Error): void }>()
  let turnOpen = false
  /** The assistant message being streamed: ACP sends chunks only, so Harness completes it itself. */
  let message: { key: string | null; id: string; text: string } | null = null
  const runId = randomUUID().slice(0, 8)
  let messageCount = 0
  /** Tool calls seen this Session, with every update merged in. */
  const tools = new Map<string, ToolCall>()
  const finished = new Set<string>()
  /** Open permission requests, by request id; settling one answers agy and reports permission-resolved. */
  const waiting = new Map<string, (outcome: PermissionOutcome) => void>()
  /** What the user approved for the rest of this Session: a tool, or for the shell, one exact command. */
  const approvedForSession = new Set<string>()
  /**
   * Running Subagents, by id (the invoke_subagent call that spawned each one), oldest first. agy's spawn call
   * finishes at once, so a Subagent counts as running until the turn ends.
   */
  const subagents = new Map<string, { conversation: string | null }>()
  /** A Subagent's own tool call ids start with its conversation id and a colon: conversation → Subagent id. */
  const subagentConversations = new Map<string, string>()

  function completeMessage(): void {
    if (message?.text) events.push({ type: 'message-completed', messageId: message.id, text: message.text })
    message = null
  }

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    completeMessage()
    cancelOpenRequests()
    // agy reports no Subagent ending: they finish with a successful turn. Otherwise the Agent Panel shows them stopped.
    if (event.outcome === 'success') for (const subagentId of subagents.keys()) endSubagent(subagentId, 'success')
    subagents.clear()
    events.push(event)
    void checkUsage()
  }

  /** Asks agy for its quota; a failed check just leaves the last report standing. */
  async function checkUsage(): Promise<void> {
    if (!readUsage) return
    try {
      const { level, resetsAt } = agyUsage(await readUsage())
      usage.report(level, level === 'ok' ? undefined : resetsAt)
    } catch {}
  }

  function endSubagent(subagentId: string, outcome: 'success' | 'error'): void {
    if (subagents.delete(subagentId)) events.push({ type: 'subagent-ended', subagentId, outcome })
  }

  /**
   * The Subagent that made a tool call, from its id's conversation prefix. agy doesn't say which spawn a
   * conversation came from, so a new one goes to the oldest running Subagent that has none yet.
   */
  function claimSubagent(toolCallId: string): string | undefined {
    const colon = toolCallId.indexOf(':')
    if (colon < 0) return undefined
    const conversation = toolCallId.slice(0, colon)
    const known = subagentConversations.get(conversation)
    if (known) return known
    const unclaimed = [...subagents].find(([, subagent]) => subagent.conversation === null)
    if (!unclaimed) return undefined
    unclaimed[1].conversation = conversation
    subagentConversations.set(conversation, unclaimed[0])
    return unclaimed[0]
  }

  function request(to: AcpConnection, method: string, params: unknown): Promise<unknown> {
    const id = nextId++
    return new Promise((resolve, reject) => {
      responses.set(id, { resolve, reject })
      to.send({ id, method, params })
    })
  }

  /** Folds a tool call report into what Harness knows of it, starting and finishing it as it goes. */
  function onToolCall(update: ToolCall): ToolCall {
    const known = tools.get(update.toolCallId)
    const call = { ...known, ...update }
    tools.set(call.toolCallId, call)
    if (!known) {
      completeMessage()
      const subagentId = claimSubagent(call.toolCallId)
      events.push({ type: 'tool-call-started', toolCallId: call.toolCallId, ...(subagentId ? { subagentId } : {}), ...describeAcpTool(call, cwd) })
      if (call.name === 'invoke_subagent') {
        subagents.set(call.toolCallId, { conversation: null })
        const role = call.rawInput?.Role
        events.push({ type: 'subagent-started', subagentId: call.toolCallId, toolCallId: call.toolCallId, name: typeof role === 'string' && role ? role : 'unnamed' })
      }
    }
    if ((call.status === 'completed' || call.status === 'failed') && !finished.has(call.toolCallId)) {
      finished.add(call.toolCallId)
      events.push({ type: 'tool-call-completed', toolCallId: call.toolCallId, output: acpToolOutput(call), isError: call.status === 'failed' })
      if (call.status === 'failed') endSubagent(call.toolCallId, 'error')
    }
    return call
  }

  function onMessageChunk({ content, messageId }: Extract<SessionUpdate, { sessionUpdate: 'agent_message_chunk' }>): void {
    if (content.type !== 'text' || !content.text) return
    const key = messageId ?? null
    if (message && message.key !== key) completeMessage()
    message ??= { key, id: `message-${runId}-${++messageCount}`, text: '' }
    message.text += content.text
    events.push({ type: 'message-delta', messageId: message.id, text: content.text })
  }

  function onUpdate(update: SessionUpdate): void {
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        return onMessageChunk(update as Extract<SessionUpdate, { sessionUpdate: 'agent_message_chunk' }>)
      case 'available_commands_update': {
        const list = (update as Extract<SessionUpdate, { sessionUpdate: 'available_commands_update' }>).availableCommands ?? []
        cachedCommands = list.map((cmd) => ({
          name: cmd.name,
          ...(cmd.description ? { description: cmd.description } : {}),
          kind: AGY_BUILTIN_COMMANDS.has(cmd.name) ? ('command' as const) : ('skill' as const),
        }))
        commandsArrived()
        return
      }
      case 'tool_call':
      case 'tool_call_update':
        onToolCall(update as ToolCall)
        return
      // Thoughts, plans, usage and titles come in later slices.
    }
  }

  function askPermission(id: RequestId, { toolCall, options }: RequestPermissionParams): void {
    // Only the agy.exe that asked can take the answer; a restarted one never saw the request.
    const asker = connection
    const reply = (outcome: AcpPermissionOutcome) => {
      if (connection === asker) asker?.send({ id, result: { outcome } })
    }
    const choose = (decision: PermissionDecision): AcpPermissionOutcome => {
      const option = OPTION_KINDS[decision].map((kind) => options.find((o) => o.kind === kind)).find(Boolean)
      return option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' }
    }

    const call = onToolCall(toolCall)
    const tool = describeAcpTool(call, cwd)
    const approvalKey = sessionApprovalKey(call)
    if (approvedForSession.has(approvalKey)) return reply(choose('approve'))

    const requestId = String(id)
    waiting.set(requestId, (outcome) => {
      if (!waiting.delete(requestId)) return
      if (outcome === 'approve-session') approvedForSession.add(approvalKey)
      events.push({ type: 'permission-resolved', requestId, decision: outcome })
      reply(outcome === 'cancelled' ? { outcome: 'cancelled' } : choose(outcome))
    })
    const subagentId = claimSubagent(call.toolCallId)
    events.push({
      type: 'permission-requested',
      requestId,
      toolCallId: toolCall.toolCallId,
      toolName: tool.toolName,
      detail: tool.detail,
      input: tool.input,
      ...(subagentId ? { subagentId } : {}),
    })
  }

  function receive(incoming: JsonRpcMessage): void {
    if ('method' in incoming) {
      const params = (incoming.params ?? {}) as { sessionId?: string; update?: SessionUpdate }
      if ('id' in incoming) {
        if (incoming.method === 'session/request_permission') return askPermission(incoming.id, incoming.params as RequestPermissionParams)
        // File system, terminals and the rest Harness doesn't offer (see CLIENT_CAPABILITIES).
        connection?.send({ id: incoming.id, error: { code: -32601, message: `Harness does not support ${incoming.method}.` } })
        return
      }
      if (incoming.method !== 'session/update' || !params.update) return
      // The command list can come before the Session's id is known, or while its history loads; it still counts.
      const isCommandList = params.update.sessionUpdate === 'available_commands_update'
      if (isCommandList ? !sessionId || params.sessionId === sessionId : params.sessionId === sessionId && !loading) onUpdate(params.update)
      return
    }
    const waiter = responses.get(incoming.id)
    responses.delete(incoming.id)
    if ('error' in incoming) waiter?.reject(new AcpError(incoming.error.message, incoming.error.code))
    else waiter?.resolve(incoming.result)
  }

  function cancelOpenRequests(): void {
    for (const settle of [...waiting.values()]) settle('cancelled')
  }

  async function pump(running: AcpConnection): Promise<void> {
    let stopped = STOPPED
    try {
      for await (const incoming of running.messages) receive(incoming)
    } catch (error) {
      stopped = error instanceof Error ? error.message : String(error)
    } finally {
      // A connection Harness let go of (closed, or a failed handshake) reports its own error.
      const unexpected = connection === running
      if (unexpected) {
        connection = null
        ready = null
      }
      cancelOpenRequests()
      for (const waiter of responses.values()) waiter.reject(new Error(stopped))
      responses.clear()
      if (unexpected) endTurn({ type: 'turn-ended', outcome: 'error', error: stopped })
    }
  }

  function recordAcpModels(response: AcpSessionResponse): void {
    const modelConfig = findModelConfig(response)
    if (modelConfig) {
      hasModelConfigOption = true
      modelConfigId = modelConfig.id
    }
    const effortConfig = findEffortConfig(response)
    if (effortConfig) effortConfigId = effortConfig.id
    const mapped = mapAcpModels(response)
    if (mapped.length > 0) cachedModels = mapped
  }

  function applyModel(running: AcpConnection, nextModel: string): Promise<unknown> {
    if (hasModelConfigOption) {
      return request(running, 'session/set_config_option', { sessionId, configId: modelConfigId, value: nextModel })
    }
    return request(running, 'session/set_model', { sessionId, modelId: nextModel })
  }

  async function applySessionSettings(running: AcpConnection): Promise<void> {
    if (!sessionId) return
    if (model) await applyModel(running, model).catch(() => {})
    if (effort) await request(running, 'session/set_config_option', { sessionId, configId: effortConfigId, value: effort }).catch(() => {})
    if (permissionMode !== 'ask') await request(running, 'session/set_mode', { sessionId, modeId: ACP_PERMISSION_MODES[permissionMode] }).catch(() => {})
  }

  async function handshake(running: AcpConnection): Promise<void> {
    const init = (await request(running, 'initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: CLIENT_CAPABILITIES,
      clientInfo: CLIENT_INFO,
    })) as InitializeResult
    const agent = init.agentCapabilities ?? {}
    const canResume = Boolean(agent.sessionCapabilities?.resume)
    if (!capabilitiesReported) {
      capabilitiesReported = true
      events.push({
        type: 'capabilities',
        capabilities: {
          agentName: init.agentInfo?.name ?? 'Antigravity',
          version: init.agentInfo?.version ?? null,
          images: Boolean(agent.promptCapabilities?.image),
          resumeSessions: canResume || Boolean(agent.loadSession),
        },
      })
    }

    const session = { cwd, mcpServers: [] }
    if (sessionId && canResume) {
      const resumed = (await request(running, 'session/resume', { sessionId, ...session })) as AcpSessionResponse
      if (resumed) recordAcpModels(resumed)
      await applySessionSettings(running)
      return
    }
    if (sessionId && agent.loadSession) {
      loading = true
      try {
        const loaded = (await request(running, 'session/load', { sessionId, ...session })) as AcpSessionResponse
        if (loaded) recordAcpModels(loaded)
        await applySessionSettings(running)
      } finally {
        loading = false
      }
      return
    }
    const created = (await request(running, 'session/new', session)) as AcpSessionResponse & { sessionId: string }
    sessionId = created.sessionId
    events.push({ type: 'session-started', sessionId: created.sessionId })
    recordAcpModels(created)
    await applySessionSettings(running)
  }

  function connect(): Promise<void> {
    const running = spawn({ cwd })
    connection = running
    void pump(running)
    return handshake(running).catch((error: unknown) => {
      // A failed handshake leaves nothing usable: the next turn starts agy.exe again.
      if (connection === running) {
        connection = null
        ready = null
      }
      running.close()
      throw error
    })
  }

  function onPromptEnded(stopReason: StopReason): void {
    if (stopReason === 'cancelled') return endTurn({ type: 'turn-ended', outcome: 'interrupted' })
    const error = STOP_ERRORS[stopReason]
    endTurn(error ? { type: 'turn-ended', outcome: 'error', error } : { type: 'turn-ended', outcome: 'success' })
  }

  async function listAcpSessions(dir: string): Promise<SessionSummary[]> {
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
        for await (const incoming of temp.messages) {
          if ('method' in incoming || !('id' in incoming)) continue
          const waiter = waiters.get(incoming.id)
          waiters.delete(incoming.id)
          if ('error' in incoming) waiter?.reject(new AcpError(incoming.error.message, incoming.error.code))
          else waiter?.resolve(incoming.result)
        }
      } catch (error) {
        for (const waiter of waiters.values()) waiter.reject(error instanceof Error ? error : new Error(String(error)))
        waiters.clear()
      }
    })()
    try {
      await ask('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: CLIENT_CAPABILITIES, clientInfo: CLIENT_INFO })
      const result = (await ask('session/list', { cwd: dir })) as {
        sessions?: { sessionId: string; title?: string | null; updatedAt?: string | null }[]
      }
      return (result.sessions ?? [])
        .map((s) => ({
          sessionId: s.sessionId,
          name: s.title?.trim() || s.sessionId,
          updatedAt: s.updatedAt ? Date.parse(s.updatedAt) || 0 : 0,
        }))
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
      if (options.sessionId) sessionId = options.sessionId
      if (options.model !== undefined) model = options.model
      if (options.effort !== undefined) effort = options.effort
      if (options.permissionMode !== undefined) permissionMode = options.permissionMode
      if (settingsPath) writeAgyToolPermission(settingsPath, permissionMode)
      ready = connect()
      // Errors surface on the first turn, which starts agy.exe again.
      await Promise.all([ready.catch(() => {}), checkUsage()])
    },
    listSessions(dir) {
      return listAcpSessions(dir)
    },
    async listModels() {
      if (ready) await ready.catch(() => {})
      return cachedModels
    },
    async listCommands() {
      if (ready) await ready.catch(() => {})
      if (cachedCommands.length === 0 && connection) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([commandsKnown, new Promise((resolve) => (timer = setTimeout(resolve, COMMANDS_WAIT_MS)))])
        clearTimeout(timer)
      }
      return cachedCommands
    },
    async setModel(nextModel) {
      model = nextModel
      if (ready) await ready.catch(() => {})
      if (connection && sessionId) {
        await applyModel(connection, nextModel)
      }
    },
    async setEffort(nextEffort) {
      effort = nextEffort
      if (ready) await ready.catch(() => {})
      if (connection && sessionId) {
        await request(connection, 'session/set_config_option', { sessionId, configId: effortConfigId, value: nextEffort })
      }
    },
    async setPermissionMode(nextMode) {
      permissionMode = nextMode
      if (settingsPath) writeAgyToolPermission(settingsPath, nextMode)
      if (ready) await ready.catch(() => {})
      if (connection && sessionId) {
        await request(connection, 'session/set_mode', { sessionId, modeId: ACP_PERMISSION_MODES[nextMode] })
      }
    },
    async startTurn(prompt, images = []) {
      if (!cwd) throw new Error('startTurn before startSession')
      turnOpen = true
      events.push({ type: 'turn-started' })
      try {
        ready ??= connect()
        await ready
      } catch (error) {
        return endTurn({ type: 'turn-ended', outcome: 'error', ...failure(error) })
      }
      // session/prompt answers only when the turn is over, so it isn't awaited: permission requests
      // arrive (and need answers) before it does.
      const mentions = extractFileMentions(prompt)
      const blocks: (
        | { type: 'text'; text: string }
        | { type: 'image'; mimeType: string; data: string }
        | { type: 'resource_link'; uri: string; name: string }
      )[] = [
        { type: 'text', text: prompt },
        ...images.map(({ mimeType, data }) => ({ type: 'image' as const, mimeType, data })),
        ...mentions.map((file) => {
          const full = isAbsolute(file) ? file : resolve(cwd, file)
          return { type: 'resource_link' as const, uri: pathToFileURL(full).href, name: file }
        }),
      ]
      request(connection!, 'session/prompt', { sessionId, prompt: blocks }).then(
        (result) => onPromptEnded((result as { stopReason: StopReason }).stopReason),
        (error: unknown) => endTurn({ type: 'turn-ended', outcome: 'error', ...failure(error) }),
      )
    },
    respondToPermission(requestId, decision: PermissionDecision) {
      waiting.get(requestId)?.(decision)
    },
    interruptTurn() {
      if (!turnOpen || !connection || !sessionId) return
      // ACP: the client answers its own open permission requests as cancelled, and agy then answers
      // session/prompt with stopReason "cancelled".
      cancelOpenRequests()
      connection.send({ method: 'session/cancel', params: { sessionId } })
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
