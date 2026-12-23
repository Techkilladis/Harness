import { expect, test, type ElectronApplication } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { openProject, sendPrompt, tempDir } from './harness'

let targetApp: Server
let liveUrl: string
let stoppedUrl: string

async function listen(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return (server.address() as AddressInfo).port
}

test.beforeAll(async () => {
  targetApp = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<title>Fixture Target App</title><h1>Hello, Stage</h1>')
  })
  liveUrl = `http://127.0.0.1:${await listen(targetApp)}/`
  // A port that just had a server on it: an Agent's dev server that has since stopped.
  const stopped = createServer()
  stoppedUrl = `http://localhost:${await listen(stopped)}/`
  await new Promise((done) => stopped.close(done))
})

test.afterAll(() => targetApp.close())

/** The recorded two-turn Claude transcript, with each turn's reply swapped for the given text. */
function transcriptReplying(first: string, second: string): string {
  const path = join(tempDir(), 'transcript.jsonl')
  const recorded = readFileSync('test/fixtures/claude/two-turn-text.jsonl', 'utf8')
  writeFileSync(
    path,
    recorded
      .replaceAll('Hello from Harness, streaming works.', first)
      .replaceAll('Hello from Harness, stre', first)
      .replaceAll('aming works.', '')
      .replaceAll('Second turn.', second),
  )
  return path
}

/** The URLs of every page Harness shows, besides its own. */
const stagePages = (harness: ElectronApplication) =>
  harness.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .map((contents) => contents.getURL())
      .filter((url) => url.startsWith('http://') && !url.includes('localhost:5173')),
  )

test('localhost URLs an Agent prints: the first loads, later ones wait in the dropdown, remembered per project', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const transcript = transcriptReplying(`Dev server is up at ${liveUrl}`, `Storybook is running on ${stoppedUrl.slice(7)} too.`)

  const { harness, window, panel } = await openProject(transcript, 'Claude', { userData, folder })
  const stageUrl = window.getByRole('textbox', { name: 'Stage URL' })

  // The first URL loads, because the Stage was empty.
  await sendPrompt(panel, 'Start the dev server')
  await expect.poll(() => stagePages(harness)).toEqual([liveUrl])
  await expect(stageUrl).toHaveValue(liveUrl)

  // A later one gets a "new" dot and leaves the Stage alone.
  await sendPrompt(panel, 'Start Storybook')
  await window.getByRole('button', { name: 'Detected URLs (new)' }).click()
  const menu = window.getByRole('dialog', { name: 'Detected URLs' })
  const stopped = menu.getByRole('button', { name: new RegExp(stoppedUrl) })
  const live = menu.getByRole('button', { name: new RegExp(liveUrl) })
  await expect(menu.getByRole('button')).toHaveCount(2)
  await expect(stopped).toContainText('Claude · Session 50ab0c8d')
  await expect(stopped.getByLabel('new')).toBeVisible()
  await expect(live.getByLabel('new')).toHaveCount(0)
  expect(await stagePages(harness)).toEqual([liveUrl])

  // Its server has stopped, so it is greyed out.
  await expect(stopped).toContainText('Stopped')
  await expect(stopped).toHaveClass(/stopped/)
  await expect(live).not.toContainText('Stopped')

  // Looking at the dropdown clears the dot.
  await window.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(window.getByRole('button', { name: 'Detected URLs', exact: true })).toBeVisible()
  await harness.close()

  // After a restart, the project still lists its URLs.
  const reopened = await openProject(undefined, 'Claude', { userData, folder })
  await reopened.window.getByRole('button', { name: 'Detected URLs', exact: true }).click()
  const remembered = reopened.window.getByRole('dialog', { name: 'Detected URLs' }).getByRole('button')
  await expect(remembered).toHaveCount(2)
  await expect(remembered.first()).toContainText(stoppedUrl)
  await expect(remembered.last()).toContainText(liveUrl)
  await reopened.harness.close()
})

test('auto-switches from a stopped auto-loaded URL to a newer live URL', async () => {
  const transcript = transcriptReplying(`Trying ${stoppedUrl}`, `Port was busy; running on ${liveUrl} instead.`)
  const { harness, window, panel } = await openProject(transcript, 'Claude')
  const stageUrl = window.getByRole('textbox', { name: 'Stage URL' })

  await sendPrompt(panel, 'Start the app')
  await expect(stageUrl).toHaveValue(stoppedUrl)

  await sendPrompt(panel, 'Check the port')
  await expect(stageUrl).toHaveValue(liveUrl)
  await expect.poll(() => stagePages(harness)).toEqual([liveUrl])

  await harness.close()
})
