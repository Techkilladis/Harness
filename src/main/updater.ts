// In-app updates for the installed app (SPEC "Packaging and updates"): check at launch, ask before
// downloading, ask before restarting. Reads this public repo's GitHub Releases; no token in the app.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { notesSince, type UpdateCheckResult, type UpdatePhase, type UpdateView } from '../shared/update'

/** How long Later puts a card off. */
export const REMIND_MS = 60 * 60 * 1000

/** The part of electron-updater's `autoUpdater` used here. */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string; releaseNotes?: unknown } } | null>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void
}

export interface PendingUpdate {
  version: string
  notes: string
}

/** Remembers a downloaded update across the restart, so the new version can say what changed. */
export interface PendingUpdateStore {
  read(): PendingUpdate | null
  write(update: PendingUpdate): void
  clear(): void
}

export interface UpdateControllerOptions {
  /** Null when this isn't an installed build, which can't update itself. */
  updater: UpdaterLike | null
  currentVersion: string
  store: PendingUpdateStore
  /** The card to show, or null to hide it. */
  onView(view: UpdateView | null): void
  /** Stops Agents and Run Commands. The installer kills whatever is left running. */
  beforeRestart(): Promise<void>
  /** The installer could not start after `beforeRestart` had already shut everything down. */
  onRestartFailed(): void
  remindMs?: number
}

export interface UpdateController {
  check(): Promise<UpdateCheckResult>
  install(): Promise<void>
  later(): void
  hide(): void
  restart(): Promise<void>
  /** The restart card waits while an Agent or a Recording is running. */
  setBusy(busy: boolean): void
  view(): UpdateView | null
  dispose(): void
}

export function createUpdateController(options: UpdateControllerOptions): UpdateController {
  const { updater, currentVersion, store, onView, beforeRestart, onRestartFailed, remindMs = REMIND_MS } = options
  let phase: UpdatePhase | null = null
  let update: PendingUpdate = { version: currentVersion, notes: '' }
  let percent = 0
  /** False after Later or Hide. */
  let wanted = false
  let busy = false
  let restarting = false
  let reminder: NodeJS.Timeout | undefined

  const view = (): UpdateView | null =>
    phase && wanted && !restarting && !(phase === 'ready' && busy) ? { phase, ...update, percent } : null
  const show = (next: UpdatePhase) => {
    clearTimeout(reminder)
    phase = next
    wanted = true
    onView(view())
  }

  if (updater) {
    updater.autoDownload = false
    // Closing Harness normally after Later installs the downloaded update.
    updater.autoInstallOnAppQuit = true
    updater.on('download-progress', (progress) => {
      if (phase !== 'downloading') return
      percent = progress.percent
      onView(view())
    })
    // Without a listener an 'error' event would throw. Check and download failures also reject, and are handled there.
    updater.on('error', (error) => {
      console.error('Update error:', error.message)
      if (restarting) onRestartFailed()
    })
  }

  const installed = store.read()
  if (installed?.version === currentVersion) {
    store.clear()
    update = installed
    show('updated')
  }

  return {
    async check() {
      if (!updater) return 'unsupported'
      if (phase && phase !== 'updated') {
        show(phase)
        return 'available'
      }
      try {
        const result = await updater.checkForUpdates()
        if (!result?.isUpdateAvailable) return 'up-to-date'
        // Another check may have found it, and Install may have been clicked, while this one was waiting.
        if (phase === null || phase === 'updated') {
          const { version, releaseNotes } = result.updateInfo
          update = { version, notes: typeof releaseNotes === 'string' ? notesSince(releaseNotes, currentVersion) : '' }
          show('available')
        }
        return 'available'
      } catch {
        return 'failed'
      }
    },
    async install() {
      if (!updater || (phase !== 'available' && phase !== 'failed')) return
      percent = 0
      show('downloading')
      try {
        await updater.downloadUpdate()
        store.write(update)
        show('ready')
      } catch {
        show('failed')
      }
    },
    later() {
      wanted = false
      if (phase === 'updated') phase = null
      onView(null)
      clearTimeout(reminder)
      if (phase) reminder = setTimeout(() => phase && show(phase), remindMs)
    },
    hide() {
      if (phase !== 'downloading') return
      wanted = false
      onView(null)
    },
    async restart() {
      if (!updater || phase !== 'ready' || busy || restarting) return
      restarting = true
      clearTimeout(reminder)
      onView(null)
      await beforeRestart()
      updater.quitAndInstall(true, true)
    },
    setBusy(next) {
      if (busy === next) return
      busy = next
      if (phase === 'ready') onView(view())
    },
    view,
    dispose: () => clearTimeout(reminder),
  }
}

export function createPendingUpdateStore(path: string): PendingUpdateStore {
  return {
    read() {
      try {
        const saved = JSON.parse(readFileSync(path, 'utf8')) as Partial<PendingUpdate> | null
        return typeof saved?.version === 'string' && typeof saved.notes === 'string'
          ? { version: saved.version, notes: saved.notes }
          : null
      } catch {
        return null
      }
    },
    write(update) {
      try {
        writeFileSync(path, JSON.stringify(update))
      } catch (error) {
        // Only the "what changed" card is lost; the update itself still installs.
        console.error('Could not save the pending update:', error)
      }
    },
    clear() {
      if (existsSync(path)) rmSync(path, { force: true })
    },
  }
}

/** Stands in for electron-updater: offers `version`, "downloads" it, and calls `onInstall` for the restart. */
export function createFakeUpdater(version: string, onInstall: () => void = () => undefined): UpdaterLike {
  const progress: ((progress: { percent: number }) => void)[] = []
  return {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    on(event: string, listener: unknown) {
      if (event === 'download-progress') progress.push(listener as (progress: { percent: number }) => void)
    },
    checkForUpdates: async () => ({
      isUpdateAvailable: true,
      updateInfo: { version, releaseNotes: `## v${version}\n\n- Faster Stage reloads\n- Fixed a Canvas crash\n` },
    }),
    async downloadUpdate() {
      for (const percent of [20, 60, 100]) {
        progress.forEach((listener) => listener({ percent }))
        await new Promise((resolve) => setTimeout(resolve, 150))
      }
    },
    quitAndInstall: onInstall,
  }
}
