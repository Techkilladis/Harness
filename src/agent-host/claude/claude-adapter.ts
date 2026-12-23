import type {
  CanUseTool,
  EffortLevel,
  ModelInfo,
  Options,
  PermissionMode as SDKPermissionMode,
  PermissionResult,
  SDKMessage,
  SDKRateLimitInfo,
  SDKSessionInfo,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AgentAdapter,
  AgentEvent,
  ImageAttachment,
  ModelOption,
  PermissionMode,
  PermissionOutcome,
  SessionSummary,
  SlashCommand,
  UsageLevel,
} from '../../shared/agent'
import { EventQueue } from '../event-queue'
import { usageReporter } from '../usage-limit'
import { describeClaudeTool, sessionApprovalKey } from './tool-display'

/** One running claude.exe process: its messages, and a way to stop and configure it. */
export type ClaudeSession = AsyncIterable<SDKMessage> & {
  close(): void
  interrupt?(): Promise<unknown>
  supportedModels?(): Promise<ModelInfo[]>
  supportedCommands?(): Promise<{ name: string; description?: string; builtin?: boolean }[]>
  setModel?(model?: string): Promise<void>
  setPermissionMode?(mode: SDKPermissionMode): Promise<unknown>
  applyFlagSettings?(settings: { effortLevel?: EffortLevel | null }): Promise<void>
  initializationResult?(): Promise<{ claude_code_version?: string }>
}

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

const NOT_SIGNED_IN = 'Claude Code is not signed in.'
const AT_USAGE_LIMIT = 'Claude Code has hit its usage limit.'
const DENIED = 'The user denied this tool call.'
const CANCELLED = 'The turn stopped before the user answered this permission request.'

/** Claude Code warns as the account nears a limit ("allowed_warning") and refuses once it hits one. */
const USAGE_LEVELS: Record<SDKRateLimitInfo['status'], UsageLevel> = {
  allowed: 'ok',
  allowed_warning: 'near',
  rejected: 'hit',
}
const USAGE_RANK: Record<UsageLevel, number> = { ok: 0, near: 1, hit: 2 }

const CLAUDE_PERMISSION_MODES: Record<PermissionMode, SDKPermissionMode> = {
  ask: 'default',
  'auto-edit': 'acceptEdits',
  plan: 'plan',
  'full-auto': 'bypassPermissions',
}

function mapClaudeModels(models: ModelInfo[]): ModelOption[] {
  return models.map((m) => ({
    id: m.value,
    label: m.displayName || m.value,
    efforts: m.supportsEffort === false ? [] : [...(m.supportedEffortLevels ?? [])],
  }))
}

/** A tool_result block's content: a string, or text (and other) blocks. */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .flatMap((block: { type?: string; text?: string }) => (block.type === 'text' && block.text ? [block.text] : []))
    .join('\n')
}

/** A prompt as Claude Code takes it: plain text, or inline base64 image blocks followed by the text. */
function promptContent(prompt: string, images: readonly ImageAttachment[]): SDKUserMessage['message']['content'] {
  if (images.length === 0) return prompt
  return [
    ...images.map((image) => ({
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: image.mimeType, data: image.data },
    })),
    ...(prompt ? [{ type: 'text' as const, text: prompt }] : []),
  ]
}

/**
 * Drives one Claude Code Session over the Agent SDK's streaming-input mode. If claude.exe exits, the
 * next turn starts it again, resuming the same Session with the chosen model, effort and permission mode.
 */
