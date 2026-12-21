import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

const recordings = [
  { agent: 'Claude', name: 'Write note', reply: /Write note/ },
  { agent: 'Codex', name: 'create_note', reply: /subagent created/ },
  { agent: 'Antigravity', name: 'File Creator', reply: /./ },
] as const

for (const { agent, name, reply } of recordings) {
  test(`subagents (${agent}): nested and collapsed with a live status line, its permission card names it`, async () => {
    const { harness, panel } = await openProject(`test/fixtures/${agent.toLowerCase()}/subagent.jsonl`, agent)
    try {
      await sendPrompt(panel, 'Spawn a subagent to create note.txt')

      const subagent = panel.getByRole('group', { name: `Subagent ${name}` })
      await expect(subagent).toBeVisible()
      await expect(subagent).not.toHaveAttribute('open')
      await expect(subagent.locator('.subagent-status')).toHaveText('Waiting for approval')

      const card = panel.getByRole('region', { name: 'Permission request' })
      await expect(card).toContainText(`Subagent ${name}`)
      await card.getByRole('button', { name: 'Approve', exact: true }).click()

      await expect(subagent.locator('.subagent-status')).toHaveText('Done')
      await expect(panel.locator('.message.assistant').last()).toHaveText(reply)
      // The Subagent's own tool calls sit inside its block, not in the parent's chat.
      await subagent.locator('summary').first().click()
      await expect(subagent).toHaveAttribute('open')
      await expect(subagent.locator('.tool-group').first()).toBeVisible()
    } finally {
      await harness.close().catch(() => undefined)
    }
  })
}

test('subagents: a minimized panel shows the Subagent permission in the Tray, approved from there', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/subagent.jsonl')
  try {
    await sendPrompt(panel, 'Spawn a subagent to create note.txt')
    await expect(panel.getByRole('region', { name: 'Permission request' })).toBeVisible()
    await panel.getByRole('button', { name: 'Minimize panel' }).click()

    const card = window.getByRole('region', { name: 'Tray' }).locator('.tray-card').first()
    await expect(card).toHaveAttribute('data-status', 'needs-approval')
    await expect(card.locator('.tray-card-detail')).toHaveText(/^Write note · Write: .*note\.txt$/)
    await card.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(card).toHaveAttribute('data-status', 'done')

    await card.getByRole('button', { name: /Restore Claude:/ }).click()
    await expect(panel.getByRole('group', { name: 'Subagent Write note' }).locator('.subagent-status')).toHaveText('Done')
  } finally {
    await harness.close().catch(() => undefined)
  }
})
