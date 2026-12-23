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

test('Android Stage: region Annotation freezes the Stage, pins a region, delivers chip, and Restart lights up on Agent changes', async () => {
  const userData = tempDir()
  const folder = tempDir()
  mkdirSync(join(folder, 'android', 'app'), { recursive: true })
  writeFileSync(
    join(folder, 'android', 'app', 'build.gradle'),
    `android { defaultConfig { applicationId "com.harness.fixture" } }`,
  )

  const { harness, window, panel } = await openProject('test/fixtures/claude/write-approved.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    // 1. Confirm suggested Android Run Command and start it (mocked) so Restart tracks it.
    await harness.evaluate(({ ipcMain }) => {
      ;(globalThis as Record<string, unknown>).__androidRunEvents = []
      ipcMain.removeHandler('run-commands:start')
      ipcMain.handle('run-commands:start', (event, folder, cmd) => {
        ;((globalThis as Record<string, unknown>).__androidRunEvents as string[]).push(`start:${cmd.id}`)
        const state = { id: cmd.id, status: 'running' }
        event.sender.send('run-commands:event', { folder, type: 'state', state })
        return state
      })
      ipcMain.removeHandler('run-commands:stop')
      ipcMain.handle('run-commands:stop', (event, folder, id) => {
        ;((globalThis as Record<string, unknown>).__androidRunEvents as string[]).push(`stop:${id}`)
        event.sender.send('run-commands:event', { folder, type: 'state', state: { id, status: 'stopped' } })
      })
      ipcMain.removeHandler('android-stage:list')
      ipcMain.handle('android-stage:list', () => [
        { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device', model: 'Pixel 8' },
      ])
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
      ipcMain.on('android-stage:input', () => undefined)
    })

    await window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    await window.getByRole('button', { name: 'Confirm' }).click()
    await window.getByRole('button', { name: 'Run' }).first().click()
    await window.keyboard.press('Escape')

    // 2. Attach Android device.
    await window.getByRole('button', { name: 'Android device picker' }).click()
    await window.getByRole('menu', { name: 'Android devices' }).getByRole('menuitem', { name: /Pixel 8/ }).click()
    await expect(window.getByLabel('Android screen: Pixel 8')).toBeVisible()

    // 3. Click Annotate -> frozen Android overlay renders; drag a region and add a comment.
    await window.getByRole('button', { name: 'Annotate' }).click()
    const overlay = window.getByLabel('Android region annotation overlay')
    await expect(overlay).toBeVisible()
    const box = (await overlay.boundingBox())!
    await window.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2)
    await window.mouse.down()
    await window.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5)
    await window.mouse.up()

    const commentBox = overlay.getByLabel('Annotation comment')
    await expect(commentBox).toBeVisible()
    await commentBox.fill('Tighten Android card spacing')
    await overlay.getByRole('button', { name: 'Add' }).click()

    await expect(overlay.locator('.annotate-pin')).toHaveText('1')
    await expect(panel.getByText(/#1.*region/)).toBeVisible()
    await expect(panel.getByText(/Tighten Android card spacing/)).toBeVisible()

    // Escape exits Annotate back to live Android screen.
    await window.keyboard.press('Escape')
    await expect(overlay).toBeHidden()
    await expect(window.getByLabel('Android screen: Pixel 8')).toBeVisible()

    // 4. Send a prompt whose turn changes files -> Restart Stage lights up.
    await panel.getByRole('textbox', { name: 'Prompt' }).fill('create note.txt')
    await panel.getByRole('button', { name: 'Send' }).click()
    await panel.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(panel.locator('.diff-block > summary')).toContainText('1 file changed')

    const restartBtn = window.getByRole('button', { name: 'Restart Stage' })
    await expect(restartBtn).toBeVisible()
    await expect(restartBtn).toHaveClass(/restart-needed/)
    await expect(restartBtn).toHaveAttribute('title', 'Changed files: restart to see them')

    await restartBtn.click()
    await expect
      .poll(async () => harness.evaluate(() => (globalThis as Record<string, unknown>).__androidRunEvents as string[]))
      .toContain('stop:android:android')
    await expect(restartBtn).not.toHaveClass(/restart-needed/)

    // 5. After sending, the Annotation pin remains as a numbered sent pin on re-entering Annotate.
    await window.getByRole('button', { name: 'Annotate' }).click()
    await expect(window.getByLabel('Android region annotation overlay').locator('.annotate-pin.sent')).toHaveText('1')
  } finally {
    await harness.close()
  }
})

test('Android Stage: element Annotation hit-tests uiautomator dump, captures element identity, and supports Alt+scroll', async () => {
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
    await harness.evaluate(({ ipcMain }) => {
      ;(globalThis as Record<string, unknown>).__androidFreezeCalls = 0
      ipcMain.removeHandler('android-stage:list')
      ipcMain.handle('android-stage:list', () => [
        { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device', model: 'Pixel 8' },
      ])
      ipcMain.removeAllListeners('android-stage:attach')
      ipcMain.on('android-stage:attach', (event, dev) => {
        event.sender.send('android-stage:event', {
          type: 'status',
          status: 'streaming',
          device: dev,
          videoWidth: 1080,
          videoHeight: 2400,
        })
      })
      ipcMain.removeAllListeners('android-stage:detach')
      ipcMain.on('android-stage:detach', () => undefined)
      ipcMain.removeAllListeners('android-stage:input')
      ipcMain.on('android-stage:input', () => undefined)
      ipcMain.removeHandler('android-stage:freeze')
      ipcMain.handle('android-stage:freeze', () => {
        ;(globalThis as Record<string, unknown>).__androidFreezeCalls =
          ((globalThis as Record<string, unknown>).__androidFreezeCalls as number) + 1
      })
      ipcMain.removeHandler('android-stage:element-at')
      ipcMain.handle('android-stage:element-at', () => ({
        selector: '#submit_button',
        outerHtml:
          '<Button resource-id="com.harness.fixture:id/submit_button" class="android.widget.Button" text="Submit" bounds="[96,540][984,680]" />',
        normalizedRect: { x: 96 / 1080, y: 540 / 2400, width: 888 / 1080, height: 140 / 2400 },
        element: {
          resourceId: 'com.harness.fixture:id/submit_button',
          className: 'android.widget.Button',
          text: 'Submit',
          rect: { x: 96, y: 540, width: 888, height: 140 },
          ancestorPath: [],
        },
        ancestors: [
          {
            selector: '#card',
            outerHtml:
              '<ViewGroup resource-id="com.harness.fixture:id/card" class="android.view.ViewGroup" bounds="[48,320][1032,760]" />',
            normalizedRect: { x: 48 / 1080, y: 320 / 2400, width: 984 / 1080, height: 440 / 2400 },
          },
          {
            selector: '#submit_button',
            outerHtml:
              '<Button resource-id="com.harness.fixture:id/submit_button" class="android.widget.Button" text="Submit" bounds="[96,540][984,680]" />',
            normalizedRect: { x: 96 / 1080, y: 540 / 2400, width: 888 / 1080, height: 140 / 2400 },
          },
        ],
      }))
    })

    await window.getByRole('button', { name: 'Android device picker' }).click()
    await window.getByRole('menu', { name: 'Android devices' }).getByRole('menuitem', { name: /Pixel 8/ }).click()
    await expect(window.getByLabel('Android screen: Pixel 8')).toBeVisible()

    await window.getByRole('button', { name: 'Annotate' }).click()
    const overlay = window.getByLabel('Android region annotation overlay')
    await expect(overlay).toBeVisible()
    await expect
      .poll(async () => harness.evaluate(() => (globalThis as Record<string, unknown>).__androidFreezeCalls as number))
      .toBe(1)

    const box = (await overlay.boundingBox())!
    await window.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25)

    const popover = overlay.getByRole('dialog', { name: 'Add annotation' })
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('#submit_button')

    // Alt+scroll up walks to the parent container (#card), then back down to #submit_button.
    await window.keyboard.down('Alt')
    await window.mouse.wheel(0, -100)
    await expect(popover).toContainText('#card')
    await window.mouse.wheel(0, 100)
    await expect(popover).toContainText('#submit_button')
    await window.keyboard.up('Alt')

    await popover.getByLabel('Annotation comment').fill('Make Submit button taller')
    await popover.getByRole('button', { name: 'Add' }).click()

    await expect(overlay.locator('.annotate-pin')).toHaveText('1')
    await expect(panel.getByText(/#1.*#submit_button/)).toBeVisible()
    await expect(panel.getByText(/Make Submit button taller/)).toBeVisible()
  } finally {
    await harness.close()
  }
})

test('Android Stage: React Native element Annotation includes component path and source', async () => {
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
    await harness.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('android-stage:list')
      ipcMain.handle('android-stage:list', () => [
        { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device', model: 'Pixel 8' },
      ])
      ipcMain.removeAllListeners('android-stage:attach')
      ipcMain.on('android-stage:attach', (event, dev) => {
        event.sender.send('android-stage:event', {
          type: 'status',
          status: 'streaming',
          device: dev,
          videoWidth: 1080,
          videoHeight: 2400,
        })
      })
      ipcMain.removeAllListeners('android-stage:detach')
      ipcMain.on('android-stage:detach', () => undefined)
      ipcMain.removeAllListeners('android-stage:input')
      ipcMain.on('android-stage:input', () => undefined)
      ipcMain.removeHandler('android-stage:freeze')
      ipcMain.handle('android-stage:freeze', () => undefined)
      ipcMain.removeHandler('android-stage:element-at')
      ipcMain.handle('android-stage:element-at', () => ({
        selector: '#increment-button',
        outerHtml:
          '<Button resource-id="com.harness.fixture:id/increment-button" class="android.widget.Button" text="Increment" bounds="[96,540][984,680]" />',
        normalizedRect: { x: 96 / 1080, y: 540 / 2400, width: 888 / 1080, height: 140 / 2400 },
        reactPath: ['App', 'Pressable'],
        source: 'test/fixtures/android-rn/App.tsx:17',
        element: {
          resourceId: 'com.harness.fixture:id/increment-button',
          className: 'android.widget.Button',
          text: 'Increment',
          rect: { x: 96, y: 540, width: 888, height: 140 },
          ancestorPath: [],
        },
      }))
    })

    await window.getByRole('button', { name: 'Android device picker' }).click()
    await window.getByRole('menu', { name: 'Android devices' }).getByRole('menuitem', { name: /Pixel 8/ }).click()
    await expect(window.getByLabel('Android screen: Pixel 8')).toBeVisible()

    await window.getByRole('button', { name: 'Annotate' }).click()
    const overlay = window.getByLabel('Android region annotation overlay')
    await expect(overlay).toBeVisible()

    const box = (await overlay.boundingBox())!
    await window.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25)

    const popover = overlay.getByRole('dialog', { name: 'Add annotation' })
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('#increment-button')
    await expect(popover).toContainText('App > Pressable')
    await expect(popover).toContainText('test/fixtures/android-rn/App.tsx:17')

    await popover.getByLabel('Annotation comment').fill('Increase tap area')
    await popover.getByRole('button', { name: 'Add' }).click()

    await expect(overlay.locator('.annotate-pin')).toHaveText('1')
    await expect(panel.getByText(/#1.*#increment-button/)).toBeVisible()
    await expect(
      panel.locator('.annotation-selector'),
    ).toHaveAttribute('title', '#increment-button (test/fixtures/android-rn/App.tsx:17)')
  } finally {
    await harness.close()
  }
})

test('Android Stage: records scrcpy Stage with forwarded input events and notes physical-device touches', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const fakeDevices = [
      { id: 'emulator-5554', kind: 'emulator', label: 'Pixel 8', state: 'device', model: 'Pixel 8' },
    ]
    await harness.evaluate(
      ({ ipcMain }, { devices }) => {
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
        ipcMain.on('android-stage:input', (event, input) => {
          if (input?.type === 'touch' && input.action === 'down') {
            event.sender.send('recording:input-event', {
              kind: 'click',
              x: 180,
              y: 320,
              viewportWidth: 360,
              viewportHeight: 640,
              selector: '#increment-button',
              androidElement: {
                resourceId: 'com.harness.fixture:id/increment-button',
                className: 'android.widget.Button',
                text: 'Increment',
                rect: { x: 40, y: 260, width: 280, height: 120 },
                ancestorPath: [],
              },
            })
          }
        })
        ipcMain.removeHandler('recording:start')
        ipcMain.handle('recording:start', () => ({
          captureId: 'cap-android-e2e',
          sourceId: null,
          cropBounds: { x: 0, y: 0, width: 360, height: 640 },
          capturesDir: '',
          physicalTouchesNotCaptured: true,
        }))
        ipcMain.removeHandler('recording:stop')
        ipcMain.handle('recording:stop', (_event, payload) => {
          ;(globalThis as Record<string, unknown>).__androidRecordingStop = payload
          const note = "Touches on the physical device aren't captured"
          return {
            id: payload.captureId,
            dir: '',
            durationSec: payload.durationSec,
            url: payload.url,
            keyframes: [],
            transcript: [],
            events: payload.events ?? [],
            note: payload.physicalTouchesNotCaptured ? note : undefined,
            contextMd: `# Recording Context Pack\n- **Note:** ${note}\n\n## Timeline\n- \`0:00.0\` **Event** (note) — ${note}\n`,
            contextMdPath: '/tmp/cap-android-e2e/context.md',
            createdAt: Date.now(),
          }
        })
      },
      { devices: fakeDevices },
    )

    await window.getByRole('button', { name: 'Android device picker' }).click()
    await window.getByRole('menu', { name: 'Android devices' }).getByRole('menuitem', { name: /Pixel 8/ }).click()
    const canvas = window.getByLabel('Android screen: Pixel 8')
    await expect(canvas).toBeVisible()

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()
    await expect(window.getByRole('button', { name: 'Stop recording' })).toBeVisible()

    const box = (await canvas.boundingBox())!
    await window.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await window.waitForTimeout(200)

    await window.getByRole('button', { name: 'Stop recording' }).click()
    await expect(panel.getByRole('button', { name: /Preview Recording ·/ })).toBeVisible()

    const payload = await harness.evaluate(() => (globalThis as Record<string, unknown>).__androidRecordingStop)
    expect(payload).toMatchObject({
      captureId: 'cap-android-e2e',
      url: 'android://emulator-5554',
      physicalTouchesNotCaptured: true,
    })
    expect((payload as { events?: { selector?: string }[] }).events?.[0]?.selector).toBe('#increment-button')
  } finally {
    await harness.close()
  }
})
