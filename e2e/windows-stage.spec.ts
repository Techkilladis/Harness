import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openProject, tempDir } from './harness'

function findCaptureDirs(userData: string): string[] {
  const projectsDir = join(userData, 'projects')
  if (!existsSync(projectsDir)) return []
  const out: string[] = []
  for (const proj of readdirSync(projectsDir)) {
    const capturesDir = join(projectsDir, proj, 'captures')
    if (!existsSync(capturesDir)) continue
    for (const cap of readdirSync(capturesDir)) {
      out.push(join(capturesDir, cap))
    }
  }
  return out
}

function readLastUserPrompt(userData: string): { text: string; images?: unknown[] } | null {
  const projectsDir = join(userData, 'projects')
  if (!existsSync(projectsDir)) return null
  for (const proj of readdirSync(projectsDir)) {
    const eventsDir = join(projectsDir, proj, 'events')
    if (!existsSync(eventsDir)) continue
    for (const file of readdirSync(eventsDir)) {
      if (!file.endsWith('.sqlite')) continue
      const db = new DatabaseSync(join(eventsDir, file))
      try {
        const rows = db.prepare('SELECT payload FROM events ORDER BY seq DESC').all() as { payload: string }[]
        for (const row of rows) {
          const parsed = JSON.parse(row.payload) as { type: string; text?: string; images?: unknown[] }
          if (parsed.type === 'user-prompt') {
            return { text: parsed.text ?? '', images: parsed.images }
          }
        }
      } finally {
        db.close()
      }
    }
  }
  return null
}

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

    // Record is disabled before attaching a target; attaching enables both Record and Annotate.
    await expect(window.getByRole('button', { name: 'Record' })).toBeDisabled()

    // Attach the fake native Windows target via the picker.
    await window.getByRole('button', { name: 'Windows window picker' }).click()
    await window.getByRole('menuitem', { name: /Harness WPF Fixture/ }).click()
    await expect(window.getByText(/Tracking.*Harness WPF Fixture/)).toBeVisible()

    // Record and Annotate both enable when a Windows Target App is attached.
    await expect(window.getByRole('button', { name: 'Record' })).toBeEnabled()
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

