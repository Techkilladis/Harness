import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateView } from '../shared/update'
import {
  createFakeUpdater,
  createPendingUpdateStore,
  createUpdateController,
  REMIND_MS,
  type PendingUpdate,
  type UpdaterLike,
} from './updater'

function setup(options: { updater?: UpdaterLike | null; pending?: PendingUpdate; currentVersion?: string } = {}) {
  const updater = options.updater === undefined ? createFakeUpdater('0.2.0') : options.updater
  const views: (UpdateView | null)[] = []
  const calls: string[] = []
  let pending = options.pending ?? null
  const store = {
    read: () => pending,
    write: (update: PendingUpdate) => void (pending = update),
    clear: () => void (pending = null),
  }
  if (updater) vi.spyOn(updater, 'quitAndInstall').mockImplementation(() => void calls.push('install'))
  const controller = createUpdateController({
    updater,
    currentVersion: options.currentVersion ?? '0.1.0',
    store,
    onView: (view) => views.push(view),
    beforeRestart: async () => void calls.push('shut down'),
    onRestartFailed: () => void calls.push('restart failed'),
  })
  return { controller, updater, views, calls, pending: () => pending }
}

/** Checks, clicks Install and lets the fake download finish. */
async function download(controller: ReturnType<typeof setup>['controller']) {
  await controller.check()
  const installing = controller.install()
  await vi.advanceTimersByTimeAsync(1000)
  await installing
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('update controller', () => {
  it('does nothing outside an installed build', async () => {
    const { controller, views } = setup({ updater: null })
    expect(await controller.check()).toBe('unsupported')
    expect(views).toEqual([])
  })

  it('asks before downloading, and says what changed', async () => {
    const { controller, updater } = setup()
    const downloadSpy = vi.spyOn(updater!, 'downloadUpdate')
    expect(await controller.check()).toBe('available')
    expect(updater!.autoDownload).toBe(false)
    expect(downloadSpy).not.toHaveBeenCalled()
    expect(controller.view()).toMatchObject({ phase: 'available', version: '0.2.0', notes: '- Faster Stage reloads\n- Fixed a Canvas crash' })
  })

  it('downloads after Install, reports progress, then asks to restart', async () => {
    const { controller, views, calls, pending } = setup()
    await download(controller)
    expect(views.filter((v) => v?.phase === 'downloading').map((v) => v?.percent)).toEqual([0, 20, 60, 100])
    expect(controller.view()?.phase).toBe('ready')
    expect(pending()?.version).toBe('0.2.0')
    expect(calls).toEqual([])
  })

  it('shuts Agents and Run Commands down before starting the installer', async () => {
    const { controller, calls, updater } = setup()
    await download(controller)
    await controller.restart()
    await controller.restart()
    expect(calls).toEqual(['shut down', 'install'])
    expect(updater!.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('asks again an hour after Later, for both cards', async () => {
    const { controller } = setup()
    await controller.check()
    controller.later()
    expect(controller.view()).toBeNull()
    await vi.advanceTimersByTimeAsync(REMIND_MS - 1)
    expect(controller.view()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(controller.view()?.phase).toBe('available')

    await download(controller)
    controller.later()
    expect(controller.view()).toBeNull()
    await vi.advanceTimersByTimeAsync(REMIND_MS)
    expect(controller.view()?.phase).toBe('ready')
  })

  it('installs on a normal quit after Later', () => {
    expect(setup().updater!.autoInstallOnAppQuit).toBe(true)
  })

  it('holds the restart card and the restart itself while something is running', async () => {
    const { controller, calls } = setup()
    controller.setBusy(true)
    await controller.check()
    expect(controller.view()?.phase).toBe('available')
    await download(controller)
    expect(controller.view()).toBeNull()
    await controller.restart()
    expect(calls).toEqual([])
    controller.setBusy(false)
    expect(controller.view()?.phase).toBe('ready')
  })

  it('keeps downloading after Hide, and comes back when it is ready', async () => {
    const { controller, views } = setup()
    await controller.check()
    const installing = controller.install()
    controller.hide()
    await vi.advanceTimersByTimeAsync(200)
    expect(views.at(-1)).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    await installing
    expect(controller.view()?.phase).toBe('ready')
  })

  it('stays quiet when the check fails', async () => {
    const { controller, updater, views } = setup()
    vi.spyOn(updater!, 'checkForUpdates').mockRejectedValue(new Error('offline'))
    expect(await controller.check()).toBe('failed')
    expect(views).toEqual([])
  })

  it('offers a retry when the download fails', async () => {
    const { controller, updater } = setup()
    vi.spyOn(updater!, 'downloadUpdate').mockRejectedValueOnce(new Error('offline'))
    await download(controller)
    expect(controller.view()?.phase).toBe('failed')
    const retry = controller.install()
    await vi.advanceTimersByTimeAsync(1000)
    await retry
    expect(controller.view()?.phase).toBe('ready')
  })

  it('reports being up to date', async () => {
    const { controller, updater } = setup()
    vi.spyOn(updater!, 'checkForUpdates').mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '0.1.0' } })
    expect(await controller.check()).toBe('up-to-date')
    expect(controller.view()).toBeNull()
  })

  it('a check from Settings brings a put-off card back instead of starting over', async () => {
    const { controller, updater } = setup()
    const checkSpy = vi.spyOn(updater!, 'checkForUpdates')
    await download(controller)
    controller.later()
    expect(await controller.check()).toBe('available')
    expect(controller.view()?.phase).toBe('ready')
    expect(checkSpy).toHaveBeenCalledTimes(1)
  })

  it('says what changed once, on the first launch after updating', () => {
    const { controller, pending } = setup({ currentVersion: '0.2.0', pending: { version: '0.2.0', notes: '- New' } })
    expect(controller.view()).toMatchObject({ phase: 'updated', version: '0.2.0', notes: '- New' })
    expect(pending()).toBeNull()
    controller.later()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says nothing about an update that has not been installed yet', () => {
    const { controller, pending } = setup({ pending: { version: '0.2.0', notes: '- New' } })
    expect(controller.view()).toBeNull()
    expect(pending()).not.toBeNull()
  })
})

describe('pending update store', () => {
  it('round-trips, and treats a missing file as nothing pending', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-update-'))
    try {
      const store = createPendingUpdateStore(join(dir, 'pending-update.json'))
      expect(store.read()).toBeNull()
      store.write({ version: '0.2.0', notes: '- New' })
      expect(store.read()).toEqual({ version: '0.2.0', notes: '- New' })
      store.clear()
      expect(store.read()).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
