import { spawn } from 'node:child_process'
import type { RunCommand } from './agent-setup'

/** Runs a program with no window and no shell, collecting its output; aborting the signal kills it. */
export const runCommand: RunCommand = (file, args, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      options.onOutput?.(chunk.toString())
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
      options.onOutput?.(chunk.toString())
    })
    const stop = () => child.kill()
    options.signal?.addEventListener('abort', stop, { once: true })
    child.on('error', (error) => {
      options.signal?.removeEventListener('abort', stop)
      reject(error)
    })
    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', stop)
      resolve({ code, stdout, stderr })
    })
  })
