import { expect, test, type Locator } from '@playwright/test'
import { cpSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openProject, sendPrompt, tempDir } from './harness'

const SESSIONS = {
  claude: [
    // The Session id in image.jsonl, so the chat a test sends from can be opened again.
    { sessionId: '63a46210-04aa-41fb-9c23-4297b2676579', name: 'Sent from here', updatedAt: 2000 },
    { sessionId: 'old-1', name: 'Earlier work', updatedAt: 1000 },
  ],
  codex: [],
  antigravity: [],
}

function projectWithSessions(): { userData: string; folder: string; testSessions: string } {
  const userData = tempDir()
  const testSessions = join(userData, 'test-sessions.json')
  writeFileSync(testSessions, JSON.stringify(SESSIONS))
  return { userData, folder: tempDir(), testSessions }
}

const promptOf = (panel: Locator) => panel.getByRole('textbox', { name: 'Prompt' })

async function pick(panel: Locator, name: string): Promise<void> {
  await panel.locator('.session-trigger').click()
  await panel.locator('.session-row', { hasText: name }).click()
}

test('unsent text stays with its own chat across Sessions, tabs and a restart', async () => {
  const options = projectWithSessions()
  const transcript = 'test/fixtures/claude/two-turn-text.jsonl'
  const first = await openProject(transcript, 'Claude', options)
  const { panel, window } = first
  const prompt = promptOf(panel)

  await prompt.fill('half-written idea')
  await pick(panel, 'Earlier work')
  await expect(prompt).toHaveValue('')
  await prompt.fill('note for earlier work')

  // Back to the new chat, through its row in the Session picker.
  await pick(panel, 'half-written idea')
  await expect(prompt).toHaveValue('half-written idea')
  await pick(panel, 'Earlier work')
  await expect(prompt).toHaveValue('note for earlier work')

  // Another tab and back.
  await window.getByRole('button', { name: 'New Agent Panel' }).click()
  await window.getByRole('menuitem', { name: 'Claude' }).click()
  await expect(prompt).toHaveValue('')
  await window.getByRole('tab').first().click()
  await expect(prompt).toHaveValue('note for earlier work')

  await window.waitForTimeout(600)
  await first.harness.close()

  const second = await openProject(transcript, 'Claude', options)
  await second.window.getByRole('tab').first().click()
  await expect(promptOf(second.panel)).toHaveValue('note for earlier work')
  await pick(second.panel, 'half-written idea')
  await expect(promptOf(second.panel)).toHaveValue('half-written idea')
  await second.harness.close()
})

test('annotations stay in the chat they were made in, sent or not', async () => {
  const options = projectWithSessions()
  cpSync(resolve('test/fixtures/design'), join(options.folder, 'design'), { recursive: true })
  const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude', options)
  await window.getByRole('button', { name: 'Canvas' }).click()
  const canvas = window.getByRole('region', { name: 'Design Canvas' })
  await canvas.getByRole('button', { name: 'Select' }).click()

  const annotate = async (comment: string) => {
    await canvas.getByRole('button', { name: 'Annotate frame home.html' }).click()
    await canvas.getByRole('textbox', { name: 'Annotation comment' }).fill(comment)
    await canvas.getByRole('button', { name: 'Add annotation', exact: true }).click()
  }
  const unsent = panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')
  const sent = panel.getByRole('region', { name: 'Sent pins' }).getByRole('listitem')
  const pins = canvas.locator('.canvas-pin')

  // Unsent: gone in the other chat, back with its own.
  await annotate('Tighten spacing')
  await expect(unsent).toHaveCount(1)
  await pick(panel, 'Earlier work')
  await expect(unsent).toHaveCount(0)
  await expect(pins).toHaveCount(0)
  await pick(panel, '1 annotation')
  await expect(unsent).toHaveCount(1)
  await expect(pins).toHaveCount(1)

  // Sent: the pin belongs to the chat it was sent from.
  await sendPrompt(panel, 'Fix this')
  await expect(sent).toHaveCount(1)
  await expect(panel.locator('.message.assistant[data-streaming="false"]').first()).toBeVisible()
  await panel.locator('.session-trigger').click()
  await panel.getByRole('menuitem', { name: 'New session' }).click()
  await expect(sent).toHaveCount(0)
  await expect(pins).toHaveCount(0)
  await pick(panel, 'Sent from here')
  await expect(sent).toHaveCount(1)
  await expect(pins).toHaveCount(1)
  await harness.close()
})
