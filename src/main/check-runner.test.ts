import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { CheckDefinition, CheckEvent } from '../shared/checks'
import { createCheckRunner, type CheckChild, type CheckSpawn } from './check-runner'

class FakeChild extends EventEmitter {
  pid: number
  stdout = new EventEmitter()
  stderr = new EventEmitter()

  constructor(pid: number) {
    super()
    this.pid = pid
  }
}

function makeSpawner() {
  const children: FakeChild[] = []
  const calls: { command: string; options: Record<string, unknown> }[] = []
  let pid = 100
  const spawnProcess: CheckSpawn = (command, options) => {
    calls.push({ command, options: options as unknown as Record<string, unknown> })
    const child = new FakeChild(pid++)
    children.push(child)
    return child as unknown as CheckChild
  }
  return { spawnProcess, calls, children }
}

const folder = 'C:\\work\\app'
const makeCheck = (id: string, name: string, command = `npm run ${name}`): CheckDefinition => ({ id, name, command })

describe('createCheckRunner', () => {
  it('runs one Check, streams tagged logs, parses a passing summary and keeps the output tail', async () => {
    const { spawnProcess, calls, children } = makeSpawner()
    const events: CheckEvent[] = []
    const runner = createCheckRunner({
      onEvent: (event) => events.push(event),
      spawnProcess,
      killTree: vi.fn(async () => undefined),
    })
    const check = makeCheck('script:test', 'test', 'npm run test')

    const promise = runner.run(folder, [check])
    expect(calls).toEqual([
      {
        command: 'npm run test',
        options: { cwd: folder, shell: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
      },
    ])
    expect(events).toContainEqual({ folder, type: 'batch', active: true })
    expect(events).toContainEqual({ folder, type: 'status', checkId: 'script:test', status: 'running' })

    children[0]!.stdout.emit('data', Buffer.from('Tests  3 passed (3)\n'))
    children[0]!.emit('exit', 0)
    const batch = await promise

    expect(batch?.checks).toEqual([
      {
        checkId: 'script:test',
        name: 'test',
        status: 'passed',
        exitCode: 0,
        passed: 3,
        failed: 0,
        total: 3,
        failingNames: [],
        outputTail: ['Tests  3 passed (3)'],
      },
    ])
    expect(events.filter((event) => event.type === 'log')).toEqual([
      {
        folder,
        type: 'log',
        checkId: 'script:test',
        checkName: 'test',
        stream: 'stdout',
        text: 'Tests  3 passed (3)\n',
      },
    ])
    expect(events).toContainEqual({ folder, type: 'status', checkId: 'script:test', status: 'passed' })
    expect(events).toContainEqual({ folder, type: 'result', result: batch?.checks[0] })
    expect(events).toContainEqual({ folder, type: 'batch', active: false })
  })

  it('reports a non-zero exit as failed and streams stderr', async () => {
    const { spawnProcess, children } = makeSpawner()
    const events: CheckEvent[] = []
    const runner = createCheckRunner({
      onEvent: (event) => events.push(event),
      spawnProcess,
      killTree: vi.fn(async () => undefined),
    })
    const check = makeCheck('script:lint', 'lint')

    const promise = runner.run(folder, [check])
    children[0]!.stderr.emit('data', 'boom\n')
    children[0]!.emit('exit', 2)
    const result = (await promise)?.checks[0]

    expect(result).toMatchObject({
      checkId: 'script:lint',
      name: 'lint',
      status: 'failed',
      exitCode: 2,
      failingNames: [],
      outputTail: ['boom'],
    })
    expect(result?.passed).toBeUndefined()
    expect(events).toContainEqual({
      folder,
      type: 'log',
      checkId: 'script:lint',
      checkName: 'lint',
      stream: 'stderr',
      text: 'boom\n',
    })
  })

  it('runs Checks in list order and refuses a second active batch for the same project', async () => {
    const { spawnProcess, calls, children } = makeSpawner()
    const runner = createCheckRunner({
      onEvent: () => undefined,
      spawnProcess,
      killTree: vi.fn(async () => undefined),
    })
    const a = makeCheck('a', 'a')
    const b = makeCheck('b', 'b')

    const promise = runner.run(folder, [a, b])
    expect(await runner.run(folder, [b])).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.command).toBe('npm run a')

    children[0]!.emit('exit', 0)
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[1]!.command).toBe('npm run b')
    children[1]!.emit('exit', 1)
    const batch = await promise

    expect(batch?.checks.map((check) => check.status)).toEqual(['passed', 'failed'])

    const next = runner.run(folder, [a])
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    children[2]!.emit('exit', 0)
    expect((await next)?.checks[0]?.status).toBe('passed')
  })

  it('stops the active Check and cancels Checks not yet started', async () => {
    const { spawnProcess, calls, children } = makeSpawner()
    const events: CheckEvent[] = []
    const killTree = vi.fn(async () => undefined)
    const runner = createCheckRunner({
      onEvent: (event) => events.push(event),
      spawnProcess,
      killTree,
    })
    const first = makeCheck('a', 'slow1')
    const second = makeCheck('b', 'slow2')

    const promise = runner.run(folder, [first, second])
    children[0]!.stdout.emit('data', 'slow started\n')
    await runner.stop(folder)
    const batch = await promise

    expect(killTree).toHaveBeenCalledWith(children[0]!.pid)
    expect(calls).toHaveLength(1)
    expect(batch?.checks).toEqual([
      {
        checkId: 'a',
        name: 'slow1',
        status: 'cancelled',
        exitCode: null,
        failingNames: [],
        outputTail: ['slow started'],
      },
      {
        checkId: 'b',
        name: 'slow2',
        status: 'cancelled',
        exitCode: null,
        failingNames: [],
        outputTail: [],
      },
    ])
    expect(events.filter((event) => event.type === 'status' && event.status === 'cancelled')).toHaveLength(2)
    expect(events).toContainEqual({ folder, type: 'batch', active: false })
  })

  it('retains a bounded output tail of at least the last 100 lines', async () => {
    const { spawnProcess, children } = makeSpawner()
    const runner = createCheckRunner({
      onEvent: () => undefined,
      spawnProcess,
      killTree: vi.fn(async () => undefined),
    })

    const promise = runner.run(folder, [makeCheck('test', 'test')])
    const lines = Array.from({ length: 150 }, (_, index) => `line ${index + 1}`)
    children[0]!.stdout.emit('data', Buffer.from(`${lines.join('\n')}\nTests  1 passed (1)\n`))
    children[0]!.emit('exit', 0)
    const result = (await promise)?.checks[0]

    expect(result?.outputTail.length).toBeGreaterThanOrEqual(100)
    expect(result?.outputTail).toContain('line 150')
    expect(result?.outputTail.slice(-1)).toEqual(['Tests  1 passed (1)'])
    expect(result?.passed).toBe(1)
  })
})
