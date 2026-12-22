import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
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

      const promptBox = panel.getByRole('textbox', { name: 'Prompt' })
      await promptBox.fill('Describe this recording')
      await promptBox.press('Enter')

      await expect(chip).toHaveCount(0)
      if (agent === 'Antigravity') {
        const tmpRoot = join(folder, '.harness', 'tmp')
        await expect.poll(() => existsSync(tmpRoot) && readdirSync(tmpRoot).length > 0).toBe(true)
      }
      await expect(panel.getByText(/Describe this recording/)).toBeVisible()
    } finally {
      await harness.close()
    }
  })
}
