import { expect, test } from '@playwright/test'
import { launchFirstRun, openProject, sendPrompt } from './harness'

// A fake machine (HARNESS_TEST_SETUP) answers with outputs recorded from the real CLIs, so these run without
// touching this machine's Agent CLIs, PATH or browser.
const machine = (name: string) => `test/fixtures/setup/machine-${name}.json`

test('first run shows a card per Agent: installed, signed in, account and plan; any can be skipped', async () => {
  const { harness, window } = await launchFirstRun(machine('first-run'))
  await expect(window.getByRole('heading', { name: 'Set up your Agents' })).toBeVisible()

  const claude = window.getByRole('region', { name: 'Claude setup' })
  await expect(claude.getByRole('status')).toHaveText('Signed in')
  await expect(claude).toContainText('user@example.com')
  await expect(claude).toContainText('pro')
  await expect(claude).toContainText('2.1.300')

  const codex = window.getByRole('region', { name: 'Codex setup' })
  await expect(codex.getByRole('status')).toHaveText('Not installed')
  await expect(codex.getByRole('button', { name: 'Install…' })).toBeVisible()

  const antigravity = window.getByRole('region', { name: 'Antigravity setup' })
  await expect(antigravity.getByRole('status')).toHaveText('Not signed in')
  await expect(antigravity.getByRole('button', { name: 'Sign in' })).toBeVisible()

  await codex.getByRole('button', { name: 'Skip' }).click()
  await expect(codex.getByRole('status')).toHaveText('Skipped')

  await window.getByRole('button', { name: 'Continue' }).click()
  await expect(window.getByRole('button', { name: 'Open folder…' })).toBeVisible()
  await harness.close()
})

test('first run is shown once', async () => {
  const first = await launchFirstRun(machine('first-run'))
  await first.window.getByRole('button', { name: 'Continue' }).click()
  await expect(first.window.getByRole('button', { name: 'Open folder…' })).toBeVisible()
  const userData = await first.harness.evaluate(() => process.env.HARNESS_USER_DATA!)
  await first.harness.close()

  const again = await launchFirstRun(machine('first-run'), userData)
  await expect(again.window.getByRole('button', { name: 'Open folder…' })).toBeVisible()
  await expect(again.window.getByRole('heading', { name: 'Set up your Agents' })).toHaveCount(0)
  await again.harness.close()
})

test('Install shows the exact command, asks to confirm, streams the output and re-checks', async () => {
  const { harness, window } = await launchFirstRun(machine('first-run'))
  const codex = window.getByRole('region', { name: 'Codex setup' })
  await codex.getByRole('button', { name: 'Install…' }).click()

  const confirm = codex.getByRole('group', { name: 'Install Codex' })
  await expect(confirm).toContainText('powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"')
  await confirm.getByRole('button', { name: 'Run installer' }).click()

  await expect(codex.getByLabel('Codex output')).toContainText('Downloading codex installer…')
  await expect(codex.getByRole('status')).toHaveText('Not signed in')
  await expect(codex).toContainText('0.172.0')
  await expect(codex.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await harness.close()
})

test('a failed install shows the command to run yourself', async () => {
  const { harness, window } = await launchFirstRun(machine('install-fails'))
  const codex = window.getByRole('region', { name: 'Codex setup' })
  await codex.getByRole('button', { name: 'Install…' }).click()
  await codex.getByRole('button', { name: 'Run installer' }).click()

  const failure = codex.getByRole('alert')
  await expect(failure).toContainText('Run this yourself in PowerShell')
  await expect(failure.locator('code')).toHaveText('powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"')
  await expect(codex.getByRole('status')).toHaveText('Not installed')
  await harness.close()
})

test('Sign in runs the CLI’s own sign-in and re-checks status', async () => {
  const { harness, window } = await launchFirstRun(machine('first-run'))
  const antigravity = window.getByRole('region', { name: 'Antigravity setup' })
  await antigravity.getByRole('button', { name: 'Sign in' }).click()

  await expect(antigravity.getByLabel('Antigravity output')).toContainText('Opening your browser to sign in…')
  await expect(antigravity.getByRole('status')).toHaveText('Signed in')
  await expect(antigravity).toContainText('user@example.com')
  await harness.close()
})

test('Settings → Agents shows the binary and version, takes an override, and logs out and switches account', async () => {
  const { harness, window } = await launchFirstRun(machine('first-run'))
  await window.getByRole('button', { name: 'Continue' }).click()
  await window.getByRole('button', { name: 'Settings → Agents' }).click()

  const settings = window.getByRole('dialog', { name: 'Settings' })
  const antigravity = settings.getByRole('region', { name: 'Antigravity setup' })
  await expect(antigravity).toContainText('C:\\Users\\user\\AppData\\Local\\agy\\bin\\agy.exe')
  await expect(antigravity).toContainText('1.6.1')

  await antigravity.getByRole('button', { name: 'Change…' }).click()
  await antigravity.getByLabel('Antigravity binary path').fill('E:\\cli\\agy.exe')
  await antigravity.getByRole('button', { name: 'Save' }).click()
  await expect(antigravity).toContainText('E:\\cli\\agy.exe')
  await expect(antigravity).toContainText('Override')
  await antigravity.getByRole('button', { name: 'Use default' }).click()
  await expect(antigravity).not.toContainText('Override')

  const claude = settings.getByRole('region', { name: 'Claude setup' })
  await expect(claude.getByRole('button', { name: 'Reconnect' })).toBeVisible()
  await claude.getByRole('button', { name: 'Switch account' }).click()
  await expect(claude.getByLabel('Claude output')).toContainText('Opening your browser to sign in…')
  await expect(claude.getByRole('status')).toHaveText('Signed in')

  await claude.getByRole('button', { name: 'Log out' }).click()
  await expect(claude.getByRole('status')).toHaveText('Not signed in')
  await expect(claude.getByRole('button', { name: 'Sign in' })).toBeVisible()

  await settings.getByRole('button', { name: 'Close settings' }).click()
  await expect(settings).toBeHidden()
  await harness.close()
})

test('a turn that fails because the Agent is signed out offers Reconnect', async () => {
  const { harness, panel } = await openProject('test/fixtures/claude/signed-out.jsonl', 'Claude', {
    testSetup: machine('claude-signed-out'),
  })
  await sendPrompt(panel, 'Say hello')

  const error = panel.getByRole('alert')
  await expect(error).toContainText('Claude Code is not signed in.')
  await error.getByRole('button', { name: 'Reconnect' }).click()
  await expect(panel.getByText('Signed in as user@example.com. Send your prompt again.')).toBeVisible()
  await harness.close()
})
