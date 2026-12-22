import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openProject, tempDir } from './harness'

const FIXTURE_HTML = readFileSync('test/fixtures/web/index.html', 'utf8')
const AGENTS = [
  { agent: 'Claude', fixture: 'test/fixtures/claude/image.jsonl' },
  { agent: 'Codex', fixture: 'test/fixtures/codex/image.jsonl' },
  { agent: 'Antigravity', fixture: 'test/fixtures/antigravity/image.jsonl' },
] as const

let server: Server
let fixtureUrl: string

test.beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(FIXTURE_HTML)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  fixtureUrl = `http://127.0.0.1:${port}/`
})

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
})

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

test('Record/Stop pill creates a Context Pack and × discards and deletes it', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()

    const stopBtn = window.getByRole('button', { name: 'Stop recording' })
    await expect(stopBtn).toBeVisible()
    await expect(stopBtn).toContainText(/\d+:\d{2}/)
    await window.waitForTimeout(400)
    await stopBtn.click()

    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('Recording ·')

    const dirs = findCaptureDirs(userData)
    expect(dirs).toHaveLength(1)
    expect(existsSync(join(dirs[0]!, 'context.md'))).toBe(true)

    await chip.getByRole('button', { name: /Remove recording/ }).click()
    await expect(chip).toHaveCount(0)
    await expect.poll(() => existsSync(dirs[0]!)).toBe(false)
  } finally {
    await harness.close()
  }
})

test('Mic is on by default with Mute toggle; Processing… chip queues Send until ready', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()

    const muteBtn = window.getByRole('button', { name: 'Mute microphone' })
    await expect(muteBtn).toBeVisible()
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'false')
    await muteBtn.click()
    await expect(window.getByRole('button', { name: 'Unmute microphone' })).toHaveAttribute('aria-pressed', 'true')

    await window.waitForTimeout(200)
    await window.getByRole('button', { name: 'Stop recording' }).click()

    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    const promptBox = panel.getByRole('textbox', { name: 'Prompt' })
    await promptBox.fill('Check this narration')
    await promptBox.press('Enter')

    // Once the pack finishes processing, the prompt is delivered automatically.
    await expect(chip).toHaveCount(0)
    await expect(panel.getByText(/Check this narration/)).toBeVisible()
    await expect(panel.getByText(/## Recordings \(1\)/)).toBeVisible()
  } finally {
    await harness.close()
  }
})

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

for (const { agent, fixture } of AGENTS) {
  test(`${agent} receives a recorded Context Pack chip on send`, async () => {
    const userData = tempDir()
    const folder = tempDir()
    const { harness, window, panel } = await openProject(fixture, agent, { userData, folder })
    try {
      const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
      await urlInput.fill(fixtureUrl)
      await urlInput.press('Enter')

      const recordBtn = window.getByRole('button', { name: 'Record' })
      await expect(recordBtn).toBeEnabled()
      await recordBtn.click()
      await window.waitForTimeout(300)
      await window.getByRole('button', { name: 'Stop recording' }).click()

      const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
      await expect(chip).toBeVisible()
      await expect(chip).toContainText('Recording ·')

      const promptBox = panel.getByRole('textbox', { name: 'Prompt' })
      await promptBox.fill('Describe this recording')
      await promptBox.press('Enter')

      await expect(chip).toHaveCount(0)
      await expect(panel.getByText(/Describe this recording/)).toBeVisible()
      await expect.poll(() => readLastUserPrompt(userData)).not.toBeNull()
      const delivered = readLastUserPrompt(userData)!
      expect(delivered.text).toContain('## Recordings (1)')

      if (agent === 'Antigravity') {
        const tmpRoot = join(folder, '.harness', 'tmp')
        await expect.poll(() => existsSync(tmpRoot) && readdirSync(tmpRoot).length > 0).toBe(true)
        const [capDir] = readdirSync(tmpRoot)
        expect(existsSync(join(tmpRoot, capDir!, 'context.md'))).toBe(true)
        expect(delivered.text).toContain(`@.harness/tmp/${capDir}/context.md`)
        expect(delivered.images ?? []).toHaveLength(0)
      } else {
        expect(delivered.text).not.toContain('@.harness/tmp/')
        expect((delivered.images ?? []).length).toBeGreaterThan(0)
      }
    } finally {
      await harness.close()
    }
  })
}

