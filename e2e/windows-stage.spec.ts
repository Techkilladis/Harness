import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('Windows Stage: suggests *.csproj Run Command and opens window picker', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    // 1. *.csproj suggestion shows up in Run Commands review menu.
    await window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    await expect(window.getByText('HarnessFixture', { exact: true })).toBeVisible()
    await expect(window.getByText(/dotnet run --project "HarnessFixture\.csproj"/)).toBeVisible()
    await window.getByRole('button', { name: 'Confirm' }).click()

    // 2. Auto-restart checkbox toggles and persists.
    const autoRestart = window.getByRole('checkbox', { name: 'Auto-restart after Agent turns' })
    await expect(autoRestart).not.toBeChecked()
    await autoRestart.check()
    await expect(autoRestart).toBeChecked()
    await window.keyboard.press('Escape')

    await window.getByRole('button', { name: 'Target App switcher' }).click()
    await expect(window.getByRole('checkbox', { name: 'Auto-restart after Agent turns' })).toBeChecked()
    await window.keyboard.press('Escape')

    // 3. Windows window picker button exists and opens its menu.
    const picker = window.getByRole('button', { name: 'Windows window picker' })
    await expect(picker).toBeVisible()
    await picker.click()
    await expect(window.getByRole('menu', { name: 'Open windows' })).toBeVisible()
  } finally {
    await harness.close()
  }
})

test('Windows Stage: Annotate swaps to frozen mirror, drags region annotation, and exits', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    const fakeWindow = {
      hwnd: '0x1234',
      pid: 9999,
      processName: 'HarnessFixture',
      title: 'Harness WPF Fixture',
      bounds: { x: 0, y: 0, width: 640, height: 480 },
      minSize: { width: 200, height: 150 },
      minimized: false,
    }
    const frozenDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

    await harness.evaluate(
      ({ ipcMain }, { win, frozen }) => {
        ipcMain.removeHandler('windows-stage:list')
        ipcMain.handle('windows-stage:list', () => [win])
        ipcMain.removeHandler('windows-stage:freeze')
        ipcMain.handle('windows-stage:freeze', () => frozen)
        ipcMain.removeAllListeners('windows-stage:attach')
        ipcMain.on('windows-stage:attach', () => undefined)
        ipcMain.removeAllListeners('windows-stage:detach')
        ipcMain.on('windows-stage:detach', () => undefined)
        ipcMain.removeAllListeners('windows-stage:sync')
        ipcMain.on('windows-stage:sync', () => undefined)
      },
      { win: fakeWindow, frozen: frozenDataUrl },
    )

    // Attach the fake native Windows target via the picker.
    await window.getByRole('button', { name: 'Windows window picker' }).click()
    await window.getByRole('menuitem', { name: /Harness WPF Fixture/ }).click()
    await expect(window.getByText(/Tracking.*Harness WPF Fixture/)).toBeVisible()

    // Record stays disabled without a web Stage URL; Annotate enables.
    await expect(window.getByRole('button', { name: 'Record' })).toBeDisabled()
    const annotateBtn = window.getByRole('button', { name: 'Annotate' })
    await expect(annotateBtn).toBeEnabled()

    // Toggle Annotate ON -> swaps to frozen mirror overlay.
    await annotateBtn.click()
    const overlay = window.getByLabel('Windows region annotation overlay')
    await expect(overlay).toBeVisible()
    await expect(overlay.locator('img')).toHaveAttribute('src', frozenDataUrl)

    // Drag a region on the frozen mirror and submit a comment.
    const box = (await overlay.boundingBox())!
    await window.mouse.move(box.x + 60, box.y + 60)
    await window.mouse.down()
    await window.mouse.move(box.x + 180, box.y + 140)
    await window.mouse.up()

    await window.getByLabel('Annotation comment').fill('Fix button spacing here')
    await window.getByRole('button', { name: 'Add', exact: true }).click()

    // Annotation chip lands in the Agent Panel and pin renders on the frozen mirror.
    await expect(window.getByText('Fix button spacing here')).toBeVisible()
    await expect(overlay.getByText('1', { exact: true })).toBeVisible()

    // Exit Annotate -> restores tracking view.
    await annotateBtn.click()
    await expect(overlay).toBeHidden()
    await expect(window.getByText(/Tracking.*Harness WPF Fixture/)).toBeVisible()
  } finally {
    await harness.close()
  }
})
