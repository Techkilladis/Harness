import { expect, test } from '@playwright/test'
import { openProject, sendPrompt } from './harness'

// Opt-in, local only: drives the real codex.exe on your subscription (one tiny turn), with the model
// set in ~/.codex/config.toml.
//   HARNESS_LIVE=1 npm run test:e2e
test.skip(!process.env.HARNESS_LIVE, 'set HARNESS_LIVE=1 to run against the real Codex CLI')

test('a real Codex reply streams into the Agent Panel', async () => {
  test.setTimeout(120_000)
  const { harness, panel } = await openProject(undefined, 'Codex')
  await sendPrompt(panel, 'Reply with exactly: live path works')

  await expect(panel.locator('.message.assistant[data-streaming="false"]')).toHaveText(/live path works/i, {
    timeout: 90_000,
  })
  await harness.close()
})
