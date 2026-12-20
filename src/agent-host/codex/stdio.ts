import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { EventQueue } from '../event-queue'
import type { JsonRpcMessage, SpawnCodex } from './protocol'

/**
 * Runs the user's codex.exe as `codex app-server`: one JSON-RPC message per line on stdin and stdout.
 * stdin stays open for the life of the connection, because app-server exits at EOF.
 */
export function stdioCodex(codexPath: string): SpawnCodex {
  return ({ cwd }) => {
    const messages = new EventQueue<JsonRpcMessage>()
    const child = spawn(codexPath, ['app-server'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)))
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.trim() === '') return
      try {
        messages.push(JSON.parse(line) as JsonRpcMessage)
      } catch {
        // Not a protocol line; app-server logs go to stderr, so this shouldn't happen.
      }
    })
    child.on('error', (error) => messages.close(new Error(`Codex could not start (${codexPath}): ${error.message}`)))
    // 'close' rather than 'exit': it waits for stdout to drain, so no message is lost.
    child.on('close', (code) => {
      const detail = stderr.trim().split('\n').at(-1)
      messages.close(code === 0 || code === null ? undefined : new Error(`Codex exited with code ${code}${detail ? `: ${detail}` : ''}`))
    })
    child.stdin.on('error', () => {}) // Writes after exit; the exit handler reports it.

    return {
      messages,
      send: (message) => {
        if (child.stdin.writable) child.stdin.write(JSON.stringify(message) + '\n')
      },
      close: () => {
        child.stdin.end()
        child.kill()
      },
    }
  }
}