export function createClaudeAdapter({ query, claudePath, listSessions }: ClaudeAdapterDeps): AgentAdapter {
  const events = new EventQueue<AgentEvent>()
  let cwd = ''
  let session: ClaudeSession | null = null
  let prompts = new EventQueue<SDKUserMessage>()
  let sessionId: string | null = null
  let model: string | undefined
  let effort: string | undefined
  let permissionMode: PermissionMode = 'ask'
  let cachedModels: ModelOption[] = []
  let cachedCommands: SlashCommand[] = []
  let turnOpen = false
  /** Set by interruptTurn until the turn ends: Claude Code then reports it as error_during_execution. */
  let interrupting = false
  /** The CLI refused the turn: not signed in, or at the usage limit. Its own message isn't a reply. */
  let refused: 'sign-in' | 'usage-limit' | null = null
  let capabilitiesReported = false
  const usage = usageReporter((event) => events.push(event))
  /** The last report for each usage window. */
  const usageWindows = new Map<string, { level: UsageLevel; resetsAt?: number }>()
  let streamingMessageId = ''
  /** Open permission requests, by request id; settling one reports permission-resolved straight away. */
  const waiting = new Map<string, (outcome: PermissionOutcome) => void>()
  /** What the user approved for the rest of this Session (see sessionApprovalKey). */
  const approvedForSession = new Set<string>()
  /** Running Subagents: the Agent tool call that spawned each one → its task id (the Subagent's id). */
  const subagents = new Map<string, string>()
  /** Tool calls a Subagent made → that Subagent's id, so its permission requests can name it. */
  const subagentTools = new Map<string, string>()

  /** Once per Session: from the SDK's initialize answer as the Session starts, else from the first system/init. */
  function reportCapabilities(version: string | undefined): void {
    if (capabilitiesReported) return
    capabilitiesReported = true
    events.push({ type: 'capabilities', capabilities: { agentName: 'Claude Code', version: version || null, images: true, resumeSessions: true } })
  }

  function endTurn(event: Extract<AgentEvent, { type: 'turn-ended' }>): void {
    if (!turnOpen) return
    turnOpen = false
    const interrupted = interrupting && event.outcome === 'error' && !refused
    refused = null
    interrupting = false
    if (event.usageLimit) usage.report('hit', [...usageWindows.values()].find((w) => w.level === 'hit')?.resetsAt)
    events.push(interrupted ? { type: 'turn-ended', outcome: 'interrupted' } : event)
  }

  const canUseTool: CanUseTool = async (toolName, input, { signal, suggestions, toolUseID, title }) => {
    const approvalKey = sessionApprovalKey(toolName, input)
    if (approvedForSession.has(approvalKey)) return { behavior: 'allow', updatedInput: input }

    const requestId = toolUseID
    const subagentId = subagentTools.get(toolUseID)
    events.push({
      type: 'permission-requested',
      requestId,
      toolCallId: toolUseID,
      toolName,
      detail: describeClaudeTool(toolName, input, cwd).detail,
      input,
      ...(title ? { title } : {}),
      ...(subagentId ? { subagentId } : {}),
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
    // A Subagent's traffic names the Agent tool call that spawned it; one Harness didn't see start is skipped.
    let subagentId: string | undefined
    if ('parent_tool_use_id' in message && message.parent_tool_use_id !== null) {
      subagentId = subagents.get(message.parent_tool_use_id)
      if (!subagentId || message.type === 'stream_event') return
    }
    const tagged = subagentId ? { subagentId } : {}

    switch (message.type) {
      case 'system':
        if (message.subtype === 'task_started' && message.task_type === 'local_agent' && message.tool_use_id) {
          subagents.set(message.tool_use_id, message.task_id)
          events.push({ type: 'subagent-started', subagentId: message.task_id, toolCallId: message.tool_use_id, name: message.description })
        }
        if (message.subtype === 'task_notification' && message.tool_use_id && subagents.get(message.tool_use_id) === message.task_id) {
          subagents.delete(message.tool_use_id)
          events.push({ type: 'subagent-ended', subagentId: message.task_id, outcome: message.status === 'completed' ? 'success' : 'error' })
        }
        if (message.subtype === 'init') {
          reportCapabilities(message.claude_code_version)
          if (message.session_id !== sessionId) {
            sessionId = message.session_id
            events.push({ type: 'session-started', sessionId })
          }
          const init = message as unknown as {
            slash_commands?: string[]
            terminal_slash_commands?: string[]
            skills?: string[]
          }
          // Skills are listed among the slash commands too.
          const skills = new Set(init.skills ?? [])
          const known = new Map(cachedCommands.map((c) => [c.name, c]))
          const merged: SlashCommand[] = []
          for (const name of new Set([...(init.slash_commands ?? []), ...skills])) {
            const { description, kind } = known.get(name) ?? {}
            merged.push({ name, ...(description ? { description } : {}), kind: skills.has(name) ? 'skill' : (kind ?? 'command') })
          }
          for (const name of init.terminal_slash_commands ?? []) merged.push({ name, kind: 'command', terminalOnly: true })
          if (merged.length > 0) cachedCommands = merged
        }
        return
      case 'rate_limit_event': {
        // Each event speaks for one window (five-hour, weekly…); the most limited one sets the level.
        const { status, resetsAt, rateLimitType = 'unknown' } = message.rate_limit_info
        usageWindows.set(rateLimitType, { level: USAGE_LEVELS[status], ...(resetsAt ? { resetsAt: resetsAt * 1000 } : {}) })
        // Another window's warning counts only until that window resets.
        const current = [...usageWindows].filter(([type, w]) => type === rateLimitType || !w.resetsAt || w.resetsAt > Date.now())
        const worst = current.map(([, w]) => w).reduce((a, b) => (USAGE_RANK[b.level] > USAGE_RANK[a.level] ? b : a))
        usage.report(worst.level, worst.resetsAt)
        return
      }
      case 'stream_event': {
        const event = message.event
        if (event.type === 'message_start') streamingMessageId = event.message.id
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          events.push({ type: 'message-delta', messageId: streamingMessageId, text: event.delta.text })
        }
        return
      }
      case 'assistant': {
        if (message.error === 'authentication_failed' || message.error === 'rate_limit') {
          refused = message.error === 'rate_limit' ? 'usage-limit' : 'sign-in'
          return
        }
        const content = message.message.content
        const text = content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
        if (text !== '') events.push({ type: 'message-completed', messageId: message.message.id, text, ...tagged })
        for (const block of content) {
          if (block.type !== 'tool_use') continue
          const input = (block.input ?? {}) as Record<string, unknown>
          if (subagentId) subagentTools.set(block.id, subagentId)
          events.push({
            type: 'tool-call-started',
            toolCallId: block.id,
            ...tagged,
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
        if (refused === 'sign-in') {
          endTurn({ type: 'turn-ended', outcome: 'error', error: NOT_SIGNED_IN, needsSignIn: true })
        } else if (refused === 'usage-limit') {
          endTurn({ type: 'turn-ended', outcome: 'error', error: AT_USAGE_LIMIT, usageLimit: true })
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
    const running = query({
      prompt: prompts,
      options: {
        cwd,
        pathToClaudeCodeExecutable: claudePath,
        includePartialMessages: true,
        permissionMode: CLAUDE_PERMISSION_MODES[permissionMode],
        // Required by the SDK so switching to bypassPermissions (Full auto) later works on the same session.
        allowDangerouslySkipPermissions: true,
        ...(model ? { model } : {}),
        ...(effort ? { effort: effort as EffortLevel } : {}),
        canUseTool,
        ...(sessionId ? { resume: sessionId } : {}),
      },
    })
    session = running
    void pump(running)
    running.initializationResult?.().then(({ claude_code_version: version }) => version && reportCapabilities(version), () => {})
  }

  return {
    events,
    async startSession(options) {
      cwd = options.cwd
      if (options.sessionId) sessionId = options.sessionId
      if (options.model !== undefined) model = options.model
      if (options.effort !== undefined) effort = options.effort
      if (options.permissionMode !== undefined) permissionMode = options.permissionMode
      start()
    },
    async listSessions(dir): Promise<SessionSummary[]> {
      if (!listSessions) return []
      const sessions = await listSessions({ dir })
      return sessions
        .map((s) => ({ sessionId: s.sessionId, name: s.summary || s.sessionId, updatedAt: s.lastModified }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    async listModels(): Promise<ModelOption[]> {
      if (session?.supportedModels) {
        try {
          cachedModels = mapClaudeModels(await session.supportedModels())
        } catch {
          return cachedModels
        }
      }
      return cachedModels
    },
    async listCommands(): Promise<SlashCommand[]> {
      if (session?.supportedCommands) {
        try {
          const fromSdk = await session.supportedCommands()
          const byName = new Map(cachedCommands.map((c) => [c.name, c]))
          // Claude Code marks its own commands; what it doesn't mark is the user's skill. Older versions mark none.
          const marksBuiltins = fromSdk.some((cmd) => cmd.builtin)
          for (const cmd of fromSdk) {
            const existing = byName.get(cmd.name)
            byName.set(cmd.name, {
              ...existing,
              name: cmd.name,
              ...(cmd.description ? { description: cmd.description } : {}),
              kind: marksBuiltins && !cmd.builtin ? 'skill' : (existing?.kind ?? 'command'),
            })
          }
          cachedCommands = [...byName.values()]
        } catch {
          return cachedCommands
        }
      }
      return cachedCommands
    },
    async setModel(nextModel) {
      model = nextModel
      if (session?.setModel) await session.setModel(nextModel)
    },
    async setEffort(nextEffort) {
      effort = nextEffort
      if (session?.applyFlagSettings) await session.applyFlagSettings({ effortLevel: nextEffort as EffortLevel })
    },
    async setPermissionMode(nextMode) {
      permissionMode = nextMode
      if (session?.setPermissionMode) await session.setPermissionMode(CLAUDE_PERMISSION_MODES[nextMode])
    },
    async startTurn(prompt, images = []) {
      if (!cwd) throw new Error('startTurn before startSession')
      if (!session) start()
      turnOpen = true
      events.push({ type: 'turn-started' })
      prompts.push({ type: 'user', message: { role: 'user', content: promptContent(prompt, images) }, parent_tool_use_id: null })
    },
    respondToPermission(requestId, decision) {
      waiting.get(requestId)?.(decision)
    },
    interruptTurn() {
      if (!turnOpen || interrupting || !session?.interrupt) return
      interrupting = true
      // The aborted canUseTool signals close any open permission requests as cancelled.
      session.interrupt().catch(() => {})
    },
    close() {
      cancelOpenRequests()
      usage.close()
      prompts.close()
      session?.close()
      session = null
      events.close()
    },
  }
}
