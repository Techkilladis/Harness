import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { finishedSetup, tempDir } from './harness'

const { version: installedVersion } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

async function launch(env: Record<string, string>, userData = tempDir()): Promise<ElectronApplication> {
  return electron.launch({
    args: ['.'],
    env: { ...process.env, HARNESS_USER_DATA: finishedSetup(userData), ...env } as Record<string, string>,
  })
}

/** The update card is a view of its own, above the Stage. */
async function updateCard(harness: ElectronApplication): Promise<Page> {
  await expect.poll(() => harness.windows().some((page) => page.url().endsWith('#update'))).toBe(true)
  return harness.windows().find((page) => page.url().endsWith('#update'))!
}

const mainPage = async (harness: ElectronApplication): Promise<Page> => {
  await harness.firstWindow()
  await expect.poll(() => harness.windows().some((page) => page.url().endsWith('index.html'))).toBe(true)
  return harness.windows().find((page) => page.url().endsWith('index.html'))!
}

/** Whether main is showing the card's view, topmost, inside the window. */
const cardShown = (harness: ElectronApplication): Promise<boolean> =>
  harness.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]!
    const view = window.contentView.children.at(-1) as Electron.WebContentsView
    const { y, height } = view.getBounds()
    return view.webContents.getURL().endsWith('#update') && view.getVisible() && height > 60 && y + height === window.contentView.getBounds().height
  })

test('asks to install an update, downloads it, then asks to restart; Later asks again', async () => {
  const userData = tempDir()
  const harness = await launch({ HARNESS_TEST_UPDATE_VERSION: '9.9.9', HARNESS_TEST_UPDATE_REMIND_MS: '700' }, userData)
  let closed = false
  harness.on('close', () => (closed = true))
  try {
    const card = await updateCard(harness)
    await expect(card.getByRole('status')).toHaveText('Update 9.9.9 is available')
    await expect(card.getByRole('group', { name: 'What changed' })).toContainText('Faster Stage reloads')
    await expect.poll(() => cardShown(harness)).toBe(true)

    await card.getByRole('button', { name: 'Later' }).click()
    await expect.poll(() => cardShown(harness)).toBe(false)
    await expect.poll(() => cardShown(harness)).toBe(true)

    await card.getByRole('button', { name: 'Install' }).click()
    await expect(card.getByRole('progressbar', { name: 'Download progress' })).toBeVisible()
    await expect(card.getByRole('status')).toHaveText('Restart to finish updating')
    expect(existsSync(join(userData, 'pending-update.json'))).toBe(true)

    await card.getByRole('button', { name: 'Restart now' }).click()
    await expect.poll(() => closed).toBe(true)
  } finally {
    if (!closed) await harness.close()
  }
})

test('says what changed after updating, and Settings can check again', async () => {
  const userData = tempDir()
  writeFileSync(join(userData, 'pending-update.json'), JSON.stringify({ version: installedVersion, notes: '- Shiny new thing' }))
  const harness = await launch({}, userData)
  try {
    const card = await updateCard(harness)
    await expect(card.getByRole('status')).toHaveText(`Updated to ${installedVersion}`)
    await expect(card.getByText('Shiny new thing')).toBeVisible()
    await card.getByRole('button', { name: 'Got it' }).click()
    await expect.poll(() => cardShown(harness)).toBe(false)

    const window = await mainPage(harness)
    await window.getByRole('button', { name: 'Settings → Agents' }).click()
    await window.getByRole('tab', { name: 'Updates' }).click()
    await expect(window.getByText(`You have Harness ${installedVersion}.`)).toBeVisible()
    await window.getByRole('button', { name: 'Check for updates' }).click()
    await expect(window.getByText('Updates only work in the installed app.')).toBeVisible()
  } finally {
    await harness.close()
  }
})
