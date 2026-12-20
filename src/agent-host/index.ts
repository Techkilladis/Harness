// The Agent host: an Electron utilityProcess that drives every Agent CLI (ADR 0002).
// Main hands it one MessagePort per renderer; each Agent Panel gets its own adapter.
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { MessagePortMain } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentAdapter } from '../shared/agent'
import type { HostToRenderer, RendererToHost } from '../shared/protocol'
import { createClaudeAdapter, type ClaudeQuery } from './claude/claude-adapter'
import { loadTranscript, replayTranscript } from './claude/replay'

// HARNESS_CLAUDE_TRANSCRIPT replays a recorded transcript instead of running claude.exe (end-to-end tests).
const transcript = process.env.HARNESS_CLAUDE_TRANSCRIPT
const claudeQuery: ClaudeQuery = transcript ? replayTranscript(loadTranscript(transcript)) : query
const claudePath = process.env.HARNESS_CLAUDE_PATH ?? join(homedir(), '.local', 'bin', 'claude.exe')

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
        const adapter = createClaudeAdapter({ query: claudeQuery, claudePath })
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
