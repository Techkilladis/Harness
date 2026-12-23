import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

test('theme follows system preference, toggles, and prefers-reduced-motion turns animation off', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude')
  try {
    const html = window.locator('html')

    await window.emulateMedia({ colorScheme: 'dark' })
    await expect(html).toHaveAttribute('data-theme', 'dark')

    await window.emulateMedia({ colorScheme: 'light' })
    await expect(html).toHaveAttribute('data-theme', 'light')

    const toggle = window.getByRole('button', { name: /Switch to dark theme/i })
    await toggle.click()
    await expect(html).toHaveAttribute('data-theme', 'dark')

    await window.getByRole('button', { name: /Switch to light theme/i }).click()
    await expect(html).toHaveAttribute('data-theme', 'light')

    await window.emulateMedia({ reducedMotion: 'reduce' })
    await sendPrompt(panel, 'hello')
    const animationName = await panel.locator('.message.user').last().evaluate((el) => getComputedStyle(el).animationName)
    expect(animationName).toBe('none')
  } finally {
    await harness.close()
  }
})
