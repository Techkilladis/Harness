import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

test("shows the turn's changed files with inline read-only diff after a turn outside git", async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/write-approved.jsonl', 'Claude')
  try {
    await sendPrompt(panel, 'create note.txt')
    await panel.getByRole('button', { name: 'Approve', exact: true }).click()

    const summary = panel.locator('.diff-block > summary')
    await expect(summary).toContainText('1 file changed')
    await expect(summary).toContainText('+1')
    await summary.click()

    const fileSummary = panel.locator('.diff-file > summary')
    await expect(fileSummary).toContainText('note.txt')
    await fileSummary.click()
    await expect(panel.locator('.diff-patch')).toContainText('+hello')
  } finally {
    await harness.close()
  }
})
