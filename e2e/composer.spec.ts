import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('composer @file fuzzy picker respects .gitignore and / lists mapped, hidden and terminal-only commands', async () => {
  const userData = tempDir()
  const folder = tempDir()
  mkdirSync(join(folder, 'src'), { recursive: true })
  writeFileSync(join(folder, '.gitignore'), 'secret.log\n')
  writeFileSync(join(folder, 'src', 'app.ts'), 'export const ok = true\n')
  writeFileSync(join(folder, 'README.md'), '# demo\n')
  writeFileSync(join(folder, 'secret.log'), 'ignore me\n')

  const testCommands = join(userData, 'test-commands.json')
  writeFileSync(
    testCommands,
    JSON.stringify({
      claude: [
        { name: 'review', description: 'Review current changes', kind: 'command' },
        { name: 'deploy', description: 'Deploy skill', kind: 'skill' },
        { name: 'color', kind: 'command', terminalOnly: true },
        { name: 'doctor', kind: 'command', terminalOnly: true },
      ],
    }),
  )

  const app = await openProject('test/fixtures/claude/two-turn-text.jsonl', 'Claude', { userData, folder, testCommands })
  const prompt = app.panel.getByRole('textbox', { name: 'Prompt' })

  // @file picker lists project files respecting .gitignore and inserts @path on selection.
  await prompt.fill('@')
  const filesList = app.panel.getByRole('listbox', { name: 'Files' })
  await expect(filesList).toBeVisible()
  await expect(filesList.getByRole('option', { name: 'src/app.ts' })).toBeVisible()
  await expect(filesList.getByRole('option', { name: 'README.md' })).toBeVisible()
  await expect(filesList.getByRole('option', { name: 'secret.log' })).toHaveCount(0)

  await prompt.fill('@ap')
  await filesList.getByRole('option', { name: 'src/app.ts' }).click()
  await expect(prompt).toHaveValue('@src/app.ts ')

  // / menu shows commands and skills, hides terminal-only `color`, maps `model`, and hints `doctor`.
  await prompt.fill('/')
  const commandsList = app.panel.getByRole('listbox', { name: 'Commands' })
  await expect(commandsList).toBeVisible()
  await expect(commandsList.getByRole('option', { name: /\/review/ })).toBeVisible()
  await expect(commandsList.getByRole('option', { name: /\/deploy/ })).toBeVisible()
  await expect(commandsList.getByRole('option', { name: /\/color/ })).toHaveCount(0)

  // Mapped built-in `/model` opens Harness UI menu instead of sending raw text.
  await prompt.fill('/model')
  await commandsList.getByRole('option', { name: /\/model/ }).click()
  await expect(prompt).toHaveValue('')
  await expect(app.panel.getByRole('menu', { name: 'Model and effort' })).toBeVisible()

  // Terminal-only `/doctor` shows a "run this in your terminal" hint with Copy.
  await prompt.fill('/doctor')
  await commandsList.getByRole('option', { name: /\/doctor/ }).click()
  const hint = app.panel.getByRole('status')
  await expect(hint).toContainText('claude doctor')
  await expect(hint.getByRole('button', { name: 'Copy' })).toBeVisible()

  // The skills button lists skills only and puts the skill ahead of what is already typed.
  await prompt.fill('the home page')
  await app.panel.getByRole('button', { name: 'Use a skill' }).click()
  const skillsList = app.panel.getByRole('listbox', { name: 'Skills' })
  await expect(skillsList.getByRole('option')).toHaveCount(1)
  await skillsList.getByRole('option', { name: /\/deploy/ }).click()
  await expect(prompt).toHaveValue('/deploy the home page')

  await app.harness.close()
})
