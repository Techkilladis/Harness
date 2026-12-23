import { _electron as electron, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

type Agent = 'Claude' | 'Codex' | 'Antigravity'

export interface OpenProject {
  harness: ElectronApplication
  window: Page
  /** The Agent Panel. */
  panel: Locator
}

export interface LaunchOptions {
  /** Harness's app data folder; reuse one to relaunch "after a restart". Defaults to a fresh temp folder. */
  userData?: string
  /** The project folder to open. Defaults to a fresh temp folder. */
  folder?: string
  /** Optional path to a JSON file mapping AgentId -> SessionSummary[] for the Session picker. */
  testSessions?: string
  /** Optional path to a JSON file mapping AgentId -> ModelOption[] for the model/effort picker. */
  testModels?: string
  /** Optional path to a JSON file mapping AgentId -> SlashCommand[] for the `/` command menu. */
  testCommands?: string
  /** Optional fake machine for Set up your Agents (a FakeMachineFixture JSON file). */
  testSetup?: string
  /** Transcripts for other Agents' panels opened later in the test. */
  transcripts?: Partial<Record<Agent, string>>
}

export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'harness-e2e-'))

/**
 * The only way tests start Harness: in the background, so a run never takes focus from other work.
 * HARNESS_TEST_BACKGROUND=0 shows the window.
 */
export function launchHarness(env: Record<string, string>): Promise<ElectronApplication> {
  return electron.launch({
    args: ['.'],
    env: { HARNESS_TEST_BACKGROUND: '1', ...process.env, ...env } as Record<string, string>,
  })
}

/**
 * The only way tests open an extra native window: off-screen and unfocused, but still visible to desktopCapturer.
 * Returns its HWND. The window is also kept on `globalThis.__testTargetWin` in main, for cleanup.
 */
export function openBackgroundWindow(
  harness: ElectronApplication,
  options: { title: string; backgroundColor: string; html: string },
): Promise<string> {
  return harness.evaluate(async ({ BrowserWindow }, { title, backgroundColor, html }) => {
    const target = new BrowserWindow({
      width: 480,
      height: 360,
      x: -10_000,
      y: 0,
      title,
      backgroundColor,
      show: false,
      focusable: false,
      skipTaskbar: true,
    })
    ;(globalThis as Record<string, unknown>).__testTargetWin = target
    target.showInactive()
    await target.loadURL(`data:text/html,${html}`)
    const buf = target.getNativeWindowHandle()
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
    return `0x${hwnd.toString(16)}`
  }, options)
}

/** Launches Harness on a fresh app data folder, so it opens on the first-run Set up your Agents screen. */
export async function launchFirstRun(testSetup: string, userData = tempDir()): Promise<{ harness: ElectronApplication; window: Page }> {
  const env = { ...process.env, HARNESS_USER_DATA: userData, HARNESS_TEST_SETUP: resolve(testSetup) } as Record<string, string>
  const harness = await launchHarness(env)
  return { harness, window: await harness.firstWindow() }
}

/** App data where the first-run cards were already finished. */
export function finishedSetup(userData: string): string {
  writeFileSync(join(userData, 'agent-setup.json'), JSON.stringify({ binaries: {}, firstRunDone: true }))
  return userData
}

/**
 * Launches Harness, opens a project folder with the given Agent (stubbing the folder dialog) and returns
 * its Agent Panel. With a transcript, the Agent host replays it instead of running the CLI.
 */
export async function openProject(transcript?: string, agent: Agent = 'Claude', options: LaunchOptions = {}): Promise<OpenProject> {
  const env = { ...process.env, HARNESS_USER_DATA: finishedSetup(options.userData ?? tempDir()) } as Record<string, string>
  // No transcription in e2e: a real whisper.cpp would download its ~148 MB model into every fresh app data folder.
  env.HARNESS_WHISPER_PATH = join(tmpdir(), 'harness-e2e-no-whisper', 'whisper-cli.exe')
  if (options.testSetup) env.HARNESS_TEST_SETUP = resolve(options.testSetup)
  for (const [other, path] of Object.entries(options.transcripts ?? {})) env[`HARNESS_${other.toUpperCase()}_TRANSCRIPT`] = resolve(path)
  if (transcript) env[`HARNESS_${agent.toUpperCase()}_TRANSCRIPT`] = resolve(transcript)
  if (options.testSessions) env.HARNESS_TEST_SESSIONS = resolve(options.testSessions)
  if (options.testModels) env.HARNESS_TEST_MODELS = resolve(options.testModels)
  if (options.testCommands) env.HARNESS_TEST_COMMANDS = resolve(options.testCommands)
  const harness = await launchHarness(env)
  await harness.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, options.folder ?? tempDir())

  const window = await harness.firstWindow()
  await window.getByRole('radio', { name: agent }).click()
  await window.getByRole('button', { name: 'Open folder…' }).click()
  return { harness, window, panel: window.getByRole('region', { name: `${agent} Agent Panel` }) }
}

export async function sendPrompt(panel: Locator, prompt: string): Promise<void> {
  await panel.getByRole('textbox', { name: 'Prompt' }).fill(prompt)
  await panel.getByRole('textbox', { name: 'Prompt' }).press('Enter')
}
