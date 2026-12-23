// The Agent host: an Electron utilityProcess that drives every Agent CLI (ADR 0002).
// Main hands it one MessagePort per renderer; each Agent Panel gets its own adapter.
import { listSessions as sdkListSessions, query } from '@anthropic-ai/claude-agent-sdk'
import type { MessagePortMain } from 'electron'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentAdapter, AgentId, ModelOption, SessionSummary, SlashCommand } from '../shared/agent'
import type { SetupAction } from '../shared/agent-setup'
import type { LoggedEvent } from '../shared/event-log'
import type { HostToRenderer, RendererToHost } from '../shared/protocol'
import { toLoggedRecording } from '../shared/recording'
import { isRecordingKept, projectDir } from '../shared/project-paths'
import type { SpawnAcp } from './antigravity/acp'
import { createAntigravityAdapter, type AgyUsage } from './antigravity/antigravity-adapter'
import * as antigravityReplay from './antigravity/replay'
import { stdioAgy } from './antigravity/stdio'
import { createClaudeAdapter, type ClaudeQuery } from './claude/claude-adapter'
import * as claudeReplay from './claude/replay'
import { createCodexAdapter } from './codex/codex-adapter'
import type { SpawnCodex } from './codex/protocol'
import * as codexReplay from './codex/replay'
import { stdioCodex } from './codex/stdio'
import { createTurnDiffTracker, type TurnDiffTracker } from './diff-tracker'
import { openEventLog, type EventLog } from './event-log'
import { createAgentSetup, type SetupResult, type SignInIO } from './setup/agent-setup'
import { codexAccount } from './setup/codex-account'
import { fakeMachine } from './setup/fake-machine'
import { runCommand } from './setup/run-command'
import { createSetupStore } from './setup/setup-store'

// HARNESS_<AGENT>_TRANSCRIPT replays a recorded transcript instead of running the CLI (end-to-end tests).
const {
  HARNESS_CLAUDE_TRANSCRIPT,
  HARNESS_CODEX_TRANSCRIPT,
  HARNESS_ANTIGRAVITY_TRANSCRIPT,
  HARNESS_TEST_SESSIONS,
  HARNESS_TEST_MODELS,
  HARNESS_TEST_COMMANDS,
  HARNESS_TEST_SETUP,
  HARNESS_USER_DATA,
} = process.env
const testSessions = HARNESS_TEST_SESSIONS
  ? (JSON.parse(readFileSync(HARNESS_TEST_SESSIONS, 'utf8')) as Partial<Record<AgentId, SessionSummary[]>>)
  : null
const testModels = HARNESS_TEST_MODELS
  ? (JSON.parse(readFileSync(HARNESS_TEST_MODELS, 'utf8')) as Partial<Record<AgentId, ModelOption[]>>)
  : null
const testCommands = HARNESS_TEST_COMMANDS
  ? (JSON.parse(readFileSync(HARNESS_TEST_COMMANDS, 'utf8')) as Partial<Record<AgentId, SlashCommand[]>>)
  : null
const claudeQuery: ClaudeQuery = HARNESS_CLAUDE_TRANSCRIPT
  ? claudeReplay.replayTranscript(claudeReplay.loadTranscript(HARNESS_CLAUDE_TRANSCRIPT))
  : query

// Set up your Agents: finds, installs and signs in each CLI. HARNESS_TEST_SETUP stands in a fake machine (end-to-end tests).
const setupStore = createSetupStore(HARNESS_USER_DATA ?? null)
const fake = HARNESS_TEST_SETUP ? fakeMachine(HARNESS_TEST_SETUP) : null
const setup = createAgentSetup({
  run: fake?.run ?? runCommand,
  isFile:
    fake?.isFile ??
    ((path) => {
      try {
        return statSync(path).isFile()
      } catch {
        return false
      }
    }),
  env: fake?.env ?? process.env,
  overrides: {
    load: () => setupStore.load().binaries,
    save: (binaries) => setupStore.save({ ...setupStore.load(), binaries }),
  },
  codexAccount: fake?.codexAccount ?? ((path) => codexAccount(stdioCodex(path), homedir())),
})

