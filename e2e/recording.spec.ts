import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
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
