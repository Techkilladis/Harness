import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

// Replays recorded `agy acp` transcripts, so these run without agy.exe or a sign-in.
const fixture = (name: string) => `test/fixtures/antigravity/${name}.jsonl`

test('an Antigravity reply streams into its Agent Panel', async () => {
  const { harness, window, panel } = await openProject(fixture('two-turn-text'), 'Antigravity')
  await expect(window.getByRole('tab', { name: /Antigravity/ })).toBeVisible()

  await sendPrompt(panel, 'Say hello')
  await expect(panel.locator('.message.assistant[data-streaming="false"]')).toHaveText(
    'Hello from Harness, streaming works, and this reply is long enough to arrive in several separate chunks of text.',
  )
  await harness.close()
})

test('approving an Antigravity permission card runs the command', async () => {
  const { harness, panel } = await openProject(fixture('write-approved'), 'Antigravity')
  await sendPrompt(panel, 'Create note.txt containing hello')

  const card = panel.getByRole('region', { name: 'Permission request' })
  await expect(card).toContainText('Set-Content -Path note.txt -Value hello')
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(card).toBeHidden()

  await expect(panel.locator('.message.assistant').last()).toContainText('note.txt')
  await expect(panel.locator('.tool-call[data-status="done"]')).toHaveCount(1)
  await harness.close()
})

test('denying an Antigravity permission card reports the command as failed and ends the turn', async () => {
  const { harness, panel } = await openProject(fixture('write-denied'), 'Antigravity')
  await sendPrompt(panel, 'Create note.txt containing hello')

  await panel.getByRole('region', { name: 'Permission request' }).getByRole('button', { name: 'Deny' }).click()
  await expect(panel.locator('.tool-call[data-status="failed"]')).toHaveCount(1)
  await expect(panel.getByRole('textbox', { name: 'Prompt' })).toBeEnabled()
  await harness.close()
})

test('approving an Antigravity command for the session answers the repeat itself', async () => {
  const { harness, panel } = await openProject(fixture('same-command-approved-for-session'), 'Antigravity')
  await sendPrompt(panel, 'Append x to log.txt twice')

  await panel.getByRole('button', { name: 'Approve for this session' }).click()
  await expect(panel.locator('.tool-call[data-status="done"]')).toHaveCount(2)
  await expect(panel.getByRole('region', { name: 'Permission request' })).toHaveCount(0)
  await harness.close()
})
