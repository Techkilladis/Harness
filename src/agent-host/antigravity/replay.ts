import { loadTranscript, replayTranscript as replayJsonRpc, type TranscriptLine } from '../json-rpc/replay'
import type { JsonRpcMessage, SpawnAcp } from './acp'

export { loadTranscript, type TranscriptLine }

/** The option chosen in an answer to session/request_permission. */
const chosenOption = (message: JsonRpcMessage) =>
  'result' in message ? (message.result as { outcome?: { optionId?: unknown } } | null)?.outcome?.optionId : undefined

/** A stand-in for `agy acp` that replays a transcript recorded by scripts/record-agy-transcript.mjs. */
export const replayTranscript = (transcript: TranscriptLine[]): SpawnAcp => replayJsonRpc(transcript, chosenOption)
