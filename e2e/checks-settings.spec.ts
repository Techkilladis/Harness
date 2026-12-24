import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('Checks: confirm package.json suggestions, add, edit, remove, and persist after relaunch', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name: 'checks-demo',
      scripts: {
        dev: 'vite',
        build: 'tsc',
        start: 'vite preview',
        test: 'vitest',
        'test:e2e': 'playwright test',
        lint: 'eslint .',
        'check:types': 'tsc --noEmit',
        'check-deps': 'madge',
        typecheck: 'tsc',
        'type-check': 'vue-tsc',
        check: 'custom-check',
        other: 'echo hi',
      },
    }),
  )

  const first = await openProject(undefined, 'Claude', { userData, folder })
  await first.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const dialog = first.window.getByRole('dialog', { name: 'Checks' })
  await expect(dialog).toContainText('Suggested from package.json')
  await expect(dialog.getByRole('checkbox')).toHaveCount(8)
  await expect(dialog.locator('.run-row-name')).toHaveText([
    'build',
    'test',
    'lint',
    'check:types',
    'check-deps',
    'typecheck',
    'type-check',
    'check',
  ])
  await expect(dialog).not.toContainText('test:e2e')
  await expect(dialog).not.toContainText('other')
  await dialog.getByRole('button', { name: 'Confirm (8)' }).click()

  // Manage view: add a custom Check, rejecting empty fields.
  await dialog.getByRole('button', { name: 'Add check' }).click()
  const save = dialog.getByRole('button', { name: 'Save check' })
  await expect(save).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Check name' }).fill('Unit tests')
  await expect(save).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Check command' }).fill('npm run test:unit')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(dialog).toContainText('Unit tests')
  await expect(dialog).toContainText('npm run test:unit')

  // Edit a Check and reject an empty command.
  await dialog.getByRole('button', { name: 'Edit lint' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Check name' })).toHaveValue('lint')
  await dialog.getByRole('textbox', { name: 'Check command' }).fill('   ')
  await expect(dialog.getByRole('button', { name: 'Save check' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: 'Check name' }).fill('Lint')
  await dialog.getByRole('textbox', { name: 'Check command' }).fill('npm run lint -- --max-warnings 0')
  await dialog.getByRole('button', { name: 'Save check' }).click()
  await expect(dialog).toContainText('Lint')
  await expect(dialog).toContainText('npm run lint -- --max-warnings 0')

  // Remove a Check.
  await dialog.getByRole('button', { name: 'Remove build' }).click()
  await expect(dialog.getByRole('button', { name: 'Remove build' })).toHaveCount(0)

  // Escape closes the menu.
  await first.window.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // Clicking outside closes the menu.
  await first.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const again = first.window.getByRole('dialog', { name: 'Checks' })
  await expect(again).toContainText('Unit tests')
  await first.window.getByRole('button', { name: 'Target App' }).click()
  await expect(again).toHaveCount(0)
  await first.harness.close()

  // Reopening restores the saved Checks and does not ask for suggestions again.
  const reopened = await openProject(undefined, 'Claude', { userData, folder })
  await reopened.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const persisted = reopened.window.getByRole('dialog', { name: 'Checks' })
  await expect(persisted).not.toContainText('Suggested from package.json')
  await expect(persisted).toContainText('Unit tests')
  await expect(persisted).toContainText('Lint')
  await expect(persisted).toContainText('npm run test')
  await expect(persisted.getByRole('button', { name: 'Remove build' })).toHaveCount(0)
  await reopened.harness.close()
})

test('Checks: Dismiss confirms with no Checks, and a project with no suggestions opens the manage view', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({ scripts: { test: 'vitest', dev: 'vite' } }),
  )

  const first = await openProject(undefined, 'Claude', { userData, folder })
  await first.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const suggestion = first.window.getByRole('dialog', { name: 'Checks' })
  await expect(suggestion).toContainText('Suggested from package.json')
  await suggestion.getByRole('button', { name: 'Dismiss' }).click()
  await expect(suggestion).toContainText('No Checks yet')
  await expect(suggestion.getByRole('button', { name: 'Add check' })).toBeVisible()
  await first.harness.close()

  const reopened = await openProject(undefined, 'Claude', { userData, folder })
  await reopened.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const persisted = reopened.window.getByRole('dialog', { name: 'Checks' })
  await expect(persisted).not.toContainText('Suggested from package.json')
  await expect(persisted).toContainText('No Checks yet')
  await reopened.harness.close()

  const noSuggestions = await openProject(undefined, 'Claude', { userData: tempDir(), folder: tempDir() })
  await noSuggestions.window.getByRole('button', { name: 'Checks', exact: true }).click()
  const manage = noSuggestions.window.getByRole('dialog', { name: 'Checks' })
  await expect(manage).not.toContainText('Suggested from package.json')
  await expect(manage).toContainText('No Checks yet')
  await expect(manage.getByRole('button', { name: 'Add check' })).toBeVisible()
  await noSuggestions.harness.close()
})
