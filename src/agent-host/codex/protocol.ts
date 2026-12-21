// The slice of `codex app-server`'s JSON-RPC protocol the Codex adapter uses, written by hand from the
// bindings `codex app-server generate-ts` produces for codex-cli 0.172.0. Fields Harness doesn't read
// are left out; the generated bindings are version-specific, so they aren't vendored.

import type { JsonRpcConnection, SpawnJsonRpc } from '../json-rpc/protocol'

export type { JsonRpcMessage, RequestId } from '../json-rpc/protocol'

/** One running `codex app-server` process. Codex omits the `jsonrpc` field. */
export type CodexConnection = JsonRpcConnection

/** Starts `codex app-server` in a folder; tests replace it with a recorded transcript. */
export type SpawnCodex = SpawnJsonRpc

export type CommandAction =
  | { type: 'read'; command: string; name: string; path: string }
  | { type: 'listFiles'; command: string; path: string | null }
  | { type: 'search'; command: string; query: string | null; path: string | null }
  | { type: 'unknown'; command: string }

type Status = 'inProgress' | 'completed' | 'failed' | 'declined'

/** The thread items Harness shows. Others (userMessage, reasoning, plan…) arrive too and are skipped. */
export type ThreadItem =
  | { type: 'agentMessage'; id: string; text: string }
  | {
      type: 'commandExecution'
      id: string
      command: string
      cwd: string
      status: Status
      commandActions: CommandAction[]
      aggregatedOutput: string | null
      exitCode: number | null
    }
  | { type: 'fileChange'; id: string; changes: { path: string; kind?: { type: 'add' | 'delete' | 'update' }; diff: string }[]; status: Status }
  | {
      type: 'mcpToolCall'
      id: string
      server: string
      tool: string
      status: Status
      arguments: unknown
      result: { content: unknown[] } | null
      error: { message: string } | null
    }
  | { type: 'dynamicToolCall'; id: string; tool: string; status: Status; arguments: unknown; success: boolean | null }
  | { type: 'webSearch'; id: string; query: string }
  /** A Subagent starting or finishing; it runs on its own thread, `agentThreadId`, named by `agentPath`'s last part. */
  | { type: 'subAgentActivity'; id: string; kind: 'started' | 'interacted' | 'interrupted' | 'completed'; agentThreadId: string; agentPath: string }

export interface TurnError {
  message: string
  codexErrorInfo: unknown
  additionalDetails: string | null
}

/** One usage window in account/rateLimits/updated; `resetsAt` is in seconds since epoch. */
export interface RateLimitWindow {
  usedPercent: number
  windowDurationMins: number | null
  resetsAt: number | null
}

/** The slice of account/rateLimits/updated's `rateLimits` Harness reads. */
export interface CodexRateLimits {
  primary: RateLimitWindow | null
  secondary: RateLimitWindow | null
  /** Set once a limit is reached; recordings so far only show null. */
  rateLimitReachedType: string | null
}

export interface Turn {
  id: string
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  error: TurnError | null
}

/** A Subagent's name: the last part of its path ("/root/create_note" → "create_note"). */
export const subagentName = (agentPath: string) => agentPath.split('/').filter(Boolean).at(-1) ?? agentPath

export interface CommandApprovalParams {
  threadId: string
  itemId: string
  reason?: string | null
  command?: string | null
  cwd?: string | null
  commandActions?: CommandAction[] | null
}

export interface FileChangeApprovalParams {
  threadId: string
  itemId: string
  reason?: string | null
}

export type ApprovalDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel'
