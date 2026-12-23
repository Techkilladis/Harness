import { readFileSync } from 'node:fs'
import { EventQueue } from '../event-queue'
import type { JsonRpcConnection, JsonRpcMessage, RequestId, SpawnJsonRpc } from './protocol'

/** One wire message, as Harness sent it (`out`) or the CLI wrote it (`in`). */
export interface TranscriptLine {
  direction: 'in' | 'out'
  message: JsonRpcMessage
}

/** Reads a transcript recorded by one of the scripts/record-*-transcript.mjs scripts. */
export function loadTranscript(path: string): TranscriptLine[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as TranscriptLine)
}

const describeMessage = (message: JsonRpcMessage) =>
  'method' in message ? message.method : `a response to request ${JSON.stringify(message.id)}`

/**
 * A stand-in for a JSON-RPC CLI that replays a recorded transcript. Each message the adapter sends must
 * match the next recorded `out` line (same method, the same `imageCountOf`, and for an answer to a
 * permission request, the same `decisionOf`); then the recorded `in` lines up to the next `out` line are played back. Responses are
 * renumbered to the adapter's own request ids. A mismatch throws, because the rest of the transcript
 * would no longer fit.
 */
export function replayTranscript(
  transcript: TranscriptLine[],
  decisionOf: (message: JsonRpcMessage) => unknown,
  imageCountOf: (message: JsonRpcMessage) => number,
): SpawnJsonRpc {
  return (): JsonRpcConnection => {
    const messages = new EventQueue<JsonRpcMessage>()
    /** Recorded request id → the adapter's id for the same request. */
    const ids = new Map<RequestId, RequestId>()
    let next = 0

    function playIncoming(): void {
      while (transcript[next]?.direction === 'in') {
        const message = transcript[next++]!.message
        const isResponse = !('method' in message)
        messages.push(isResponse && ids.has(message.id) ? { ...message, id: ids.get(message.id)! } : message)
      }
    }

    return {
      messages,
      send(message) {
        playIncoming()
        const expected = transcript[next]?.message
        if (!expected) throw new Error(`Replay ran out of transcript, but the adapter sent ${describeMessage(message)}`)
        if (describeMessage(expected) !== describeMessage(message) && ('method' in expected || 'method' in message)) {
          throw new Error(`Replay expected the adapter to send ${describeMessage(expected)}, got ${describeMessage(message)}`)
        }
        if (decisionOf(expected) !== decisionOf(message)) {
          throw new Error(`Replay expected the decision "${decisionOf(expected)}", got "${decisionOf(message)}"`)
        }
        if (imageCountOf(expected) !== imageCountOf(message)) {
          throw new Error(`Replay expected ${imageCountOf(expected)} image(s) in ${describeMessage(message)}, got ${imageCountOf(message)}`)
        }
        if ('id' in expected && 'id' in message && 'method' in expected) ids.set(expected.id, message.id)
        next++
        // Let the adapter finish what it is doing (e.g. register the request) before the replies arrive.
        queueMicrotask(playIncoming)
      },
      close: () => messages.close(),
    }
  }
}
