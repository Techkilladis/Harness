import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

test('tray: minimize, live status, sort approvals first, approve/deny from card, restore, and hide Dock', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/write-approved.jsonl')

  try {
    // Open a second panel (Codex, stays Idle) so we can verify sorting and hiding the Dock.
    await window.getByRole('button', { name: 'New Agent Panel' }).click()
    await window.getByRole('menuitem', { name: 'Codex' }).click()
    const codexPanel = window.getByRole('region', { name: 'Codex Agent Panel' })
    await expect(codexPanel).toBeVisible()

    // Minimize Codex first -> Tray shows it as Idle in the bottom-left corner when Dock is on the left.
    await codexPanel.getByRole('button', { name: 'Minimize panel' }).click()
    const tray = window.getByRole('region', { name: 'Tray' })
    await expect(tray).toBeVisible()
    await expect(tray).toHaveClass(/tray-left/)
    await expect(tray.locator('.tray-card')).toHaveCount(1)
    await expect(tray.locator('.tray-card').first()).toHaveAttribute('data-status', 'idle')

    // Switch back to Claude, start a turn that asks for permission, and minimize Claude while it waits.
    await expect(panel).toBeVisible()
    await sendPrompt(panel, 'Create note.txt containing hello')
    await expect(panel.getByRole('region', { name: 'Permission request' })).toBeVisible()
    await panel.getByRole('button', { name: 'Minimize panel' }).click()

    // Tray now has two cards; Claude (Needs approval) sorts first ahead of Codex (Idle).
    const cards = tray.locator('.tray-card')
    await expect(cards).toHaveCount(2)
    await expect(cards.nth(0)).toHaveAttribute('data-status', 'needs-approval')
    await expect(cards.nth(0)).toContainText('Needs approval')
    await expect(cards.nth(0)).toContainText('Write')
    await expect(cards.nth(1)).toHaveAttribute('data-status', 'idle')

    // Approve directly from the Tray card without restoring Claude to the Dock.
    await cards.nth(0).getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(panel).toHaveCount(0)
    await expect(cards.nth(0)).toHaveAttribute('data-status', 'done')
    await expect(cards.nth(0)).toContainText('Done')

    // Clicking the Claude card restores it to the Dock.
    await cards.nth(0).getByRole('button', { name: /Restore Claude:/ }).click()
    await expect(panel).toBeVisible()
    await expect(panel.locator('.message.assistant').last()).toHaveText('done')
    await expect(tray.locator('.tray-card')).toHaveCount(1)

    // Hiding the Dock (Ctrl+B) sends every panel to the Tray.
    await window.keyboard.press('Control+b')
    await expect(window.locator('.workspace')).toHaveAttribute('data-dock-hidden', 'true')
    await expect(window.getByRole('complementary', { name: 'Dock' })).toHaveCount(0)
    await expect(tray.locator('.tray-card')).toHaveCount(2)

    // Clicking a card while Dock is hidden restores that panel and shows the Dock (Codex stays minimized).
    await tray.getByRole('button', { name: /Restore Claude:/ }).click()
    await expect(window.locator('.workspace')).toHaveAttribute('data-dock-hidden', 'false')
    await expect(panel).toBeVisible()
    await expect(tray.locator('.tray-card')).toHaveCount(1)
  } finally {
    await harness.close().catch(() => undefined)
  }
})

test('tray: deny works directly from a minimized card', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/write-denied.jsonl')

  try {
    await sendPrompt(panel, 'Create note.txt containing hello')
    await expect(panel.getByRole('region', { name: 'Permission request' })).toBeVisible()
    await panel.getByRole('button', { name: 'Minimize panel' }).click()

    const tray = window.getByRole('region', { name: 'Tray' })
    const card = tray.locator('.tray-card').first()
    await expect(card).toHaveAttribute('data-status', 'needs-approval')
    await card.getByRole('button', { name: 'Deny' }).click()

    await expect(card).toHaveAttribute('data-status', 'done')
    await card.getByRole('button', { name: /Restore Claude:/ }).click()
    await expect(panel.locator('.tool-call[data-status="failed"]')).toHaveCount(1)
    await expect(panel.locator('.message.assistant').last()).toContainText("didn't create note.txt")
  } finally {
    await harness.close().catch(() => undefined)
  }
})
