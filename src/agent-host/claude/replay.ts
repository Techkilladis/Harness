import { readFileSync } from 'node:fs'
import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ClaudeQuery } from './claude-adapter'

/** Reads a transcript recorded by scripts/record-claude-transcript.mjs. */
export function loadTranscript(path: string): SDKMessage[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as SDKMessage)
}

/**
 * A stand-in for the Agent SDK's query() that replays a recorded transcript: each prompt it
 * receives answers with the next recorded turn (everything up to and including a `result`).
 */
export function replayTranscript(transcript: SDKMessage[]): ClaudeQuery {
  const turns: SDKMessage[][] = [[]]
  for (const message of transcript) {
    turns.at(-1)!.push(message)
    if (message.type === 'result') turns.push([])
  }

  return ({ prompt }) => {
    let closed = false
    async function* replay(): AsyncGenerator<SDKMessage> {
      let turn = 0
      for await (const _message of prompt as AsyncIterable<SDKUserMessage>) {
        if (closed) return
        for (const message of turns[turn++] ?? []) yield message
      }
    }
    return Object.assign(replay(), { close: () => void (closed = true) })
  }
}
