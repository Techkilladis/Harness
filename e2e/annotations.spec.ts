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
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

    // The live Stage WebContentsView is the second page in the Electron context.
    const stagePage = harness.windows().find((page) => page.url() === fixtureUrl)
    expect(stagePage).toBeDefined()
    const shadowHost = stagePage!.locator('#__harness-annotate-host')
    await expect(shadowHost).toBeAttached()

    // Click inside button#save-btn > span.label in test/fixtures/web/index.html (deepest wins).
    await stagePage!.locator('#save-btn .label').click()
    const dialog = shadowHost.locator('form.popover')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.target')).toContainText('span.label')

    await dialog.locator('input').fill('Make this button label stand out')
    await dialog.locator('button.add').click()
    await expect(dialog).toBeHidden()
    await expect(shadowHost.locator('.pin')).toHaveText(['1'])

    const chips = panel.getByRole('list', { name: 'Annotations', exact: true })
    await expect(chips.getByRole('listitem')).toHaveCount(1)
    await expect(chips.getByRole('listitem').first()).toContainText('#1')
    await expect(chips.getByRole('listitem').first()).toContainText('Make this button label stand out')

    // Manual reload works while staying in live Annotate mode and re-injects the overlay + pin.
    await window.getByRole('button', { name: 'Reload Stage' }).click()
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')
    await expect(shadowHost.locator('.pin')).toHaveText(['1'])

    // Exit Annotate mode (Esc removes the live overlay).
    await window.keyboard.press('Escape')
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'false')
    await expect(shadowHost).toHaveCount(0)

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

test('supports Alt+scroll parent walk, region drag with small-region crop, and Alt+click point', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')

  const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
  await urlInput.fill(fixtureUrl)
  await urlInput.press('Enter')

  const annotateButton = window.getByRole('button', { name: 'Annotate' })
  await expect(annotateButton).toBeEnabled()
  await annotateButton.click()
  await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

  const stagePage = harness.windows().find((page) => page.url() === fixtureUrl)!
  const shadowHost = stagePage.locator('#__harness-annotate-host')
  const dialog = shadowHost.locator('form.popover')
  await expect(shadowHost).toBeAttached()

  // 1. Alt+scroll up from span.label selects parent button#save-btn.
  const labelBox = (await stagePage.locator('#save-btn .label').boundingBox())!
  await stagePage.mouse.move(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2)
  await stagePage.keyboard.down('Alt')
  await stagePage.mouse.wheel(0, -100)
  await stagePage.keyboard.up('Alt')
  await stagePage.mouse.click(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('button#save-btn')
  await dialog.locator('input').fill('Make the whole button wider')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 2. Dragging creates a small region Annotation.
  const headingBox = (await stagePage.locator('#heading').boundingBox())!
  await stagePage.mouse.move(headingBox.x, headingBox.y)
  await stagePage.mouse.down()
  await stagePage.mouse.move(headingBox.x + 120, headingBox.y + 40, { steps: 5 })
  await stagePage.mouse.up()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('region (120×40')
  await dialog.locator('input').fill('Tighten heading spacing')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 3. Alt+click creates a point Annotation.
  await stagePage.keyboard.down('Alt')
  await stagePage.mouse.click(headingBox.x + 10, headingBox.y + 10)
  await stagePage.keyboard.up('Alt')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('point (')
  await dialog.locator('input').fill('Add an icon here')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 4. Clicking empty space (body/html) falls back to a 48×48 small region.
  await stagePage.mouse.click(10, 10)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('region (48×48')
  await dialog.locator('input').fill('Check outer margin')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  await expect(shadowHost.locator('.pin')).toHaveText(['1', '2', '3', '4'])
  await window.keyboard.press('Escape')
  await expect(annotateButton).toHaveAttribute('aria-pressed', 'false')

  await panel.getByRole('button', { name: 'Send' }).click()
  const sent = panel.locator('.message.user').last()
  await expect(sent.getByRole('img', { name: 'snapshot.png' })).toBeVisible()
  await expect(sent.getByRole('img', { name: 'annotation-2-crop.png' })).toBeVisible()
  await expect(sent.getByRole('list', { name: 'Sent annotations' }).locator('.message-annotation-pill')).toHaveCount(4)

  await harness.close()
})
