import { expect, test, type Locator } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

// Replays transcripts recorded with the scripts' --interrupt flag: a long reply stopped at its first text
// delta, then "Reply with exactly the word: ok". Replay holds the long reply open until Harness interrupts.
const AGENTS = [
  { agent: 'Claude', fixture: 'test/fixtures/claude/interrupted.jsonl', stop: 'Esc' },
  { agent: 'Codex', fixture: 'test/fixtures/codex/interrupted.jsonl', stop: 'Stop button' },
  { agent: 'Antigravity', fixture: 'test/fixtures/antigravity/interrupted.jsonl', stop: 'Esc' },
] as const

async function expectIdle(panel: Locator): Promise<void> {
  await expect(panel.getByText('Working…')).toBeHidden()
  await expect(panel.getByRole('button', { name: 'Stop' })).toBeHidden()
  await expect(panel.getByRole('button', { name: 'Send' })).toBeVisible()
}

for (const { agent, fixture, stop } of AGENTS) {
  test(`${agent}: ${stop} interrupts the turn natively and the Agent Panel returns to idle`, async () => {
    const { harness, panel } = await openProject(fixture, agent)
    await sendPrompt(panel, 'Write a long essay about lighthouses')
    await expect(panel.locator('.message.assistant[data-streaming="true"]')).toHaveCount(1)
    await expect(panel.getByText('Working…')).toBeVisible()

    if (stop === 'Esc') await panel.getByRole('textbox', { name: 'Prompt' }).press('Escape')
    else await panel.getByRole('button', { name: 'Stop' }).click()

    await expect(panel.locator('.message.interrupted')).toHaveText('Interrupted')
    await expect(panel.getByRole('alert')).toHaveCount(0)
    await expectIdle(panel)

    await sendPrompt(panel, 'Reply ok')
    await expect(panel.locator('.message.assistant[data-streaming="false"]').last()).toHaveText('ok')
    await expectIdle(panel)
    await harness.close()
  })
}

test('prompts sent during a turn wait as pending, can be edited or cancelled, and send in order', async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/interrupted.jsonl', 'Claude')
  await sendPrompt(panel, 'Write a long essay about lighthouses')
  await expect(panel.getByText('Working…')).toBeVisible()

  await sendPrompt(panel, 'first')
  await sendPrompt(panel, 'second')
  await sendPrompt(panel, 'third')
  const pending = panel.getByRole('list', { name: 'Pending prompts' })
  await expect(pending.getByRole('listitem')).toHaveText([/first/, /second/, /third/])
  // Nothing queued shows as sent in the Agent Panel (or reaches the Agent) yet.
  await expect(panel.locator('.message.user')).toHaveText(['Write a long essay about lighthouses'])

  await pending.getByRole('button', { name: 'Cancel pending prompt: second' }).click()
  await pending.getByRole('button', { name: 'Edit pending prompt: third' }).click()
  const editor = pending.getByRole('textbox', { name: 'Edit pending prompt' })
  await editor.fill('third, edited')
  await editor.press('Enter')
  await expect(pending.getByRole('listitem')).toHaveText([/first/, /third, edited/])

  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect(panel.locator('.message.interrupted')).toHaveText('Interrupted')

  // The interrupted turn settles, then "first" goes out and is answered, then "third, edited".
  await expect(panel.locator('.message.assistant').last()).toHaveText('ok')
  await expect(panel.locator('.message.user')).toHaveText(['Write a long essay about lighthouses', 'first', 'third, edited'])
  await expect(pending).toBeHidden()
  await harness.close()
})