test('Windows Stage: click resolves UIA element with AutomationId, ControlType, Name, and ancestor path', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window } = await openProject('test/fixtures/claude/image.jsonl', 'Claude', { userData, folder })
  try {
    const fakeWindow = {
      hwnd: '0x1234',
      pid: 9999,
      processName: 'HarnessFixture',
      title: 'Harness WPF Fixture',
      bounds: { x: 0, y: 0, width: 480, height: 360 },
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
        ipcMain.removeHandler('windows-stage:element-at')
        ipcMain.handle('windows-stage:element-at', (_event, nx: number, ny: number) => {
          if (nx < 0.5 && ny < 0.5) {
            return {
              selector: '#IncrementButton',
              outerHtml: '<Button AutomationId="IncrementButton" Name="Increment" />',
              uiaPath: ['Window#MainWindow', 'Group#RootPanel', 'Group#ButtonRow', 'Button#IncrementButton'],
              normalizedRect: { x: 0.05, y: 0.33, width: 0.2, height: 0.1 },
              ancestors: [
                {
                  selector: '#MainWindow',
                  outerHtml: '<Window AutomationId="MainWindow" Name="Harness WPF Fixture" />',
                  uiaPath: ['Window#MainWindow'],
                  normalizedRect: { x: 0, y: 0, width: 1, height: 1 },
                },
                {
                  selector: '#RootPanel',
                  outerHtml: '<Group AutomationId="RootPanel" />',
                  uiaPath: ['Window#MainWindow', 'Group#RootPanel'],
                  normalizedRect: { x: 0.02, y: 0.1, width: 0.96, height: 0.85 },
                },
                {
                  selector: '#ButtonRow',
                  outerHtml: '<Group AutomationId="ButtonRow" />',
                  uiaPath: ['Window#MainWindow', 'Group#RootPanel', 'Group#ButtonRow'],
                  normalizedRect: { x: 0.04, y: 0.3, width: 0.5, height: 0.15 },
                },
                {
                  selector: '#IncrementButton',
                  outerHtml: '<Button AutomationId="IncrementButton" Name="Increment" />',
                  uiaPath: ['Window#MainWindow', 'Group#RootPanel', 'Group#ButtonRow', 'Button#IncrementButton'],
                  normalizedRect: { x: 0.05, y: 0.33, width: 0.2, height: 0.1 },
                },
              ],
              element: {
                automationId: 'IncrementButton',
                controlType: 'Button',
                name: 'Increment',
                rect: { x: 24, y: 120, width: 96, height: 36 },
                ancestorPath: [
                  {
                    automationId: 'MainWindow',
                    controlType: 'Window',
                    name: 'Harness WPF Fixture',
                    rect: { x: 0, y: 0, width: 480, height: 360 },
                  },
                  {
                    automationId: 'RootPanel',
                    controlType: 'Group',
                    name: '',
                    rect: { x: 10, y: 36, width: 460, height: 306 },
                  },
                  {
                    automationId: 'ButtonRow',
                    controlType: 'Group',
                    name: '',
                    rect: { x: 19, y: 108, width: 240, height: 54 },
                  },
                ],
              },
            }
          }
          return null
        })
        ipcMain.removeAllListeners('windows-stage:attach')
        ipcMain.on('windows-stage:attach', () => undefined)
        ipcMain.removeAllListeners('windows-stage:detach')
        ipcMain.on('windows-stage:detach', () => undefined)
        ipcMain.removeAllListeners('windows-stage:sync')
        ipcMain.on('windows-stage:sync', () => undefined)
      },
      { win: fakeWindow, frozen: frozenDataUrl },
    )

    await window.getByRole('button', { name: 'Windows window picker' }).click()
    await window.getByRole('menuitem', { name: /Harness WPF Fixture/ }).click()
    await expect(window.getByText(/Tracking.*Harness WPF Fixture/)).toBeVisible()

    await window.getByRole('button', { name: 'Annotate' }).click()
    const overlay = window.getByLabel('Windows region annotation overlay')
    await expect(overlay).toBeVisible()
    const box = (await overlay.boundingBox())!

    // Click in upper-left quadrant -> resolves UIA element #IncrementButton.
    await window.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.25)
    const dialog = window.getByRole('dialog', { name: 'Add annotation' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('#IncrementButton')).toBeVisible()
    await expect(dialog.getByText('Window#MainWindow > Group#RootPanel > Group#ButtonRow > Button#IncrementButton')).toBeVisible()

    // Alt+wheel walks up to parent #ButtonRow and back down to #IncrementButton.
    await window.keyboard.down('Alt')
    await window.mouse.wheel(0, -100)
    await expect(dialog.getByText('#ButtonRow')).toBeVisible()
    await expect(dialog.getByText('Window#MainWindow > Group#RootPanel > Group#ButtonRow', { exact: true })).toBeVisible()
    await window.mouse.wheel(0, 100)
    await expect(dialog.getByText('#IncrementButton')).toBeVisible()
    await window.keyboard.up('Alt')

    await window.getByLabel('Annotation comment').fill('Make Increment button wider')
    await window.getByRole('button', { name: 'Add', exact: true }).click()

    // Click in lower-right quadrant -> sidecar returns null -> falls back to region annotation.
    await window.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.85)
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(/region/)).toBeVisible()
    await window.getByRole('button', { name: 'Cancel', exact: true }).click()

    // Send the element annotation and verify the sent annotation pill + unresolved pin render.
    await window.getByLabel('Prompt').fill('Please update WPF button')
    await window.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(window.getByText('Please update WPF button')).toBeVisible()
    await expect(window.getByRole('list', { name: 'Sent annotations' }).getByText('#1')).toBeVisible()
    await expect(window.getByText('1 sent pin')).toBeVisible()
    await expect(window.getByRole('list', { name: 'Unresolved pins' }).getByText('#IncrementButton')).toBeVisible()
  } finally {
    await harness.close()
  }
})

