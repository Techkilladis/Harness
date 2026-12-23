import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

// Replays recorded `codex app-server` transcripts, so these run without codex.exe or a sign-in.
const fixture = (name: string) => `test/fixtures/codex/${name}.jsonl`

test('a Codex reply streams into its Agent Panel', async () => {
  const { harness, window, panel } = await openProject(fixture('two-turn-text'), 'Codex')
  await expect(window.getByRole('tab', { name: /Codex/ })).toBeVisible()

  await sendPrompt(panel, 'Say hello')
  await expect(panel.locator('.message.assistant[data-streaming="false"]')).toHaveText('Hello from Harness, streaming works.')
  await harness.close()
})

test('approving a Codex permission card runs the command', async () => {
  const { harness, panel } = await openProject(fixture('write-approved'), 'Codex')
  await sendPrompt(panel, 'Create note.txt containing hello')

  const card = panel.getByRole('region', { name: 'Permission request' })
  await expect(card).toContainText('note.txt')
  await expect(card).toContainText("Set-Content -LiteralPath note.txt -Value 'hello' -NoNewline")
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(card).toBeHidden()

  await expect(panel.locator('.message.assistant').last()).toContainText('Created note.txt')
  await expect(panel.locator('.tool-call[data-status="done"]')).toHaveCount(1)
  await harness.close()
})

test('denying a Codex permission card reports the command as failed and the turn continues', async () => {
  const { harness, panel } = await openProject(fixture('write-denied'), 'Codex')
  await sendPrompt(panel, 'Create note.txt containing hello')

  await panel.getByRole('region', { name: 'Permission request' }).getByRole('button', { name: 'Deny' }).click()
  await expect(panel.locator('.message.assistant').last()).toContainText('couldn’t create')
  await expect(panel.locator('.tool-call[data-status="done"]')).toHaveCount(0)
  await harness.close()
})

test('approving a Codex command for the session answers the repeat itself', async () => {
  const { harness, panel } = await openProject(fixture('same-command-approved-for-session'), 'Codex')
  await sendPrompt(panel, 'Append x to log.txt twice')

  await panel.getByRole('button', { name: 'Approve for this session' }).click()
  await expect(panel.locator('.tool-call[data-status="done"]')).toHaveCount(2)
  await expect(panel.getByRole('region', { name: 'Permission request' })).toHaveCount(0)
  await harness.close()
})
