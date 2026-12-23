import { describe, expect, it } from 'vitest'
import { formatAnnotationsPrompt, type Annotation } from '../shared/annotations'
import { fixtureImage, untilTurnEnds } from './adapter-contract'
import { createAntigravityAdapter } from './antigravity/antigravity-adapter'
import { loadTranscript as loadAgyTranscript, replayTranscript as replayAgy } from './antigravity/replay'
import { createClaudeAdapter } from './claude/claude-adapter'
import { loadTranscript as loadClaudeTranscript, replayTranscript as replayClaude } from './claude/replay'
import { createCodexAdapter } from './codex/codex-adapter'
import { loadTranscript as loadCodexTranscript, replayTranscript as replayCodex } from './codex/replay'

const CANVAS_ANNOTATION: Annotation = {
  id: 1,
  panelId: 'panel-1',
  status: 'unsent',
  kind: 'element',
  frame: 'design/mobile-login.html',
  dataId: 'el-1234abcd',
  selector: '[data-id="el-1234abcd"]',
  outerHtml: '<h1 data-id="el-1234abcd">Sign in</h1>',
  rect: { x: 24, y: 32, width: 180, height: 36 },
  url: 'harness-canvas://frame/mobile-login.html?v=1',
  viewport: { width: 390, height: 640 },
  comment: 'Tighten heading',
  snapshot: 'data:image/png;base64,iVBORw0KGgo=',
  timestamp: 1,
}

const prompt = formatAnnotationsPrompt('', [CANVAS_ANNOTATION])
const cwd = 'C:\\project'

describe('Canvas annotation delivery across all three Agent adapters', () => {
  it('Claude preserves frame, data-id, and Snapshot image on the wire', async () => {
    let sentText = ''
    let sentImages = 0
    const baseQuery = replayClaude(loadClaudeTranscript('test/fixtures/claude/image.jsonl'))
    const adapter = createClaudeAdapter({
      claudePath: 'claude.exe',
      query: (params) => {
        const wrappedPrompt = (async function* () {
          for await (const msg of params.prompt) {
            const content = (msg as { message?: { content?: unknown } }).message?.content
            if (Array.isArray(content)) {
              for (const block of content as { type: string; text?: string }[]) {
                if (block.type === 'text' && block.text) sentText += block.text
                if (block.type === 'image') sentImages += 1
              }
            }
            yield msg
          }
        })()
        return baseQuery({ ...params, prompt: wrappedPrompt })
      },
    })
    await adapter.startSession({ cwd })
    await adapter.startTurn(prompt, [fixtureImage()])
    const events = await untilTurnEnds(adapter)
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(sentText).toContain('design/mobile-login.html')
    expect(sentText).toContain('el-1234abcd')
    expect(sentImages).toBe(1)
    adapter.close()
  })

  it('Codex preserves frame, data-id, and Snapshot image on the wire', async () => {
    let sentText = ''
    let sentImages = 0
    const baseSpawn = replayCodex(loadCodexTranscript('test/fixtures/codex/image.jsonl'))
    const adapter = createCodexAdapter({
      spawn: (options) => {
        const conn = baseSpawn(options)
        return {
          ...conn,
          send(message) {
            if ('method' in message && message.method === 'turn/start') {
              const input = (message.params as { input?: { type: string; text?: string }[] }).input ?? []
              for (const item of input) {
                if (item.type === 'text' && item.text) sentText += item.text
                if (item.type === 'localImage') sentImages += 1
              }
            }
            conn.send(message)
          },
        }
      },
    })
    await adapter.startSession({ cwd })
    await adapter.startTurn(prompt, [fixtureImage()])
    const events = await untilTurnEnds(adapter)
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(sentText).toContain('design/mobile-login.html')
    expect(sentText).toContain('el-1234abcd')
    expect(sentImages).toBe(1)
    adapter.close()
  })

  it('Antigravity preserves frame, data-id, and Snapshot image on the wire', async () => {
    let sentText = ''
    let sentImages = 0
    const baseSpawn = replayAgy(loadAgyTranscript('test/fixtures/antigravity/image.jsonl'))
    const adapter = createAntigravityAdapter({
      spawn: (options) => {
        const conn = baseSpawn(options)
        return {
          ...conn,
          send(message) {
            if ('method' in message && message.method === 'session/prompt') {
              const blocks = (message.params as { prompt?: { type: string; text?: string }[] }).prompt ?? []
              for (const block of blocks) {
                if (block.type === 'text' && block.text) sentText += block.text
                if (block.type === 'image') sentImages += 1
              }
            }
            conn.send(message)
          },
        }
      },
    })
    await adapter.startSession({ cwd })
    await adapter.startTurn(prompt, [fixtureImage()])
    const events = await untilTurnEnds(adapter)
    expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
    expect(sentText).toContain('design/mobile-login.html')
    expect(sentText).toContain('el-1234abcd')
    expect(sentImages).toBe(1)
    adapter.close()
  })
})
