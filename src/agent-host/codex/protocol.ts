// The slice of `codex app-server`'s JSON-RPC protocol the Codex adapter uses, written by hand from the
// bindings `codex app-server generate-ts` produces for codex-cli 0.172.0. Fields Harness doesn't read
// are left out; the generated bindings are version-specific, so they aren't vendored.

export type RequestId = string | number

/** One line on the wire. Codex omits the `jsonrpc` field. */
export type JsonRpcMessage =
  | { id: RequestId; method: string; params?: unknown }
  | { method: string; params?: unknown }
  | { id: RequestId; result: unknown }
  | { id: RequestId; error: { code: number; message: string } }

/** One running `codex app-server` process. */
export interface CodexConnection {
  send(message: JsonRpcMessage): void
  /** Everything the server writes, in order. Ends when the process exits; throws if it failed to run. */
  readonly messages: AsyncIterable<JsonRpcMessage>
  close(): void
}

/** Starts `codex app-server` in a folder; tests replace it with a recorded transcript. */
export type SpawnCodex = (options: { cwd: string }) => CodexConnection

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
  | { type: 'fileChange'; id: string; changes: { path: string; diff: string }[]; status: Status }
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

export interface TurnError {
  message: string
  codexErrorInfo: unknown
  additionalDetails: string | null
}

export interface Turn {
  id: string
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress'
  error: TurnError | null
}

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