// Each adapter runs the binary Setup resolves when it starts, so a new override or install applies to new panels.
const spawnCodex: SpawnCodex = HARNESS_CODEX_TRANSCRIPT
  ? codexReplay.replayTranscript(codexReplay.loadTranscript(HARNESS_CODEX_TRANSCRIPT))
  : (options) => stdioCodex(setup.binaryPath('codex'))(options)
const agySettingsPath = HARNESS_ANTIGRAVITY_TRANSCRIPT
  ? undefined
  : join(homedir(), '.gemini', 'antigravity-cli', 'settings.json')
const spawnAgy: SpawnAcp = HARNESS_ANTIGRAVITY_TRANSCRIPT
  ? antigravityReplay.replayTranscript(antigravityReplay.loadTranscript(HARNESS_ANTIGRAVITY_TRANSCRIPT))
  : (options) => stdioAgy(setup.binaryPath('antigravity'))(options)

/** agy's quota, from `agy usage --json` (ACP reports none). Not used while replaying a transcript. */
async function readAgyUsage(): Promise<AgyUsage> {
  const { code, stdout } = await runCommand(setup.binaryPath('antigravity'), ['usage', '--json'])
  if (code !== 0) throw new Error(`agy usage exited ${code}`)
  return JSON.parse(stdout) as AgyUsage
}

const ADAPTERS: Record<AgentId, () => AgentAdapter> = {
  claude: () => createClaudeAdapter({ query: claudeQuery, claudePath: setup.binaryPath('claude'), listSessions: sdkListSessions }),
  codex: () => createCodexAdapter({ spawn: spawnCodex }),
  antigravity: () =>
    createAntigravityAdapter({
      spawn: spawnAgy,
      ...(agySettingsPath ? { settingsPath: agySettingsPath, readUsage: readAgyUsage } : {}),
    }),
}

async function listAgentSessions(agent: AgentId, cwd: string): Promise<SessionSummary[]> {
  if (testSessions) {
    return [...(testSessions[agent] ?? [])].sort((a, b) => b.updatedAt - a.updatedAt)
  }
  const adapter = ADAPTERS[agent]()
  try {
    return await adapter.listSessions(cwd)
  } finally {
    adapter.close()
  }
}

interface PanelEntry {
  agent: AgentId
  adapter: AgentAdapter
  cwd: string
  log: EventLog | null
  pending: LoggedEvent[]
  nextPrompt: number
  diffTracker: TurnDiffTracker
  nextTurn: number
  /** Resolves once the last ended turn's diff is taken, so the next turn doesn't start mid-diff. */
  settled: Promise<void>
  /** The turn being started; an interrupt waits for it, or the adapter would see no open turn. */
  starting: Promise<void>
}

async function runSetupAction(agent: AgentId, action: SetupAction, io: SignInIO): Promise<SetupResult> {
  switch (action) {
    case 'status':
      return { ok: true, status: await setup.status(agent) }
    case 'install':
      return setup.install(agent, io.onOutput)
    case 'connect':
      return setup.connect(agent, io)
    case 'sign-in':
      return setup.signIn(agent, io)
    case 'log-out':
      return setup.logOut(agent)
    case 'switch-account':
      return setup.switchAccount(agent, io)
  }
}

