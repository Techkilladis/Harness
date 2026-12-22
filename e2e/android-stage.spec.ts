import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('Android Stage: suggests Gradle Run Command, picks device/AVD, forwards input, and surfaces logcat crash chip', async () => {
  const userData = tempDir()
  const folder = tempDir()
  mkdirSync(join(folder, 'android', 'app'), { recursive: true })
  writeFileSync(
    join(folder, 'android', 'app', 'build.gradle'),
    `android { defaultConfig { applicationId "com.harness.fixture" } }`,
  )

  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    // 1. Gradle Run Command suggestion appears with Android tag.
    await window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    await expect(window.getByText('Android (android)', { exact: true })).toBeVisible()
    await expect(window.getByText(/gradlew.*installDebug/)).toBeVisible()
    await window.getByRole('button', { name: 'Confirm' }).click()
    await window.keyboard.press('Escape')

    // Mock adb/AVD list and capture forwarded input events.
    const fakeDevices = [
      { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device', model: 'Pixel 8' },
      { id: 'avd:Medium_Phone', kind: 'avd', label: 'Medium_Phone', state: 'avd', avdName: 'Medium_Phone' },
    ]
    await harness.evaluate(
      ({ ipcMain }, { devices }) => {
        ;(globalThis as Record<string, unknown>).__androidInputs = []
        ipcMain.removeHandler('android-stage:list')
        ipcMain.handle('android-stage:list', () => devices)
        ipcMain.removeAllListeners('android-stage:attach')
        ipcMain.on('android-stage:attach', (event, dev) => {
          event.sender.send('android-stage:event', {
            type: 'status',
            status: 'streaming',
            device: dev,
            videoWidth: 360,
            videoHeight: 640,
          })
        })
        ipcMain.removeAllListeners('android-stage:detach')
        ipcMain.on('android-stage:detach', () => undefined)
        ipcMain.removeAllListeners('android-stage:input')
        ipcMain.on('android-stage:input', (_event, input) => {
          ;((globalThis as Record<string, unknown>).__androidInputs as unknown[]).push(input)
        })
      },
      { devices: fakeDevices },
    )

    // 2. Open Android device picker, verify adb device + headless AVD, attach emulator.
    const picker = window.getByRole('button', { name: 'Android device picker' })
    await expect(picker).toBeVisible()
    await picker.click()
    const menu = window.getByRole('menu', { name: 'Android devices' })
    await expect(menu).toBeVisible()
    await expect(menu.getByText('Pixel 8')).toBeVisible()
    await expect(menu.getByText('Medium_Phone')).toBeVisible()
    await expect(menu.getByText('AVD · headless')).toBeVisible()
    await menu.getByRole('menuitem', { name: /Pixel 8/ }).click()

    // 3. Stage canvas renders and forwards pointer + key input.
    const canvas = window.getByLabel('Android screen: Pixel 8')
    await expect(canvas).toBeVisible()
    const box = (await canvas.boundingBox())!
    await window.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await window.keyboard.press('Enter')

    await expect
      .poll(async () => {
        return harness.evaluate(() => ((globalThis as Record<string, unknown>).__androidInputs as unknown[]).length)
      })
      .toBeGreaterThanOrEqual(3)

    // 4. Filtered logcat entry appears in Console drawer, and FATAL EXCEPTION triggers crash chip.
    await harness.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Harness')
      mainWin?.webContents.send('android-stage:event', {
        type: 'log',
        level: 'info',
        tag: 'ReactNativeJS',
        text: 'Running "HarnessFixture"',
      })
      mainWin?.webContents.send('android-stage:event', {
        type: 'crash',
        error: 'FATAL EXCEPTION: main',
        packageName: 'com.harness.fixture',
      })
    })

    await expect(panel.getByRole('button', { name: /App crashed: attach\?/ })).toBeVisible()

    await window.getByRole('button', { name: 'Console (errors)' }).click()
    await expect(window.getByText('Running "HarnessFixture"')).toBeVisible()
    await expect(window.getByText('FATAL EXCEPTION: main')).toBeVisible()
  } finally {
    await harness.close()
  }
})
