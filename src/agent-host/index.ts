// The Agent host: an Electron utilityProcess that drives every Agent CLI (ADR 0002).
// Main hands it one MessagePort per renderer; each Agent Panel gets its own adapter.
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { MessagePortMain } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentAdapter, AgentId } from '../shared/agent'
import type { HostToRenderer, RendererToHost } from '../shared/protocol'
import type { SpawnAcp } from './antigravity/acp'
import { createAntigravityAdapter } from './antigravity/antigravity-adapter'
import * as antigravityReplay from './antigravity/replay'
import { stdioAgy } from './antigravity/stdio'
import { createClaudeAdapter, type ClaudeQuery } from './claude/claude-adapter'
import * as claudeReplay from './claude/replay'
import { createCodexAdapter } from './codex/codex-adapter'
import type { SpawnCodex } from './codex/protocol'
import * as codexReplay from './codex/replay'
import { stdioCodex } from './codex/stdio'

// HARNESS_<AGENT>_TRANSCRIPT replays a recorded transcript instead of running the CLI (end-to-end tests).
const { HARNESS_CLAUDE_TRANSCRIPT, HARNESS_CODEX_TRANSCRIPT, HARNESS_ANTIGRAVITY_TRANSCRIPT, LOCALAPPDATA = '' } = process.env
const claudeQuery: ClaudeQuery = HARNESS_CLAUDE_TRANSCRIPT
  ? claudeReplay.replayTranscript(claudeReplay.loadTranscript(HARNESS_CLAUDE_TRANSCRIPT))
  : query
const claudePath = process.env.HARNESS_CLAUDE_PATH ?? join(homedir(), '.local', 'bin', 'claude.exe')
const codexPath = process.env.HARNESS_CODEX_PATH ?? join(LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
const spawnCodex: SpawnCodex = HARNESS_CODEX_TRANSCRIPT
  ? codexReplay.replayTranscript(codexReplay.loadTranscript(HARNESS_CODEX_TRANSCRIPT))
  : stdioCodex(codexPath)
const agyPath = process.env.HARNESS_AGY_PATH ?? join(LOCALAPPDATA, 'agy', 'bin', 'agy.exe')
const spawnAgy: SpawnAcp = HARNESS_ANTIGRAVITY_TRANSCRIPT
  ? antigravityReplay.replayTranscript(antigravityReplay.loadTranscript(HARNESS_ANTIGRAVITY_TRANSCRIPT))
  : stdioAgy(agyPath)

const ADAPTERS: Record<AgentId, () => AgentAdapter> = {
  claude: () => createClaudeAdapter({ query: claudeQuery, claudePath }),
  codex: () => createCodexAdapter({ spawn: spawnCodex }),
  antigravity: () => createAntigravityAdapter({ spawn: spawnAgy }),
}

function serve(port: MessagePortMain): void {
  const panels = new Map<string, AgentAdapter>()
  const send = (message: HostToRenderer) => port.postMessage(message)

  async function forward(panelId: string, adapter: AgentAdapter): Promise<void> {
    for await (const event of adapter.events) send({ type: 'agent-event', panelId, event })
  }

  port.on('message', async ({ data }) => {
    const message = data as RendererToHost
    switch (message.type) {
      case 'open-panel': {
        const adapter = ADAPTERS[message.agent]()
        panels.set(message.panelId, adapter)
        void forward(message.panelId, adapter)
        await adapter.startSession({ cwd: message.cwd })
        return
      }
      case 'start-turn':
        await panels.get(message.panelId)?.startTurn(message.prompt)
        return
      case 'respond-permission':
        panels.get(message.panelId)?.respondToPermission(message.requestId, message.decision)
        return
      case 'close-panel':
        panels.get(message.panelId)?.close()
        panels.delete(message.panelId)
        return
    }
  })
  port.on('close', () => {
    for (const adapter of panels.values()) adapter.close()
    panels.clear()
  })
  port.start()
}

process.parentPort.on('message', ({ ports }) => {
  for (const port of ports) serve(port)
})
