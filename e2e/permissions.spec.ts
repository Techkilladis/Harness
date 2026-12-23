import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

const prompt = 'Create note.txt containing hello'

test('approving a permission card runs the tool, shown as a collapsed tool call', async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/write-approved.jsonl')
  await sendPrompt(panel, prompt)

  const card = panel.getByRole('region', { name: 'Permission request' })
  await expect(card).toContainText('Claude wants to use Write')
  await expect(card).toContainText('note.txt')
  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(card).toBeHidden()

  // Collapsed to one line; expanding the group, then the call, shows its output.
  await expect(panel.getByText('Edited 1 file')).toBeVisible()
  await expect(panel.getByText('File created successfully')).toBeHidden()
  await panel.getByText('Edited 1 file').click()
  await panel.locator('.tool-call summary').click()
  await expect(panel.getByText('File created successfully')).toBeVisible()
  await expect(panel.locator('.message.assistant').last()).toHaveText('done')
  await harness.close()
})

test('denying a permission card reports the call as failed and the turn continues', async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/write-denied.jsonl')
  await sendPrompt(panel, prompt)

  await panel.getByRole('region', { name: 'Permission request' }).getByRole('button', { name: 'Deny' }).click()
  await expect(panel.locator('.tool-call[data-status="failed"]')).toHaveCount(1)
  await expect(panel.locator('.message.assistant').last()).toContainText("didn't create note.txt")
  await harness.close()
})

test('approving for the session answers the first card only', async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/write-twice-approved-for-session.jsonl')
  await sendPrompt(panel, 'Write a.txt, then b.txt')

  await panel.getByRole('button', { name: 'Approve for this session' }).click()
  await expect(panel.getByText('Edited 2 files')).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Permission request' })).toHaveCount(0)
  await harness.close()
})
