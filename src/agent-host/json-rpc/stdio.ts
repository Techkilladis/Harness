import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { EventQueue } from '../event-queue'
import type { JsonRpcMessage, SpawnJsonRpc } from './protocol'

export interface StdioCli {
  /** The Agent's name, for error messages ("Codex exited with code 1"). */
  name: string
  path: string
  args: string[]
  /** Adds `jsonrpc: "2.0"` to each message sent, for servers that require it (ACP). */
  stampVersion?: boolean
}

/**
 * Runs a CLI that speaks JSON-RPC on stdin and stdout, one message per line. stdin stays open for the
 * life of the connection, because these servers exit at EOF.
 */
export function stdioJsonRpc({ name, path, args, stampVersion = false }: StdioCli): SpawnJsonRpc {
  return ({ cwd }) => {
    const messages = new EventQueue<JsonRpcMessage>()
    const child = spawn(path, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)))
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.trim() === '') return
      try {
        messages.push(JSON.parse(line) as JsonRpcMessage)
      } catch {
        // Not a protocol line; these servers log to stderr, so this shouldn't happen.
      }
    })
    child.on('error', (error) => messages.close(new Error(`${name} could not start (${path}): ${error.message}`)))
    // 'close' rather than 'exit': it waits for stdout to drain, so no message is lost.
    child.on('close', (code) => {
      const detail = stderr.trim().split('\n').at(-1)
      messages.close(code === 0 || code === null ? undefined : new Error(`${name} exited with code ${code}${detail ? `: ${detail}` : ''}`))
    })
    child.stdin.on('error', () => {}) // Writes after exit; the exit handler reports it.

    return {
      messages,
      send: (message) => {
        const line = stampVersion ? { jsonrpc: '2.0', ...message } : message
        if (child.stdin.writable) child.stdin.write(JSON.stringify(line) + '\n')
      },
      close: () => {
        child.stdin.end()
        child.kill()
      },
    }
  }
}
