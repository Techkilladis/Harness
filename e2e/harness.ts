import { _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

type Agent = 'Claude' | 'Codex' | 'Antigravity'

export interface OpenProject {
  harness: ElectronApplication
  window: Page
  /** The Agent Panel. */
  panel: Locator
}

/**
 * Launches Harness, opens a fresh temp folder as the project with the given Agent (stubbing the folder
 * dialog) and returns its Agent Panel. With a transcript, the Agent host replays it instead of running the CLI.
 */
export async function openProject(transcript?: string, agent: Agent = 'Claude'): Promise<OpenProject> {
  const env = { ...process.env } as Record<string, string>
  if (transcript) env[`HARNESS_${agent.toUpperCase()}_TRANSCRIPT`] = resolve(transcript)
  const harness = await electron.launch({ args: ['.'], env })
  await harness.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, mkdtempSync(join(tmpdir(), 'harness-e2e-')))

  const window = await harness.firstWindow()
  await window.getByRole('radio', { name: agent }).click()
  await window.getByRole('button', { name: 'Open folder…' }).click()
  return { harness, window, panel: window.getByRole('region', { name: `${agent} Agent Panel` }) }
}

export async function sendPrompt(panel: Locator, prompt: string): Promise<void> {
  await panel.getByRole('textbox', { name: 'Prompt' }).fill(prompt)
  await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')
}