test('Windows Recording: captures Target App window, enriches clicks with UIA elements, and delivers Context Pack', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    // Open a real native window so desktopCapturer finds its HWND source and IsWindow stays true.
    await harness.evaluate(async ({ BrowserWindow, ipcMain }) => {
      const targetWin = new BrowserWindow({
        width: 480,
        height: 360,
        title: 'Harness WPF Fixture',
        show: true,
        backgroundColor: '#2563eb',
      })
      await targetWin.loadURL('data:text/html,<body style="margin:0;background:#2563eb;color:white;font:24px sans-serif"><button id="inc">Increment</button></body>')
      const buf = targetWin.getNativeWindowHandle()
      const hwndVal = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
      const winInfo = {
        hwnd: `0x${hwndVal.toString(16)}`,
        pid: process.pid,
        processName: 'HarnessFixture',
        title: 'Harness WPF Fixture',
        bounds: { x: 0, y: 0, width: 480, height: 360 },
        minSize: { width: 200, height: 150 },
        minimized: false,
      }
      ;(globalThis as Record<string, unknown>).__testTargetWin = targetWin
      ipcMain.removeHandler('windows-stage:list')
      ipcMain.handle('windows-stage:list', () => [winInfo])
    })

    await window.getByRole('button', { name: 'Windows window picker' }).click()
    await window.getByRole('menuitem', { name: /Harness WPF Fixture/ }).click()
    await expect(window.getByText(/Tracking.*Harness WPF Fixture/)).toBeVisible()

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()

    const stopBtn = window.getByRole('button', { name: 'Stop recording' })
    await expect(stopBtn).toBeVisible()
    await window.waitForTimeout(350)

    // Pause and resume recording cleanly (suspends and re-enables Windows input hooks).
    const pauseBtn = window.getByRole('button', { name: 'Pause recording' })
    await pauseBtn.click()
    const resumeBtn = window.getByRole('button', { name: 'Resume recording' })
    await expect(resumeBtn).toBeVisible()
    await resumeBtn.click()
    await expect(pauseBtn).toBeVisible()

    // Emit a UIA-enriched click input event as delivered from the UIA sidecar to the main window.
    await harness.evaluate(({ BrowserWindow }) => {
      const mainWin = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Harness')
      mainWin?.webContents.send('recording:input-event', {
        kind: 'click',
        label: 'Increment (Button)',
        selector: '#IncrementBtn',
        x: 120,
        y: 140,
        viewportWidth: 480,
        viewportHeight: 360,
        element: {
          automationId: 'IncrementBtn',
          controlType: 'Button',
          name: 'Increment',
          rect: { x: 96, y: 124, width: 96, height: 32 },
          ancestorPath: [
            { automationId: 'MainWindow', controlType: 'Window', name: 'Harness WPF Fixture' },
            { automationId: 'ControlsPanel', controlType: 'Group', name: '' },
          ],
        },
      })
    })
    await window.waitForTimeout(350)
    await stopBtn.click()

    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('Recording ·')

    const dirs = findCaptureDirs(userData)
    expect(dirs).toHaveLength(1)
    const md = readFileSync(join(dirs[0]!, 'context.md'), 'utf8')
    expect(md).toContain('windows://HarnessFixture')
    expect(md).toContain('**Event** (click)')
    expect(md).toContain('Increment (Button)')
    expect(md).toContain('#IncrementBtn')
    expect(md).toContain('Window#MainWindow > Group#ControlsPanel > Button#IncrementBtn')

    const pack = JSON.parse(readFileSync(join(dirs[0]!, 'pack.json'), 'utf8')) as {
      note?: string
      events: { kind: string; selector?: string; element?: { automationId?: string } }[]
    }
    expect(pack.note ?? '').not.toContain('Input hooks failed')
    expect(pack.events.length).toBeGreaterThanOrEqual(1)
    expect(pack.events[0]?.element?.automationId).toBe('IncrementBtn')

    // Deliver the Windows Context Pack to Claude and verify prompt attachment.
    const promptBox = panel.getByRole('textbox', { name: 'Prompt' })
    await promptBox.fill('Fix Increment button in WPF app')
    await promptBox.press('Enter')

    await expect(chip).toHaveCount(0)
    await expect(panel.getByText(/Fix Increment button in WPF app/)).toBeVisible()
    await expect.poll(() => readLastUserPrompt(userData)).not.toBeNull()
    const delivered = readLastUserPrompt(userData)!
    expect(delivered.text).toContain('## Recordings (1)')
    expect(delivered.images?.length).toBeGreaterThanOrEqual(1)
  } finally {
    await window
      .evaluate(() => {
        const g = globalThis as unknown as { harness?: { windowsStage?: { detach?: () => void } } }
        g.harness?.windowsStage?.detach?.()
      })
      .catch(() => undefined)
    await harness
      .evaluate(() => {
        const w = (globalThis as Record<string, unknown>).__testTargetWin as
          | { isDestroyed?: () => boolean; destroy?: () => void }
          | undefined
        if (w && !w.isDestroyed?.()) w.destroy?.()
      })
      .catch(() => undefined)
    await harness.close()
  }
})

