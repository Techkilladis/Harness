import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('picks model, effort and permission mode with Full auto confirm, remembered per project', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const testModels = join(userData, 'test-models.json')
  writeFileSync(
    testModels,
    JSON.stringify({
      claude: [
        { id: 'claude-sonnet-4-5', label: 'Sonnet 4.5', efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', isDefault: true },
        { id: 'claude-opus-4-5', label: 'Opus 4.5', efforts: ['medium', 'high'], defaultEffort: 'high' },
      ],
    }),
  )

  const first = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', { userData, folder, testModels })
  const modelButton = first.panel.getByRole('button', { name: /Sonnet 4\.5 · Medium/ })
  await expect(modelButton).toBeVisible()

  await modelButton.click()
  await first.panel.getByRole('menuitemradio', { name: /Opus 4\.5/ }).hover()
  await first.panel.getByRole('menu', { name: 'Opus 4.5 effort' }).getByRole('menuitemradio', { name: 'Medium' }).click()
  await expect(first.panel.getByRole('button', { name: 'Opus 4.5 · Medium' })).toBeVisible()

  // Permission mode: shield icon beside Send, Full auto requires confirmation.
  await first.panel.getByRole('button', { name: 'Permission mode: Ask' }).click()
  await first.panel.getByRole('menuitemradio', { name: /Full auto/ }).click()
  await expect(first.panel.getByText(/Enable Full auto\?/)).toBeVisible()
  await first.panel.getByRole('button', { name: 'Cancel' }).click()
  await expect(first.panel.getByRole('button', { name: 'Permission mode: Ask' })).toBeVisible()

  await first.panel.getByRole('menuitemradio', { name: /Full auto/ }).click()
  await first.panel.getByRole('button', { name: 'Enable Full auto' }).click()
  await expect(first.panel.getByRole('button', { name: 'Permission mode: Full auto' })).toBeVisible()
  await first.harness.close()

  // Relaunch with the same userData and project folder: last choices are remembered.
  const second = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', { userData, folder, testModels })
  await expect(second.panel.getByRole('button', { name: 'Opus 4.5 · Medium' })).toBeVisible()
  await expect(second.panel.getByRole('button', { name: 'Permission mode: Full auto' })).toBeVisible()
  await second.harness.close()
})
