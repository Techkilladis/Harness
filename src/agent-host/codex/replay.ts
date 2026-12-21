import { loadTranscript, replayTranscript as replayJsonRpc, type TranscriptLine } from '../json-rpc/replay'
import type { JsonRpcMessage } from '../json-rpc/protocol'
import type { SpawnCodex } from './protocol'

export { loadTranscript, type TranscriptLine }

const decisionOf = (message: JsonRpcMessage) =>
  'result' in message ? (message.result as { decision?: unknown } | null)?.decision : undefined

/** How many images a turn/start input carries. */
const imageCountOf = (message: JsonRpcMessage) =>
  'method' in message && message.method === 'turn/start'
    ? ((message.params as { input?: { type: string }[] }).input ?? []).filter((item) => item.type === 'localImage').length
    : 0

/** A stand-in for `codex app-server` that replays a transcript recorded by scripts/record-codex-transcript.mjs. */
export const replayTranscript = (transcript: TranscriptLine[]): SpawnCodex => replayJsonRpc(transcript, decisionOf, imageCountOf)
