import { expect, test } from '@playwright/test'
import { openProject, sendPrompt, tempDir } from './harness'

test('several panels: tabs, stacking, snap back from Stage, move/resize/hide Dock, and persist layout', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
  })

  try {
    // Send a prompt so the first panel has a sessionId to persist.
    await sendPrompt(panel, 'Say hello')
    await expect(panel.locator('.message.assistant').first()).toBeVisible()

    // Add a second panel as a tab (Codex).
    await window.getByRole('button', { name: 'New Agent Panel' }).click()
    await window.getByRole('menuitem', { name: 'Codex' }).click()
    const tabs = window.getByRole('tab')
    await expect(tabs).toHaveCount(2)
    await expect(window.getByRole('region', { name: 'Codex Agent Panel' })).toBeVisible()

    // Dragging a tab onto the Stage snaps back (still 1 area, 2 tabs).
    const firstTab = tabs.first()
    const stageViewport = window.locator('.stage-viewport')
    await firstTab.dragTo(stageViewport)
    await expect(window.locator('.dock-area')).toHaveCount(1)
    await expect(window.getByRole('tab')).toHaveCount(2)

    // Drag a tab to the lower half of the Dock area to stack into 2 areas.
    const areaBox = await window.locator('.dock-area').first().boundingBox()
    expect(areaBox).not.toBeNull()
    await firstTab.dragTo(window.locator('.dock-area').first(), {
      targetPosition: { x: areaBox!.width / 2, y: areaBox!.height * 0.8 },
    })
    await expect(window.locator('.dock-area')).toHaveCount(2)
    await expect(window.getByRole('region', { name: 'Claude Agent Panel' })).toBeVisible()
    await expect(window.getByRole('region', { name: 'Codex Agent Panel' })).toBeVisible()

    // Move Dock to right side.
    await window.getByRole('button', { name: 'Move Dock to right' }).click()
    await expect(window.locator('.workspace')).toHaveAttribute('data-dock-side', 'right')

    // Resize Dock at its inner edge (dragging left widens a right-side Dock).
    const handle = window.getByRole('separator', { name: 'Resize Dock' })
    const handleBox = await handle.boundingBox()
    const dockBefore = await window.getByRole('complementary', { name: 'Dock' }).boundingBox()
    expect(handleBox).not.toBeNull()
    expect(dockBefore).not.toBeNull()
    await window.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + 100)
    await window.mouse.down()
    await window.mouse.move(handleBox!.x + handleBox!.width / 2 - 80, handleBox!.y + 100)
    await window.mouse.up()
    const dockAfter = await window.getByRole('complementary', { name: 'Dock' }).boundingBox()
    expect(dockAfter!.width).toBeGreaterThan(dockBefore!.width + 40)

    // Hide and show Dock with Ctrl+B.
    await window.keyboard.press('Control+b')
    await expect(window.locator('.workspace')).toHaveAttribute('data-dock-hidden', 'true')
    await expect(window.getByRole('complementary', { name: 'Dock' })).toHaveCount(0)
    await window.keyboard.press('Control+b')
    await expect(window.locator('.workspace')).toHaveAttribute('data-dock-hidden', 'false')
    await expect(window.getByRole('complementary', { name: 'Dock' })).toBeVisible()

    // Wait briefly for the debounced/async layout write to settle before relaunching.
    await window.waitForTimeout(300)
    await harness.close()

    // Reopen the same project and confirm layout + both panels restore.
    const reopened = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
      userData,
      folder,
    })
    try {
      await expect(reopened.window.locator('.workspace')).toHaveAttribute('data-dock-side', 'right')
      await expect(reopened.window.locator('.dock-area')).toHaveCount(2)
      await expect(reopened.window.getByRole('tab')).toHaveCount(2)
      const restoredDock = await reopened.window.getByRole('complementary', { name: 'Dock' }).boundingBox()
      expect(restoredDock!.width).toBeGreaterThan(dockBefore!.width + 40)
    } finally {
      await reopened.harness.close()
    }
  } finally {
    await harness.close().catch(() => undefined)
  }
})
