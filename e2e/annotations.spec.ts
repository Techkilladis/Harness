import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { openProject } from './harness'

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

for (const { agent, fixture } of AGENTS) {
  test(`${agent} receives an element Annotation and marked-up Snapshot`, async () => {
    const { harness, window, panel } = await openProject(fixture, agent)

    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')

    const annotateButton = window.getByRole('button', { name: 'Annotate' })
    await expect(annotateButton).toBeEnabled()
    await annotateButton.click()

    const overlay = window.getByLabel('Annotate overlay')
    await expect(overlay).toBeVisible()

    // Click inside button#save-btn > span.label in test/fixtures/web/index.html (deepest wins).
    await overlay.click({ position: { x: 115, y: 150 } })
    const dialog = window.getByRole('dialog', { name: 'Add annotation' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.annotate-target')).toContainText('span.label')

    await dialog.getByRole('textbox', { name: 'Annotation comment' }).fill('Make this button label stand out')
    await dialog.getByRole('button', { name: 'Add' }).click()
    await expect(dialog).toBeHidden()
    await expect(overlay.locator('.annotate-pin')).toHaveText(['1'])

    const chips = panel.getByRole('list', { name: 'Annotations', exact: true })
    await expect(chips.getByRole('listitem')).toHaveCount(1)
    await expect(chips.getByRole('listitem').first()).toContainText('#1')
    await expect(chips.getByRole('listitem').first()).toContainText('Make this button label stand out')

    // Exit Annotate mode (Esc resumes live Stage).
    await window.keyboard.press('Escape')
    await expect(overlay).toBeHidden()

    await panel.getByRole('button', { name: 'Send' }).click()
    await expect(chips).toBeHidden()

    const sent = panel.locator('.message.user').last()
    await expect(sent).not.toContainText('## Annotations (1)')
    await expect(sent).not.toContainText('Save changes')
    const sentPill = sent.getByRole('list', { name: 'Sent annotations' }).locator('.message-annotation-pill').first()
    await expect(sentPill).toContainText('#1')
    await sentPill.hover()
    const tooltip = sentPill.getByRole('tooltip')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText('span.label')
    await expect(tooltip).toContainText('Make this button label stand out')
    await expect(sent.getByRole('img', { name: 'snapshot.png' })).toBeVisible()
    await expect(panel.getByRole('alert')).toHaveCount(0)

    await harness.close()
  })
}
