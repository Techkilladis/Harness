// Codex's account over `codex app-server` (SPEC "Agents"): `account/read` for the email and plan, and
// `account/login/start` → authUrl, then `account/login/completed`, for the browser sign-in.
import type { JsonRpcConnection, JsonRpcMessage, RequestId, SpawnJsonRpc } from '../json-rpc/protocol'

const CLIENT_INFO = { name: 'harness', title: 'Harness', version: '0.1.0' }

export interface CodexAccountInfo {
  email: string | null
  plan: string | null
}

export interface CodexAccount {
  /** The signed-in ChatGPT account, or null when Codex is signed out. */
  read(): Promise<CodexAccountInfo | null>
  /**
   * Starts the ChatGPT browser sign-in: `openUrl` gets the page to open, and this resolves once Codex reports
   * the login completed. Throws if it failed; aborting `signal` cancels it.
   */
  signIn(openUrl: (url: string) => void, signal?: AbortSignal): Promise<void>
}

interface Client {
  ask(method: string, params: unknown): Promise<unknown>
  notified(method: string): Promise<Record<string, unknown>>
  close(): void
}

async function connect(spawn: SpawnJsonRpc, cwd: string): Promise<Client> {
  const connection: JsonRpcConnection = spawn({ cwd })
  const waiters = new Map<RequestId, { resolve(result: unknown): void; reject(error: Error): void }>()
  const listeners = new Map<string, { resolve(params: Record<string, unknown>): void; reject(error: Error): void }>()
  let nextId = 1
  let failure: Error | null = null
  const failAll = (error: Error) => {
    failure = error
    for (const waiter of [...waiters.values(), ...listeners.values()]) waiter.reject(error)
    waiters.clear()
    listeners.clear()
  }
  void (async () => {
    try {
      for await (const message of connection.messages as AsyncIterable<JsonRpcMessage>) {
        if ('method' in message) {
          if (!('id' in message)) listeners.get(message.method)?.resolve((message.params ?? {}) as Record<string, unknown>)
          continue
        }
        const waiter = waiters.get(message.id)
        waiters.delete(message.id)
        if ('error' in message) waiter?.reject(new Error(message.error.message))
        else waiter?.resolve(message.result)
      }
      failAll(new Error('Codex stopped before answering.'))
    } catch (error) {
      failAll(error instanceof Error ? error : new Error(String(error)))
    }
  })()
  const client: Client = {
    ask: (method, params) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure)
        const id = nextId++
        waiters.set(id, { resolve, reject })
        connection.send({ id, method, params })
      }),
    notified: (method) =>
      new Promise((resolve, reject) => {
        if (failure) reject(failure)
        else listeners.set(method, { resolve, reject })
      }),
    close: () => connection.close(),
  }
  try {
    await client.ask('initialize', { clientInfo: CLIENT_INFO, capabilities: null })
    connection.send({ method: 'initialized' })
  } catch (error) {
    client.close()
    throw error
  }
  return client
}

/** Codex's account, through a short-lived `codex app-server` started in `cwd`. */
export function codexAccount(spawn: SpawnJsonRpc, cwd: string): CodexAccount {
  return {
    async read() {
      const client = await connect(spawn, cwd)
      try {
        const { account } = (await client.ask('account/read', { refreshToken: false })) as {
          account: { type: string; email?: string | null; planType?: string | null } | null
        }
        if (!account) return null
        return { email: account.email ?? null, plan: account.planType ?? null }
      } finally {
        client.close()
      }
    },
    async signIn(openUrl, signal) {
      const client = await connect(spawn, cwd)
      try {
        const completed = client.notified('account/login/completed')
        const { loginId, authUrl } = (await client.ask('account/login/start', { type: 'chatgpt' })) as { loginId: string; authUrl: string }
        openUrl(authUrl)
        const cancelled = new Promise<never>((_, reject) => {
          const cancel = () => {
            void client.ask('account/login/cancel', { loginId }).catch(() => {})
            reject(new Error('Sign-in was cancelled.'))
          }
          if (signal?.aborted) cancel()
          else signal?.addEventListener('abort', cancel, { once: true })
        })
        const result = (await Promise.race([completed, cancelled])) as { success?: boolean; error?: string | null }
        if (!result.success) throw new Error(result.error || 'Codex sign-in failed.')
      } finally {
        client.close()
      }
    },
  }
}
