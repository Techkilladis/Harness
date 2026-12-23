// Auto-update wiring for packaged builds (SPEC "Packaging and updates").
// Pulls unsigned releases from this public repo's GitHub Releases; no token is embedded in the app.
import { EventEmitter } from 'node:events'

export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'update-downloaded', listener: (info: { version: string }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  quitAndInstall(): void
}

export interface SetupUpdaterOptions {
  isPackaged: boolean
  updater: UpdaterLike
  onUpdateReady: (version: string) => void
  onError?: (error: Error) => void
  /** Set in E2E tests via HARNESS_TEST_UPDATE_VERSION to simulate a downloaded update. */
  testVersion?: string
}

export interface UpdaterHandle {
  restart(): void
  checkNow(): void
}

export function setupUpdater(options: SetupUpdaterOptions): UpdaterHandle {
  const { isPackaged, updater, onUpdateReady, onError, testVersion } = options

  if (testVersion) {
    queueMicrotask(() => onUpdateReady(testVersion))
    return {
      restart: () => undefined,
      checkNow: () => onUpdateReady(testVersion),
    }
  }

  if (!isPackaged) {
    return {
      restart: () => undefined,
      checkNow: () => undefined,
    }
  }

  updater.autoDownload = true
  updater.autoInstallOnAppQuit = true
  updater.on('update-downloaded', (info) => onUpdateReady(info.version))
  updater.on('error', (error) => onError?.(error))

  const checkNow = () => {
    void updater.checkForUpdates().catch((error: unknown) => {
      onError?.(error instanceof Error ? error : new Error(String(error)))
    })
  }
  checkNow()

  return {
    restart: () => updater.quitAndInstall(),
    checkNow,
  }
}

/** Creates a minimal fake updater for unit tests. */
export function createFakeUpdater(): UpdaterLike & EventEmitter {
  const emitter = new EventEmitter()
  return Object.assign(emitter, {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checkForUpdates: async () => undefined,
    quitAndInstall: () => undefined,
  })
}
