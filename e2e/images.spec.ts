import { expect, test, type JSHandle, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { openProject } from './harness'

// Replays transcripts recorded with the scripts' --image flag: the red-square fixture sent with IMAGE_PROMPT.
// Replay fails the turn unless Harness sends exactly one image through the Agent's image route.
const IMAGE_PROMPT = 'What colour is the shape in this image, and what shape is it? Answer in one short sentence.'
const PNG = readFileSync('test/fixtures/images/red-square.png').toString('base64')
const AGENTS = [
  { agent: 'Claude', fixture: 'test/fixtures/claude/image.jsonl' },
  { agent: 'Codex', fixture: 'test/fixtures/codex/image.jsonl' },
  { agent: 'Antigravity', fixture: 'test/fixtures/antigravity/image.jsonl' },
] as const

/** A DataTransfer in the page holding files built from base64 (what a drop or paste carries). */
function filesTransfer(window: Page, files: { name: string; type: string; base64: string }[]): Promise<JSHandle<DataTransfer>> {
  return window.evaluateHandle((files) => {
    const transfer = new DataTransfer()
    for (const { name, type, base64 } of files) {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
      transfer.items.add(new File([bytes], name, { type }))
    }
    return transfer
  }, files)
}

async function dropImage(window: Page, panel: Locator): Promise<void> {
  const dataTransfer = await filesTransfer(window, [{ name: 'red-square.png', type: 'image/png', base64: PNG }])
  await panel.locator('.composer').dispatchEvent('drop', { dataTransfer })
}

for (const { agent, fixture } of AGENTS) {
  test(`${agent} receives a dropped image and describes it`, async () => {
    const { harness, window, panel } = await openProject(fixture, agent)
    await dropImage(window, panel)
    const chips = panel.getByRole('list', { name: 'Attached images' })
    await expect(chips.getByRole('listitem')).toHaveText([/red-square\.png/])

    await panel.getByRole('textbox', { name: 'Prompt' }).fill(IMAGE_PROMPT)
    await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')

    await expect(chips).toBeHidden()
    await expect(panel.locator('.message.user').getByRole('img', { name: 'red-square.png' })).toBeVisible()
    await expect(panel.locator('.message.assistant').last()).toContainText(/red square/i)
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await harness.close()
  })
}

test('a pasted image shows as a chip that can be removed; other files are turned away', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')
  const prompt = panel.getByRole('textbox', { name: 'Prompt' })
  const clipboardData = await filesTransfer(window, [
    { name: 'image.png', type: 'image/png', base64: PNG },
    { name: 'notes.txt', type: 'text/plain', base64: btoa('hello') },
  ])
  await prompt.evaluate((textarea, data) => {
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, clipboardData)

  const chips = panel.getByRole('list', { name: 'Attached images' })
  await expect(chips.getByRole('listitem')).toHaveText([/image\.png/])
  await expect(panel.getByRole('status')).toHaveText('notes.txt is not a PNG, JPEG, GIF or WebP image.')
  await expect(prompt).toHaveValue('')
  await expect(panel.getByRole('button', { name: 'Send' })).toBeEnabled()

  await chips.getByRole('button', { name: 'Remove image.png' }).click()
  await expect(chips).toBeHidden()
  await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled()
  await harness.close()
})
