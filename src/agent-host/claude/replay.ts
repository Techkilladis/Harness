import { readFileSync } from 'node:fs'
import type { PermissionResult, PermissionUpdate, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ClaudeQuery } from './claude-adapter'

/** A permission prompt the recorder answered, in the order the CLI asked it. */
export interface CanUseToolRecord {
  type: 'harness:can_use_tool'
  tool_name: string
  input: Record<string, unknown>
  tool_use_id: string
  suggestions?: PermissionUpdate[]
  title?: string
  description?: string
  answer: PermissionResult
}

/** Where the recorder interrupted the turn; replay waits here until the adapter interrupts too. */
export interface InterruptRecord {
  type: 'harness:interrupt'
}

/** How many images the recorder sent with a turn's prompt; replay checks the adapter sends as many. */
export interface PromptRecord {
  type: 'harness:prompt'
  images: number
}

export type TranscriptLine = SDKMessage | CanUseToolRecord | InterruptRecord | PromptRecord

/** The image blocks in a prompt sent to Claude Code. */
const imageCountOf = (message: SDKUserMessage): number => {
  const { content } = message.message
  return Array.isArray(content) ? content.filter((block) => block.type === 'image').length : 0
}

/** Reads a transcript recorded by scripts/record-claude-transcript.mjs. */
export function loadTranscript(path: string): TranscriptLine[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TranscriptLine)
}

/**
 * A stand-in for the Agent SDK's query() that replays a recorded transcript: each prompt it
 * receives answers with the next recorded turn (everything up to and including a `result`).
 * Recorded permission prompts go through `options.canUseTool`; an answer that differs from the
 * recording throws, because the rest of the transcript would no longer match, and so does a prompt with a
 * different number of images than the recording's. At a recorded interrupt, replay waits for the adapter's own
 * `interrupt()`. The SDK's initialize answer carries the same version as system/init, so replay answers
 * `initializationResult()` with the recording's.
 */
export function replayTranscript(transcript: TranscriptLine[]): ClaudeQuery {
  const turns: TranscriptLine[][] = [[]]
  for (const line of transcript) {
    turns.at(-1)!.push(line)
    if (line.type === 'result') turns.push([])
  }
  const init = transcript.find((line) => line.type === 'system' && line.subtype === 'init')
  const claudeCodeVersion = init && 'claude_code_version' in init ? (init.claude_code_version as string) : undefined

  return ({ prompt, options }) => {
    let closed = false
    const abort = new AbortController()
    let interrupted = () => {}
    const interrupt = new Promise<void>((resolve) => (interrupted = resolve))
    async function* replay(): AsyncGenerator<SDKMessage> {
      let turn = 0
      for await (const message of prompt as AsyncIterable<SDKUserMessage>) {
        for (const line of turns[turn++] ?? []) {
          if (closed) return
          if (line.type === 'harness:prompt') {
            if (imageCountOf(message) !== line.images) {
              throw new Error(`Replay expected a prompt with ${line.images} image(s), got ${imageCountOf(message)}`)
            }
            continue
          }
          if (line.type === 'harness:interrupt') {
            await interrupt
            continue
          }
          if (line.type !== 'harness:can_use_tool') {
            yield line
            continue
          }
          if (!options.canUseTool) throw new Error('Transcript asks for permission but no canUseTool was given')
          const answer = await options.canUseTool(line.tool_name, line.input, {
            signal: abort.signal,
            requestId: `replay-${line.tool_use_id}`,
            toolUseID: line.tool_use_id,
            ...(line.suggestions ? { suggestions: line.suggestions } : {}),
            ...(line.title ? { title: line.title } : {}),
          })
          if (answer?.behavior !== line.answer.behavior) {
            throw new Error(`Replay expected ${line.tool_name} to be answered "${line.answer.behavior}", got "${answer?.behavior}"`)
          }
        }
      }
    }
    return Object.assign(replay(), {
      interrupt: async () => interrupted(),
      initializationResult: async () => ({ ...(claudeCodeVersion ? { claude_code_version: claudeCodeVersion } : {}) }),
      close: () => {
        closed = true
        abort.abort()
      },
    })
  }
}
