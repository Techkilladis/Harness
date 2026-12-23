// JSON-RPC over a CLI's stdio, one message per line: the wire shared by `codex app-server` and ACP
// (`agy acp`). The `jsonrpc: "2.0"` field is left to the transport, since Codex omits it.

export type RequestId = string | number

/** One line on the wire. */
export type JsonRpcMessage =
  | { id: RequestId; method: string; params?: unknown }
  | { method: string; params?: unknown }
  | { id: RequestId; result: unknown }
  | { id: RequestId; error: { code: number; message: string; data?: unknown } }

/** One running CLI process speaking JSON-RPC. */
export interface JsonRpcConnection {
  send(message: JsonRpcMessage): void
  /** Everything the CLI writes, in order. Ends when the process exits; throws if it failed to run. */
  readonly messages: AsyncIterable<JsonRpcMessage>
  close(): void
}

/** Starts the CLI in a folder; tests replace it with a recorded transcript. */
export type SpawnJsonRpc = (options: { cwd: string }) => JsonRpcConnection