function serve(port: MessagePortMain): void {
  const panels = new Map<string, PanelEntry>()
  const send = (message: HostToRenderer) => port.postMessage(message)

  function record(panel: PanelEntry, event: LoggedEvent): void {
    if (!HARNESS_USER_DATA) return
    if (!panel.log && event.type === 'session-started') {
      panel.log = openEventLog(HARNESS_USER_DATA, panel.cwd, event.sessionId)
      for (const buffered of panel.pending.splice(0)) panel.log.append(buffered)
    }
    if (panel.log) panel.log.append(event)
    else panel.pending.push(event)
  }

  function closePanel(panelId: string): void {
    const panel = panels.get(panelId)
    if (!panel) return
    panel.adapter.close()
    panel.log?.close()
    panels.delete(panelId)
  }

  async function forward(panelId: string, panel: PanelEntry): Promise<void> {
    for await (const event of panel.adapter.events) {
      if (event.type === 'tool-call-started' && event.kind === 'edit') {
        panel.diffTracker.recordToolEdit(event.toolCallId, event.detail, event.input)
      }
      if (event.type === 'tool-call-completed') {
        panel.diffTracker.completeToolEdit(event.toolCallId, event.isError)
      }
      record(panel, event)
      // A reopened chat reuses its panel id: what is left of the closed one must not reach it.
      if (panels.get(panelId) !== panel) continue
      send({ type: 'agent-event', panelId, event })
      if (event.type === 'turn-ended') {
        const turnId = `turn-${panel.nextTurn++}`
        let settle = () => {}
        panel.settled = new Promise((resolve) => (settle = resolve))
        try {
          const result = await panel.diffTracker.endTurn(turnId)
          if (result) {
            const diff = { type: 'turn-diff' as const, id: `diff-${turnId}`, source: result.source, files: result.files }
            record(panel, diff)
            send({ type: 'turn-diff', panelId, diff })
          }
        } finally {
          settle()
          send({ type: 'turn-settled', panelId })
        }
      }
    }
  }

  port.on('message', async ({ data }) => {
    const message = data as RendererToHost
    switch (message.type) {
      case 'open-panel': {
        const adapter = ADAPTERS[message.agent]()
        let log: EventLog | null = null
        let nextPrompt = 0
        let nextTurn = 1
        if (message.sessionId && HARNESS_USER_DATA) {
          log = openEventLog(HARNESS_USER_DATA, message.cwd, message.sessionId)
          const capturesDir = join(projectDir(HARNESS_USER_DATA, message.cwd), 'captures')
          const replayed = log.readAll().map((event) =>
            event.type === 'recording-batch'
              ? {
                  ...event,
                  recordings: event.recordings.map((rec) => ({
                    ...rec,
                    kept: isRecordingKept(join(capturesDir, rec.id)),
                  })),
                }
              : event,
          )
          if (replayed.length > 0) send({ type: 'session-replay', panelId: message.panelId, events: replayed })
          for (const event of replayed) {
            if (event.type === 'user-prompt') {
              const match = /^user-(\d+)$/.exec(event.id)
              if (match) nextPrompt = Math.max(nextPrompt, Number(match[1]) + 1)
            } else if (event.type === 'turn-diff') {
              const match = /^diff-turn-(\d+)$/.exec(event.id)
              if (match) nextTurn = Math.max(nextTurn, Number(match[1]) + 1)
            }
          }
        }
        const panel: PanelEntry = {
          agent: message.agent,
          adapter,
          cwd: message.cwd,
          log,
          pending: [],
          nextPrompt,
          diffTracker: createTurnDiffTracker(message.cwd, message.panelId),
          nextTurn,
          settled: Promise.resolve(),
          starting: Promise.resolve(),
        }
        panels.set(message.panelId, panel)
        void forward(message.panelId, panel)
        await adapter.startSession({
          cwd: message.cwd,
          ...(message.sessionId ? { sessionId: message.sessionId } : {}),
          ...(message.model ? { model: message.model } : {}),
          ...(message.effort ? { effort: message.effort } : {}),
          ...(message.permissionMode ? { permissionMode: message.permissionMode } : {}),
        })
        return
      }
      case 'list-models': {
        const panel = panels.get(message.panelId)
        if (!panel) return
        try {
          const models = testModels ? (testModels[panel.agent] ?? []) : await panel.adapter.listModels()
          send({ type: 'models-listed', panelId: message.panelId, models })
        } catch (error) {
          send({
            type: 'models-listed',
            panelId: message.panelId,
            models: [],
            error: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }
      case 'list-commands': {
        const panel = panels.get(message.panelId)
        if (!panel) return
        try {
          const commands = testCommands ? (testCommands[panel.agent] ?? []) : await panel.adapter.listCommands()
          send({ type: 'commands-listed', panelId: message.panelId, commands })
        } catch (error) {
          send({
            type: 'commands-listed',
            panelId: message.panelId,
            commands: [],
            error: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }
      case 'set-model':
        await panels.get(message.panelId)?.adapter.setModel(message.model)
        return
      case 'set-effort':
        await panels.get(message.panelId)?.adapter.setEffort(message.effort)
        return
      case 'set-permission-mode':
        await panels.get(message.panelId)?.adapter.setPermissionMode(message.mode)
        return
      case 'list-sessions': {
        try {
          const sessions = await listAgentSessions(message.agent, message.cwd)
          send({ type: 'sessions-listed', requestId: message.requestId, sessions })
        } catch (error) {
          send({
            type: 'sessions-listed',
            requestId: message.requestId,
            sessions: [],
            error: error instanceof Error ? error.message : String(error),
          })
        }
        return
      }
      case 'start-turn': {
        const panel = panels.get(message.panelId)
        if (!panel) return
        panel.starting = (async () => {
          await panel.settled
          await panel.diffTracker.beginTurn()
          const images = message.images ?? []
          const annotations = message.annotations ?? []
          const recordings = message.recordings ?? []
          const promptId = panel.nextPrompt++
          if (annotations.length > 0) {
            record(panel, {
              type: 'annotation-batch',
              id: `annotations-${promptId}`,
              annotations: [...annotations],
            })
          }
          if (recordings.length > 0) {
            record(panel, {
              type: 'recording-batch',
              id: `recordings-${promptId}`,
              recordings: recordings.map(toLoggedRecording),
            })
          }
          record(panel, {
            type: 'user-prompt',
            id: `user-${promptId}`,
            text: message.prompt,
            ...(images.length > 0 ? { images } : {}),
          })
          await panel.adapter.startTurn(message.prompt, images)
        })()
        await panel.starting
        return
      }
      case 'interrupt-turn': {
        const panel = panels.get(message.panelId)
        if (!panel) return
        await panel.starting.catch(() => {})
        panel.adapter.interruptTurn()
        return
      }
      case 'respond-permission':
        panels.get(message.panelId)?.adapter.respondToPermission(message.requestId, message.decision)
        return
      case 'close-panel':
        closePanel(message.panelId)
        return
      case 'load-setup':
        send({ type: 'setup-loaded', firstRunDone: setupStore.load().firstRunDone })
        return
      case 'finish-setup':
        try {
          setupStore.save({ ...setupStore.load(), firstRunDone: true })
        } finally {
          // The window moves on only now, so closing Harness straight after Continue can't lose the setting.
          send({ type: 'setup-loaded', firstRunDone: true })
        }
        return
      case 'agent-setup': {
        const { agent, action } = message
        // Output and the sign-in page go only to the window that asked.
        const result = await runSetupAction(agent, action, {
          onOutput: (text) => send({ type: 'agent-setup-output', agent, text }),
          openUrl: (url) => send({ type: 'open-url', url }),
        })
        send({ type: 'agent-setup-done', agent, action, ...result })
        return
      }
      case 'set-agent-binary': {
        const status = await setup.setBinary(message.agent, message.path)
        send({ type: 'agent-setup-done', agent: message.agent, action: 'status', ok: true, status })
        return
      }
    }
  })
  port.on('close', () => {
    for (const panelId of [...panels.keys()]) closePanel(panelId)
  })
  port.start()
}

process.parentPort.on('message', ({ ports }) => {
  for (const port of ports) serve(port)
})
