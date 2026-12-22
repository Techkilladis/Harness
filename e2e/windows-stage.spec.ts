import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('Windows Stage: suggests *.csproj Run Command and opens window picker', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'HarnessFixture.csproj'), '<Project Sdk="Microsoft.NET.Sdk"></Project>')

  const { harness, window } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    // 1. *.csproj suggestion shows up in Run Commands review menu.
    await window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    await expect(window.getByText('HarnessFixture', { exact: true })).toBeVisible()
    await expect(window.getByText(/dotnet run --project "HarnessFixture\.csproj"/)).toBeVisible()
    await window.getByRole('button', { name: 'Confirm' }).click()

    // 2. Windows window picker button exists and opens its menu.
    const picker = window.getByRole('button', { name: 'Windows window picker' })
    await expect(picker).toBeVisible()
    await picker.click()
    await expect(window.getByRole('menu', { name: 'Open windows' })).toBeVisible()
  } finally {
    await harness.close()
  }
})