test('Windows Recording: hook failure fallback yields scene-only keyframes and notes failure in context.md timeline', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    // Use a real BrowserWindow HWND for capture, but pid: -1 so harness-uia.exe rejects start-hooks.
    await harness.evaluate(async ({ BrowserWindow, ipcMain }) => {
      const targetWin = new BrowserWindow({
        width: 480,
        height: 360,
        title: 'Harness WPF Fallback',
        show: true,
        backgroundColor: '#16a34a',
      })
      await targetWin.loadURL('data:text/html,<body style="margin:0;background:#16a34a;color:white">Fallback</body>')
      const buf = targetWin.getNativeWindowHandle()
      const hwndVal = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
      const winInfo = {
        hwnd: `0x${hwndVal.toString(16)}`,
        pid: -1,
        processName: 'HarnessFallback',
        title: 'Harness WPF Fallback',
        bounds: { x: 0, y: 0, width: 480, height: 360 },
        minSize: { width: 200, height: 150 },
        minimized: false,
      }
      ;(globalThis as Record<string, unknown>).__testTargetWin = targetWin
      ipcMain.removeHandler('windows-stage:list')
      ipcMain.handle('windows-stage:list', () => [winInfo])
    })

    await window.getByRole('button', { name: 'Windows window picker' }).click()
    await window.getByRole('menuitem', { name: /Harness WPF Fallback/ }).click()
    await expect(window.getByText(/Tracking.*Harness WPF Fallback/)).toBeVisible()

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()

    const stopBtn = window.getByRole('button', { name: 'Stop recording' })
    await expect(stopBtn).toBeVisible()
    await window.waitForTimeout(400)
    await stopBtn.click()

    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('Recording ·')

    const dirs = findCaptureDirs(userData)
    expect(dirs).toHaveLength(1)
    const md = readFileSync(join(dirs[0]!, 'context.md'), 'utf8')
    expect(md).toContain('Input hooks failed; keyframes come only from scene changes')
    const timeline = md.slice(md.indexOf('## Timeline'))
    expect(timeline).toContain('Input hooks failed; keyframes come only from scene changes')

    const pack = JSON.parse(readFileSync(join(dirs[0]!, 'pack.json'), 'utf8')) as {
      note?: string
      keyframes: { reason: string }[]
    }
    expect(pack.note).toContain('Input hooks failed; keyframes come only from scene changes')
    expect(pack.keyframes.length).toBeGreaterThanOrEqual(1)
    expect(pack.keyframes.every((k) => k.reason !== 'event')).toBe(true)
  } finally {
    await window
      .evaluate(() => {
        const g = globalThis as unknown as { harness?: { windowsStage?: { detach?: () => void } } }
        g.harness?.windowsStage?.detach?.()
      })
      .catch(() => undefined)
    await harness
      .evaluate(() => {
        const w = (globalThis as Record<string, unknown>).__testTargetWin as
          | { isDestroyed?: () => boolean; destroy?: () => void }
          | undefined
        if (w && !w.isDestroyed?.()) w.destroy?.()
      })
      .catch(() => undefined)
    await harness.close()
  }
})
