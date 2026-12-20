import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Opt-in, local only: drives the real claude.exe on your subscription (one tiny turn).
//   HARNESS_LIVE=1 npm run test:e2e
test.skip(!process.env.HARNESS_LIVE, 'set HARNESS_LIVE=1 to run against the real Claude Code CLI')

test('a real Claude reply streams into the Agent Panel', async () => {
  const project = mkdtempSync(join(tmpdir(), 'harness-live-'))
  const app = await electron.launch({ args: ['.'] })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, project)

  const window = await app.firstWindow()
  await window.getByRole('button', { name: 'Open folder…' }).click()
  const panel = window.getByRole('region', { name: 'Claude Agent Panel' })
  await panel.getByRole('textbox', { name: 'Prompt' }).fill('Reply with exactly: live path works')
  await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')

  // The reply is marked streaming while deltas arrive, then settles.
  await expect(panel.locator('.message.assistant[data-streaming="false"]')).toHaveText(/live path works/i, {
    timeout: 90_000,
  })
  await app.close()
})
