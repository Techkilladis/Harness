import { expect, test } from '@playwright/test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { openProject, sendPrompt } from './harness'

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
  // Replays a recorded Claude transcript, so this runs without claude.exe or a sign-in.
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl')
  await expect(panel).toBeVisible()

  await sendPrompt(panel, 'Say hello')
  await expect(panel.getByText('Say hello')).toBeVisible()
  await expect(panel.getByText('Hello from Harness, streaming works.')).toBeVisible()

  await window.getByRole('textbox', { name: 'Stage URL' }).fill(targetUrl)
  await window.getByRole('textbox', { name: 'Stage URL' }).press('Enter')
  await expect
    .poll(() => harness.evaluate(({ webContents }) => webContents.getAllWebContents().map((contents) => contents.getTitle())))
    .toContain('Fixture Target App')

  await harness.close()
})
