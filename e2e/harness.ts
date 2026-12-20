import { _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export interface OpenProject {
  harness: ElectronApplication
  window: Page
  /** The Claude Agent Panel. */
  panel: Locator
}

/**
 * Launches Harness, opens a fresh temp folder as the project (stubbing the folder dialog) and returns
 * the Claude Agent Panel. With a transcript, the Agent host replays it instead of running claude.exe.
 */
export async function openProject(transcript?: string): Promise<OpenProject> {
  const harness = await electron.launch({
    args: ['.'],
    env: { ...process.env, ...(transcript ? { HARNESS_CLAUDE_TRANSCRIPT: resolve(transcript) } : {}) },
  })
  await harness.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, mkdtempSync(join(tmpdir(), 'harness-e2e-')))

  const window = await harness.firstWindow()
  await window.getByRole('button', { name: 'Open folder…' }).click()
  return { harness, window, panel: window.getByRole('region', { name: 'Claude Agent Panel' }) }
}

export async function sendPrompt(panel: Locator, prompt: string): Promise<void> {
  await panel.getByRole('textbox', { name: 'Prompt' }).fill(prompt)
  await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')
}
