import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

// Opt-in, local only: drives the real claude.exe on your subscription (one tiny turn).
//   HARNESS_LIVE=1 npm run test:e2e
test.skip(!process.env.HARNESS_LIVE, 'set HARNESS_LIVE=1 to run against the real Claude Code CLI')

test('a real Claude reply streams into the Agent Panel', async () => {
  const { harness, panel } = await openProject()
  await sendPrompt(panel, 'Reply with exactly: live path works')

  // The reply is marked streaming while deltas arrive, then settles.
  await expect(panel.locator('.message.assistant[data-streaming="false"]')).toHaveText(/live path works/i, {
    timeout: 90_000,
  })
  await harness.close()
})