test('Web clicks during recording are captured with their element and merged into context.md', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')

    const recordBtn = window.getByRole('button', { name: 'Record' })
    await expect(recordBtn).toBeEnabled()
    await recordBtn.click()

    const stopBtn = window.getByRole('button', { name: 'Stop recording' })
    await expect(stopBtn).toBeVisible()
    // Give the injected listener script a moment to attach to the Stage WebContentsView.
    await window.waitForTimeout(300)

    // Click the fixture's #save-btn inside the Stage WebContentsView via Electron main.
    await harness.evaluate(({ webContents }) => {
      const views = webContents.getAllWebContents()
      const stageWc = views.find((wc) => wc.getURL().startsWith('http://127.0.0.1:'))
      if (!stageWc) throw new Error('Stage WebContents not found')
      return stageWc.executeJavaScript("document.getElementById('save-btn')?.click()")
    })
    await window.waitForTimeout(350)

    await stopBtn.click()
    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('Recording ·')

    const dirs = findCaptureDirs(userData)
    expect(dirs).toHaveLength(1)
    const md = readFileSync(join(dirs[0]!, 'context.md'), 'utf8')
    expect(md).toContain('**Event** (click)')
    expect(md).toContain('#save-btn')
    const pack = JSON.parse(readFileSync(join(dirs[0]!, 'pack.json'), 'utf8')) as {
      events: { kind: string; selector?: string; x?: number; y?: number }[]
    }
    expect(pack.events.length).toBeGreaterThanOrEqual(1)
    expect(pack.events[0]!.kind).toBe('click')
    expect(pack.events[0]!.selector).toContain('save-btn')
  } finally {
    await harness.close()
  }
})

test('Pause/Resume, Ctrl+Shift+R, Esc discard, and read-only chip popover work on the Stage', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')
    await expect(window.getByRole('button', { name: 'Record' })).toBeEnabled()

    // Start via Ctrl+Shift+R, pause/resume, then discard via Esc.
    await window.keyboard.press('Control+Shift+R')
    const stopBtn = window.getByRole('button', { name: 'Stop recording' })
    await expect(stopBtn).toBeVisible()

    const pauseBtn = window.getByRole('button', { name: 'Pause recording' })
    await pauseBtn.click()
    await expect(window.getByRole('button', { name: 'Resume recording' })).toHaveAttribute('aria-pressed', 'true')
    await expect(stopBtn).toHaveClass(/paused/)

    await window.getByRole('button', { name: 'Resume recording' }).click()
    await expect(window.getByRole('button', { name: 'Pause recording' })).toHaveAttribute('aria-pressed', 'false')

    await window.keyboard.press('Escape')
    await expect(window.getByRole('button', { name: 'Record' })).toBeVisible()
    await expect(panel.getByRole('list', { name: 'Recordings' })).toHaveCount(0)
    expect(findCaptureDirs(userData)).toHaveLength(0)

    // Start and stop via Ctrl+Shift+R, then inspect the read-only chip popover.
    await window.keyboard.press('Control+Shift+R')
    await expect(stopBtn).toBeVisible()
    await window.waitForTimeout(300)
    await window.keyboard.press('Control+Shift+R')

    const chip = panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText('Recording ·')

    await chip.locator('.recording-chip-trigger').click()
    const popover = chip.getByRole('region', { name: 'Recording preview' })
    await expect(popover).toBeVisible()
    await expect(popover.locator('.recording-preview-duration')).toContainText(/\d+:\d{2}/)
    await expect(popover.locator('.recording-preview-transcript')).toContainText('Transcript')

    await window.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
  } finally {
    await harness.close()
  }
})

test('Recording targets last-focused panel in Tray (with badge) and waits on toolbar with no panel', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')
    await expect(window.getByRole('button', { name: 'Record' })).toBeEnabled()

    // Hide the Dock so the panel sits in the Tray as the last-focused panel.
    await window.keyboard.press('Control+b')
    const trayCard = window.getByRole('region', { name: 'Tray' }).locator('.tray-card').first()
    await expect(trayCard).toBeVisible()

    await window.keyboard.press('Control+Shift+R')
    await expect(window.getByRole('button', { name: 'Stop recording' })).toBeVisible()
    await window.waitForTimeout(250)
    await window.keyboard.press('Control+Shift+R')

    await expect(trayCard.locator('.tray-card-recordings')).toContainText('1 recording')

    // Restore the panel and verify the chip is attached there.
    await trayCard.locator('.tray-card-body').click()
    const restoredPanel = window.getByRole('region', { name: 'Claude Agent Panel' })
    await expect(restoredPanel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')).toContainText('Recording ·')

    // Close the only panel and record: chip should wait on the Stage toolbar.
    await restoredPanel.getByRole('button', { name: 'More actions' }).click()
    await window.getByRole('menuitem', { name: 'Close panel' }).click()
    await expect(window.getByRole('region', { name: 'Claude Agent Panel' })).toHaveCount(0)

    await window.keyboard.press('Control+Shift+R')
    await expect(window.getByRole('button', { name: 'Stop recording' })).toBeVisible()
    await window.waitForTimeout(250)
    await window.keyboard.press('Control+Shift+R')

    const waiting = window.getByRole('status', { name: 'Waiting recordings' })
    await expect(waiting).toBeVisible()
    await expect(waiting.locator('.recording-chip')).toContainText('Recording ·')

    await waiting.getByRole('button', { name: /Discard waiting recording/ }).click()
    await expect(waiting).toHaveCount(0)
  } finally {
    await harness.close()
  }
})

