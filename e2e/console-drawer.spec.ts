import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const port = (probe.address() as AddressInfo).port
  await new Promise((done) => probe.close(done))
  return port
}

test('Console drawer: tagged logs, red error dot, Attach logs chip, and crash offer chips', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const port = await freePort()
  const appUrl = `http://127.0.0.1:${port}/`

  writeFileSync(
    join(folder, 'dev-server.mjs'),
    `import { createServer } from 'node:http'
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html')
  if (req.url === '/boom') {
    res.end(\`<!doctype html><title>Boom</title><script>setTimeout(() => { throw new Error('demo boom') }, 0)</script>\`)
    return
  }
  res.end(\`<!doctype html>
<title>Console Demo</title>
<script>
  console.log('browser hello')
</script>\`)
})
server.listen(${port}, '127.0.0.1', () => {
  console.log('dev server ready ${appUrl}')
})
`,
  )
  writeFileSync(
    join(folder, 'crash-script.mjs'),
    `console.log('about to exit non-zero')\nprocess.exit(2)\n`,
  )
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name: 'console-demo',
      scripts: {
        dev: 'node dev-server.mjs',
        api: 'node crash-script.mjs',
      },
    }),
  )

  const { window, harness } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    // Confirm both Run Commands and start dev.
    await window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    const suggestDialog = window.getByRole('dialog', { name: 'Suggested Run Commands' })
    await suggestDialog.getByRole('button', { name: 'Confirm (2)' }).click()

    const switcher = window.getByRole('dialog', { name: 'Target App switcher' })
    await switcher.getByRole('button', { name: 'Run dev', exact: true }).click()
    await expect(window.getByRole('textbox', { name: 'Stage URL' })).toHaveValue(appUrl, { timeout: 15_000 })

    // Open Console drawer and verify both sources are tagged.
    await window.getByRole('button', { name: 'Console' }).click()
    const drawer = window.getByRole('region', { name: 'Console drawer' })
    await expect(drawer).toContainText('dev')
    await expect(drawer).toContainText('dev server ready')
    await expect(drawer).toContainText('browser')
    await expect(drawer).toContainText('browser hello')

    // Attach logs adds a chip to the Agent Panel composer without sending anything.
    await drawer.getByRole('button', { name: 'Attach logs' }).click()
    const attachedList = window.getByRole('list', { name: 'Attached logs' })
    await expect(attachedList).toContainText('Console logs')

    // Close the Console drawer so we can see the red error dot appear on a Run Command crash.
    await drawer.getByRole('button', { name: 'Close console' }).click()
    await window.getByRole('button', { name: 'Target App switcher' }).click()
    await window.getByRole('dialog', { name: 'Target App switcher' }).getByRole('button', { name: 'Run api', exact: true }).click()

    // Non-zero exit marks the Console button with an error dot and offers the crash chip on the focused panel.
    await expect(window.getByRole('button', { name: 'Console (errors)' })).toBeVisible({ timeout: 10_000 })
    const crashOffer = window.getByRole('alert').filter({ hasText: 'App crashed: attach?' })
    await expect(crashOffer).toBeVisible({ timeout: 10_000 })

    // Clicking the offer attaches the crash chip without auto-sending.
    await crashOffer.getByRole('button', { name: 'App crashed: attach?' }).click()
    await expect(attachedList).toContainText('Crash: api')
    await expect(crashOffer).toHaveCount(0)

    // Uncaught browser page error also offers the crash chip on the focused panel.
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(`${appUrl}boom`)
    await urlInput.press('Enter')
    const browserCrashOffer = window.getByRole('alert').filter({ hasText: 'App crashed: attach?' })
    await expect(browserCrashOffer).toBeVisible({ timeout: 10_000 })
    await browserCrashOffer.getByRole('button', { name: 'App crashed: attach?' }).click()
    await expect(attachedList).toContainText('Crash: browser')
  } finally {
    await harness.close()
  }
})
