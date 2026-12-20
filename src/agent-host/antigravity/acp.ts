// The slice of the Agent Client Protocol (ACP v1) the Antigravity adapter uses, written by hand from the
// spec at agentclientprotocol.com and what `agy acp` 1.6.1 actually sends. Fields Harness doesn't read are
// left out. Antigravity adds a few of its own (`name` on tool calls); those are marked optional.
import type { JsonRpcConnection, SpawnJsonRpc } from '../json-rpc/protocol'

export type { JsonRpcMessage, RequestId } from '../json-rpc/protocol'

/** One running `agy acp` process. */
export type AcpConnection = JsonRpcConnection
/** Starts `agy acp` in a folder; tests replace it with a recorded transcript. */
export type SpawnAcp = SpawnJsonRpc

export const PROTOCOL_VERSION = 1

export interface InitializeResult {
  protocolVersion: number
  agentCapabilities?: {
    loadSession?: boolean
    promptCapabilities?: { image?: boolean; audio?: boolean; embeddedContext?: boolean }
    sessionCapabilities?: { resume?: object }
  }
  agentInfo?: { name: string; version: string }
}

export type ToolCallKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'switch_mode' | 'other'
export type ToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed'

export type ToolCallContent =
  | { type: 'content'; content: { type: string; text?: string } }
  | { type: 'diff'; path: string; oldText?: string | null; newText: string }
  | { type: 'terminal'; terminalId: string }

/** A tool call as `tool_call` reports it; `tool_call_update` sends the fields that changed. */
export interface ToolCall {
  toolCallId: string
  title?: string
  kind?: ToolCallKind
  status?: ToolCallStatus
  /** Antigravity's own tool name (`run_command`, `write_file`). */
  name?: string
  rawInput?: Record<string, unknown>
  rawOutput?: unknown
  content?: ToolCallContent[]
  locations?: { path: string; line?: number }[]
}

export type SessionUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: { type: string; text?: string }; messageId?: string }
  | { sessionUpdate: 'available_commands_update'; availableCommands?: { name: string; description?: string }[] }
  | ({ sessionUpdate: 'tool_call' } & ToolCall)
  | ({ sessionUpdate: 'tool_call_update' } & ToolCall)
  | { sessionUpdate: string }

export type PermissionOptionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'

export interface RequestPermissionParams {
  sessionId: string
  toolCall: ToolCall
  options: { optionId: string; name: string; kind: PermissionOptionKind }[]
}

export type PermissionOutcome = { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' }

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled'
