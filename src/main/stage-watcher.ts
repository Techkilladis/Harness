import { watch, type FSWatcher } from 'node:fs'

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  '.harness',
  '.next',
  '__pycache__',
  '.pytest_cache',
])

/** True when a project-relative path lives inside a cache, build, or VCS directory that should not reload the Stage. */
export function shouldIgnoreWatchPath(relativePath: string | null | undefined): boolean {
  if (!relativePath) return true
  return relativePath.split(/[\\/]/).some((segment) => IGNORED_DIRS.has(segment))
}

export interface StageWatcher {
  watch(folder: string | null): void
  close(): void
}

/** Watches a project folder and triggers a debounced callback when non-ignored files change on disk. */
export function createStageWatcher(onChange: () => void, debounceMs = 300): StageWatcher {
  let watcher: FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function clearTimer() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  function close() {
    clearTimer()
    watcher?.close()
    watcher = null
  }

  function start(folder: string | null) {
    close()
    if (!folder) return
    try {
      watcher = watch(folder, { recursive: true }, (_event, filename) => {
        if (shouldIgnoreWatchPath(filename?.toString())) return
        clearTimer()
        timer = setTimeout(() => {
          timer = null
          onChange()
        }, debounceMs)
      })
      watcher.on('error', () => {
        // Folder may have been deleted or renamed; stop watching quietly.
        close()
      })
    } catch {
      close()
    }
  }

  return { watch: start, close }
}
