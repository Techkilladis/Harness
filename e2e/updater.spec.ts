import { _electron as electron, expect, test } from '@playwright/test'
import { finishedSetup, tempDir } from './harness'

test('offers Restart to update when a newer release is downloaded', async () => {
  const harness = await electron.launch({
    args: ['.'],
    env: {
      ...process.env,
      HARNESS_USER_DATA: finishedSetup(tempDir()),
      HARNESS_TEST_UPDATE_VERSION: '0.2.0',
    } as Record<string, string>,
  })
  try {
    const window = await harness.firstWindow()
    await expect(window.getByRole('status')).toContainText('Update 0.2.0 ready')
    await expect(window.getByRole('button', { name: 'Restart to update' })).toBeVisible()
  } finally {
    await harness.close()
  }
})
