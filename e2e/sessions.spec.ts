import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launchHarness, openProject, tempDir } from './harness'
import { projectDir } from '../src/shared/project-paths'

test('lists Sessions newest first, persists rename across relaunch, and shows recent projects on launch', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const sessionsFile = join(userData, 'test-sessions.json')
  writeFileSync(
    sessionsFile,
    JSON.stringify({
      claude: [
        { sessionId: 'old-1', name: 'Earlier work', updatedAt: 1000 },
        { sessionId: 'new-2', name: 'Latest work', updatedAt: 2000 },
      ],
      codex: [],
      antigravity: [],
    }),
  )

  const first = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', {
    userData,
    folder,
    testSessions: sessionsFile,
  })

  // Open the Session picker and verify newest-first order.
  await first.panel.locator('.session-trigger').click()
  const rows = first.panel.locator('.session-row .session-name')
  await expect(rows).toHaveText(['Latest work', 'Earlier work'])

  // Rename the latest Session and verify the display name updates immediately.
  await first.panel.getByRole('button', { name: 'Rename Latest work' }).click()
  await first.panel.getByRole('textbox', { name: 'Session name' }).fill('Auth refactor')
  await first.panel.getByRole('button', { name: 'Save' }).click()
  await expect(first.panel.locator('.session-row .session-name')).toHaveText(['Auth refactor', 'Earlier work'])
  await expect
    .poll(() => {
      try {
        return JSON.parse(readFileSync(join(projectDir(userData, folder), 'session-names.json'), 'utf8')).names
      } catch {
        return {}
      }
    })
    .toEqual({ 'new-2': 'Auth refactor' })

  // Resuming a Session shows its display name in the header and keeps it focused.
  await first.panel.locator('.session-row', { hasText: 'Auth refactor' }).click()
  await expect(first.panel.locator('.session-trigger')).toHaveText('Auth refactor')
  await expect(first.panel).toHaveAttribute('data-focused', 'true')

  // Relaunch: the project appears in Recent projects and opens in one click with the saved rename intact.
  await first.harness.close()

  const relaunched = await launchHarness({
    HARNESS_USER_DATA: userData,
    HARNESS_CLAUDE_TRANSCRIPT: resolve('test/fixtures/claude/two-turn-text.jsonl'),
    HARNESS_TEST_SESSIONS: sessionsFile,
  })
  const window = await relaunched.firstWindow()
  const recentSection = window.getByRole('region', { name: 'Recent projects' })
  await expect(recentSection).toBeVisible()
  await recentSection.getByRole('button').first().click()

  const panel = window.getByRole('region', { name: 'Claude Agent Panel' })
  await panel.locator('.session-trigger').click()
  await expect(panel.locator('.session-row .session-name')).toHaveText(['Auth refactor', 'Earlier work'])

  await relaunched.close()
})
