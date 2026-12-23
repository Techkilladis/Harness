// Main-process lifecycle manager for per-project Run Commands (P2.6).
// Tracks processes Harness started vs Target Apps the user attached to, so closing stops only what Harness started.
import { spawn, type ChildProcess } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import {
  suggestWebRunCommands,
  type RunCommand,
  type RunCommandEvent,
  type RunCommandState,
} from '../shared/run-commands'
import {
  extractAndroidPackageName,
  suggestAndroidRunCommands,
} from '../shared/android-stage'
import { findLocalUrls } from '../shared/stage-urls'
import { suggestWindowsRunCommands } from '../shared/windows-stage'

const IGNORED_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'out', '.gradle', 'build'])

async function findFilesMatching(root: string, pattern: RegExp, dir = root, depth = 0): Promise<string[]> {
  if (depth > 2) return []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const found: string[] = []
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue
      found.push(...(await findFilesMatching(root, pattern, join(dir, entry.name), depth + 1)))
    } else if (entry.isFile() && pattern.test(entry.name)) {
      found.push(relative(root, join(dir, entry.name)))
    }
  }
  return found
}

export interface RunCommandManagerOptions {
  onEvent(event: RunCommandEvent): void
  killTree?(pid: number): Promise<void>
}

export interface RunCommandManager {
  suggest(folder: string): Promise<RunCommand[]>
  detectAndroidPackage(folder: string): Promise<string | null>
  start(folder: string, command: RunCommand): Promise<RunCommandState>
  stop(folder: string, commandId: string): Promise<void>
  attach(folder: string, commandId: string, url: string): Promise<RunCommandState>
  stopAll(folder?: string): Promise<void>
  getStates(folder: string): RunCommandState[]
}

interface Entry {
  state: RunCommandState
  child?: ChildProcess
  stopping?: boolean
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

export function createRunCommandManager(options: RunCommandManagerOptions): RunCommandManager {
  const killTree = options.killTree ?? defaultKillTree
  const byFolder = new Map<string, Map<string, Entry>>()

  const entriesFor = (folder: string): Map<string, Entry> => {
    let map = byFolder.get(folder)
    if (!map) {
      map = new Map()
      byFolder.set(folder, map)
    }
    return map
  }

  const emitState = (folder: string, state: RunCommandState) => {
    options.onEvent({ folder, type: 'state', state })
  }

  const stopEntry = async (folder: string, entry: Entry) => {
    const child = entry.child
    if (!child) {
      // Attached apps are left running; only clear Harness's tracking state.
      if (entry.state.status === 'attached') {
        entry.state = { id: entry.state.id, status: 'stopped' }
        emitState(folder, entry.state)
      }
      return
    }
    entry.stopping = true
    entry.child = undefined
    const pid = child.pid
    if (pid !== undefined) await killTree(pid)
    entry.state = { id: entry.state.id, status: 'stopped' }
    emitState(folder, entry.state)
  }

  return {
    async suggest(folder) {
      let web: RunCommand[] = []
      try {
        const raw = await readFile(join(folder, 'package.json'), 'utf8')
        web = suggestWebRunCommands(JSON.parse(raw))
      } catch {
        // no package.json or invalid JSON
      }
      const windows = suggestWindowsRunCommands(await findFilesMatching(folder, /\.csproj$/i))
      const android = suggestAndroidRunCommands(
        await findFilesMatching(folder, /^build\.gradle(?:\.kts)?$/i),
        process.platform,
      )
      return [...web, ...windows, ...android]
    },

    async detectAndroidPackage(folder) {
      const files = await findFilesMatching(folder, /^build\.gradle(?:\.kts)?$/i)
      for (const rel of files) {
        try {
          const content = await readFile(join(folder, rel), 'utf8')
          const pkg = extractAndroidPackageName(content)
          if (pkg) return pkg
        } catch {
          // unreadable gradle file
        }
      }
      return null
    },

    async start(folder, command) {
      const entries = entriesFor(folder)
      const existing = entries.get(command.id)
      if (existing?.child) await stopEntry(folder, existing)

      const child = spawn(command.command, {
        cwd: folder,
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })

      const entry: Entry = {
        state: { id: command.id, status: 'running', pid: child.pid },
        child,
      }
      entries.set(command.id, entry)
      emitState(folder, entry.state)

      const onOutput = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
        const text = chunk.toString()
        options.onEvent({ folder, type: 'log', commandId: command.id, commandName: command.name, stream, text })
        for (const url of findLocalUrls(text)) {
          if (entry.state.url !== url) {
            entry.state = { ...entry.state, url }
            emitState(folder, entry.state)
          }
          options.onEvent({ folder, type: 'url', commandId: command.id, url })
        }
      }
      child.stdout?.on('data', onOutput('stdout'))
      child.stderr?.on('data', onOutput('stderr'))

      child.on('exit', (code) => {
        if (entry.stopping || entry.child !== child) return
        entry.child = undefined
        entry.state = {
          id: command.id,
          status: code === 0 || code === null ? 'stopped' : 'failed',
          exitCode: code,
        }
        emitState(folder, entry.state)
      })

      child.on('error', () => {
        if (entry.stopping || entry.child !== child) return
        entry.child = undefined
        entry.state = { id: command.id, status: 'failed', exitCode: null }
        emitState(folder, entry.state)
      })

      return entry.state
    },

    async stop(folder, commandId) {
      const entry = byFolder.get(folder)?.get(commandId)
      if (!entry) return
      await stopEntry(folder, entry)
    },

    async attach(folder, commandId, url) {
      const entries = entriesFor(folder)
      const existing = entries.get(commandId)
      if (existing?.child) await stopEntry(folder, existing)
      const state: RunCommandState = { id: commandId, status: 'attached', url }
      entries.set(commandId, { state })
      emitState(folder, state)
      return state
    },

    async stopAll(folder) {
      const targets = folder ? ([folder] as const) : [...byFolder.keys()]
      const tasks: Promise<void>[] = []
      for (const key of targets) {
        const entries = byFolder.get(key)
        if (!entries) continue
        for (const entry of entries.values()) {
          if (entry.child) tasks.push(stopEntry(key, entry))
        }
      }
      await Promise.all(tasks)
    },

    getStates(folder) {
      const entries = byFolder.get(folder)
      if (!entries) return []
      return [...entries.values()].map((entry) => entry.state)
    },
  }
}
