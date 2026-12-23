import { describe, expect, it, vi } from 'vitest'
import { createFakeUpdater, setupUpdater } from './updater'

describe('setupUpdater', () => {
  it('does nothing when unpackaged and no testVersion is set', () => {
    const updater = createFakeUpdater()
    const checkSpy = vi.spyOn(updater, 'checkForUpdates')
    const onReady = vi.fn()

    const handle = setupUpdater({ isPackaged: false, updater, onUpdateReady: onReady })
    handle.checkNow()
    handle.restart()

    expect(checkSpy).not.toHaveBeenCalled()
    expect(onReady).not.toHaveBeenCalled()
  })

  it('checks for updates and notifies renderer when packaged', async () => {
    const updater = createFakeUpdater()
    const checkSpy = vi.spyOn(updater, 'checkForUpdates')
    const quitSpy = vi.spyOn(updater, 'quitAndInstall')
    const onReady = vi.fn()

    const handle = setupUpdater({ isPackaged: true, updater, onUpdateReady: onReady })
    expect(updater.autoDownload).toBe(true)
    expect(updater.autoInstallOnAppQuit).toBe(true)
    expect(checkSpy).toHaveBeenCalledTimes(1)

    updater.emit('update-downloaded', { version: '0.2.0' })
    expect(onReady).toHaveBeenCalledWith('0.2.0')

    handle.restart()
    expect(quitSpy).toHaveBeenCalledTimes(1)
  })

  it('simulates a ready update when testVersion is provided', async () => {
    const updater = createFakeUpdater()
    const checkSpy = vi.spyOn(updater, 'checkForUpdates')
    const onReady = vi.fn()

    setupUpdater({ isPackaged: false, updater, onUpdateReady: onReady, testVersion: '0.9.0' })
    await Promise.resolve()

    expect(checkSpy).not.toHaveBeenCalled()
    expect(onReady).toHaveBeenCalledWith('0.9.0')
  })

  it('reports checkForUpdates errors without throwing', async () => {
    const updater = createFakeUpdater()
    vi.spyOn(updater, 'checkForUpdates').mockRejectedValue(new Error('offline'))
    const onError = vi.fn()

    setupUpdater({ isPackaged: true, updater, onUpdateReady: vi.fn(), onError })
    await new Promise((r) => setTimeout(r, 0))

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'offline' }))
  })
})
