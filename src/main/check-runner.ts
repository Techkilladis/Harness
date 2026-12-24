// Main-process one-shot Check runner: sequential batches per project, tagged streaming and process-tree stop.
import { spawn } from 'node:child_process'
import {
  checkOutputTail,
  parseCheckResult,
  type CheckBatchResult,
  type CheckDefinition,
  type CheckEvent,
  type CheckResult,
} from '../shared/checks'

const MAX_OUTPUT_CHARS = 200_000

export interface CheckChild {
  pid?: number
  stdout: NodeJS.EventEmitter | null
  stderr: NodeJS.EventEmitter | null
  on(event: 'exit', listener: (code: number | null) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export interface CheckSpawnOptions {
  cwd: string
  shell: boolean
  stdio: ['ignore', 'pipe', 'pipe']
  windowsHide: boolean
}

export type CheckSpawn = (command: string, options: CheckSpawnOptions) => CheckChild

export interface CheckRunnerOptions {
  onEvent(event: CheckEvent): void
  spawnProcess?: CheckSpawn
  killTree?(pid: number): Promise<void>
}

export interface CheckRunner {
  run(folder: string, checks: readonly CheckDefinition[]): Promise<CheckBatchResult | null>
  stop(folder: string): Promise<void>
  stopAll(): Promise<void>
}

interface CheckEntry {
  check: CheckDefinition
  output: string
  done: boolean
  child?: CheckChild
  resolve(outcome: { exitCode: number | null; cancelled: boolean }): void
}

interface Batch {
  checks: CheckDefinition[]
  results: CheckResult[]
  stopRequested: boolean
  current: CheckEntry | null
}

function defaultKillTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.on('close', () => resolve())
      killer.on('error', () => resolve())
      return
    }
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // already exited
    }
    resolve()
  })
}

function cancelledResult(check: CheckDefinition, outputTail: string[]): CheckResult {
  return {
    checkId: check.id,
    name: check.name,
    status: 'cancelled',
    exitCode: null,
    failingNames: [],
    outputTail,
  }
}

function completedResult(
  check: CheckDefinition,
  output: string,
  exitCode: number | null,
  outputTail: string[],
): CheckResult {
  const parsed = parseCheckResult(output, exitCode)
  return { checkId: check.id, name: check.name, ...parsed, outputTail }
}

export function createCheckRunner(options: CheckRunnerOptions): CheckRunner {
  const spawnProcess: CheckSpawn = options.spawnProcess ?? (spawn as unknown as CheckSpawn)
  const killTree = options.killTree ?? defaultKillTree
  const batches = new Map<string, Batch>()

  const emit = (event: CheckEvent) => options.onEvent(event)

  const runOne = (
    folder: string,
    batch: Batch,
    check: CheckDefinition,
  ): Promise<{ entry: CheckEntry; exitCode: number | null; cancelled: boolean }> => {
    return new Promise((resolve) => {
      let entry: CheckEntry
      const finish = (exitCode: number | null, cancelled: boolean) => {
        if (entry.done) return
        entry.done = true
        entry.child = undefined
        entry.resolve({ exitCode, cancelled })
      }
      entry = {
        check,
        output: '',
        done: false,
        resolve: (outcome) => resolve({ entry, ...outcome }),
      }
      batch.current = entry
      emit({ folder, type: 'status', checkId: check.id, status: 'running' })

      let child: CheckChild
      try {
        child = spawnProcess(check.command, {
          cwd: folder,
          shell: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        })
      } catch (error) {
        const text = `${error instanceof Error ? error.message : String(error)}\n`
        entry.output += text
        emit({ folder, type: 'log', checkId: check.id, checkName: check.name, stream: 'stderr', text })
        finish(null, false)
        return
      }
      entry.child = child

      const onOutput = (stream: 'stdout' | 'stderr') => (chunk: Buffer | string) => {
        const text = typeof chunk === 'string' ? chunk : chunk.toString()
        entry.output += text
        if (entry.output.length > MAX_OUTPUT_CHARS) entry.output = entry.output.slice(-MAX_OUTPUT_CHARS)
        emit({ folder, type: 'log', checkId: check.id, checkName: check.name, stream, text })
      }
      child.stdout?.on('data', onOutput('stdout'))
      child.stderr?.on('data', onOutput('stderr'))
      child.on('exit', (code) => finish(code, false))
      child.on('error', (error) => {
        const text = `${error.message}\n`
        entry.output += text
        emit({ folder, type: 'log', checkId: check.id, checkName: check.name, stream: 'stderr', text })
        finish(null, false)
      })
    })
  }

  async function run(folder: string, checks: readonly CheckDefinition[]): Promise<CheckBatchResult | null> {
    if (checks.length === 0) return { checks: [] }
    if (batches.has(folder)) return null

    const batch: Batch = { checks: [...checks], results: [], stopRequested: false, current: null }
    batches.set(folder, batch)
    emit({ folder, type: 'batch', active: true })
    try {
      for (const check of batch.checks) {
        if (batch.stopRequested) {
          const result = cancelledResult(check, [])
          batch.results.push(result)
          emit({ folder, type: 'status', checkId: check.id, status: 'cancelled' })
          emit({ folder, type: 'result', result })
          continue
        }
        const { entry, exitCode, cancelled } = await runOne(folder, batch, check)
        batch.current = null
        const outputTail = checkOutputTail(entry.output)
        const result =
          cancelled || batch.stopRequested
            ? cancelledResult(check, outputTail)
            : completedResult(check, entry.output, exitCode, outputTail)
        batch.results.push(result)
        emit({ folder, type: 'status', checkId: check.id, status: result.status })
        emit({ folder, type: 'result', result })
      }
    } finally {
      if (batches.get(folder) === batch) batches.delete(folder)
      emit({ folder, type: 'batch', active: false })
    }
    return { checks: batch.results }
  }

  async function stop(folder: string): Promise<void> {
    const batch = batches.get(folder)
    if (!batch) return
    batch.stopRequested = true
    const current = batch.current
    if (current && !current.done) {
      current.done = true
      const child = current.child
      current.child = undefined
      if (child?.pid !== undefined) await killTree(child.pid).catch(() => undefined)
      current.resolve({ exitCode: null, cancelled: true })
    }
  }

  return {
    run,
    stop,
    async stopAll() {
      await Promise.all([...batches.keys()].map((folder) => stop(folder)))
    },
  }
}
