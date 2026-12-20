import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

// The Agent host replays a recorded Claude transcript, so this runs without claude.exe or a sign-in.
const transcript = resolve('test/fixtures/claude/two-turn-text.jsonl')

let targetApp: Server
let targetUrl: string

test.beforeAll(async () => {
  targetApp = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<title>Fixture Target App</title><h1>Hello, Stage</h1>')
  })
  await new Promise<void>((done) => targetApp.listen(0, '127.0.0.1', done))
  targetUrl = `127.0.0.1:${(targetApp.address() as AddressInfo).port}`
})

test.afterAll(() => targetApp.close())

test('open a folder, stream a Claude reply, load a URL on the Stage', async () => {
  const project = mkdtempSync(join(tmpdir(), 'harness-e2e-'))
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, HARNESS_CLAUDE_TRANSCRIPT: transcript },
  })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, project)

  const window = await app.firstWindow()
  await window.getByRole('button', { name: 'Open folder…' }).click()

  const panel = window.getByRole('region', { name: 'Claude Agent Panel' })
  await expect(panel).toBeVisible()

  await panel.getByRole('textbox', { name: 'Prompt' }).fill('Say hello')
  await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')
  await expect(panel.getByText('Say hello')).toBeVisible()
  await expect(panel.getByText('Hello from Harness, streaming works.')).toBeVisible()

  await window.getByRole('textbox', { name: 'Stage URL' }).fill(targetUrl)
  await window.getByRole('textbox', { name: 'Stage URL' }).press('Enter')
  await expect
    .poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().map((contents) => contents.getTitle())))
    .toContain('Fixture Target App')

  await app.close()
})
