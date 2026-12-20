import { loadTranscript, replayTranscript as replayJsonRpc, type TranscriptLine } from '../json-rpc/replay'
import type { JsonRpcMessage } from '../json-rpc/protocol'
import type { SpawnCodex } from './protocol'

export { loadTranscript, type TranscriptLine }

const decisionOf = (message: JsonRpcMessage) =>
  'result' in message ? (message.result as { decision?: unknown } | null)?.decision : undefined

/** A stand-in for `codex app-server` that replays a transcript recorded by scripts/record-codex-transcript.mjs. */
export const replayTranscript = (transcript: TranscriptLine[]): SpawnCodex => replayJsonRpc(transcript, decisionOf)