test('Recordings replay in Event Log; Keep holds raw media; Settings → Storage shows size and clears unkept raw video', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const first = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const urlInput = first.window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')
    await expect(first.window.getByRole('button', { name: 'Record' })).toBeEnabled()

    // Record clip 1, mark Keep, and send.
    await first.window.getByRole('button', { name: 'Record' }).click()
    await first.window.waitForTimeout(300)
    await first.window.getByRole('button', { name: 'Stop recording' }).click()
    const chip1 = first.panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip1).toBeVisible()
    await expect(chip1).toContainText('Recording ·')

    await chip1.getByRole('button', { name: /Keep recording/ }).click()
    await expect(chip1.getByRole('button', { name: /Release keep for recording/ })).toHaveAttribute('aria-pressed', 'true')

    const promptBox = first.panel.getByRole('textbox', { name: 'Prompt' })
    await promptBox.fill('Kept clip')
    await promptBox.press('Enter')
    await expect(chip1).toHaveCount(0)
    await expect(first.panel.getByRole('list', { name: 'Sent clips' }).first()).toContainText('Recording ·')

    // Record clip 2 (unkept) and send.
    await first.window.getByRole('button', { name: 'Record', exact: true }).click()
    await first.window.waitForTimeout(300)
    await first.window.getByRole('button', { name: 'Stop recording' }).click()
    const chip2 = first.panel.getByRole('list', { name: 'Recordings' }).locator('.recording-chip')
    await expect(chip2).toBeVisible()
    await expect(chip2).toContainText('Recording ·')

    await promptBox.fill('Unkept clip')
    await promptBox.press('Enter')
    await expect(chip2).toHaveCount(0)
    await expect(first.panel.getByRole('list', { name: 'Sent clips' })).toHaveCount(2)
    await expect.poll(() => readLastUserPrompt(userData)?.text ?? '').toContain('Unkept clip')

    // Ensure both capture directories have deterministic raw media files for retention verification.
    const dirs = findCaptureDirs(userData)
    expect(dirs).toHaveLength(2)
    for (const dir of dirs) {
      writeFileSync(join(dir, 'raw.webm'), Buffer.alloc(4096, 1))
    }
    const keptDir = dirs.find((d) => existsSync(join(d, 'retention.json')))!
    const unkeptDir = dirs.find((d) => d !== keptDir)!
    expect(keptDir).toBeTruthy()
    expect(unkeptDir).toBeTruthy()

    // Open Settings → Storage and verify totals + Clear raw video now.
    await first.window.getByRole('button', { name: 'Settings' }).click()
    const settings = first.window.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('tab', { name: 'Storage' }).click()

    await expect(settings.getByTestId('storage-pack-count')).toHaveText('2')
    await expect(settings.getByTestId('storage-kept-count')).toHaveText('1')
    const rawBefore = await settings.getByTestId('storage-raw-size').textContent()
    expect(rawBefore).toMatch(/\d+(\.\d+)?\s+(B|KB|MB|GB)/)

    await settings.getByRole('button', { name: 'Clear raw video now' }).click()
    await expect(settings.getByRole('status')).toContainText('Cleared')
    expect(existsSync(join(keptDir, 'raw.webm'))).toBe(true)
    expect(existsSync(join(unkeptDir, 'raw.webm'))).toBe(false)
    expect(existsSync(join(unkeptDir, 'context.md'))).toBe(true)

    const rawAfter = await settings.getByTestId('storage-raw-size').textContent()
    expect(rawAfter).not.toBe(rawBefore)
    await settings.getByRole('button', { name: 'Close settings' }).click()
  } finally {
    await first.harness.close()
  }

  // Reopen the project (resuming the saved Session) and confirm recordings replay from the Event Log.
  const second = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })
  try {
    const logged = second.panel.getByRole('list', { name: 'Sent clips' })
    await expect(logged).toHaveCount(2)
    await expect(logged.first()).toContainText('Recording ·')
    await expect(logged.first().getByRole('button', { name: /Release keep for recording/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(logged.first().getByRole('button', { name: /Release keep for recording/ })).toContainText('Kept')
    await expect(logged.nth(1).getByRole('button', { name: /Keep recording/ })).toHaveAttribute('aria-pressed', 'false')
    await logged.first().locator('.recording-chip-trigger').click()
    await expect(logged.first().getByRole('region', { name: 'Recording preview' })).toBeVisible()
  } finally {
    await second.harness.close()
  }
})
