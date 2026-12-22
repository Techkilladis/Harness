import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { isServing } from '../src/main/server-probe'
import { openProject, tempDir } from './harness'

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const port = (probe.address() as AddressInfo).port
  await new Promise((done) => probe.close(done))
  return port
}

async function startExternalServer(): Promise<{ server: Server; url: string }> {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>External App</title><h1>Already running</h1>')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return { server, url }
}

test('Run Commands: confirm once, Run/Stop, auto-start on reopen, stop on close, and Attach leaves external app running', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const managedPort = await freePort()
  const managedUrl = `http://127.0.0.1:${managedPort}/`
  const external = await startExternalServer()

  writeFileSync(
    join(folder, 'dev-server.mjs'),
    `import { createServer } from 'node:http'
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end('<title>Managed App</title><h1>Run Command OK</h1>')
})
server.listen(${managedPort}, '127.0.0.1', () => {
  console.log('ready ${managedUrl}')
})
`,
  )
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name: 'demo-web-app',
      scripts: {
        dev: 'node dev-server.mjs',
        test: 'node -e "process.exit(0)"',
      },
    }),
  )

  try {
    // First open: suggestions require confirmation once.
    const first = await openProject(undefined, 'Claude', { userData, folder })
    await first.window.getByRole('button', { name: 'Run Commands (review suggestions)' }).click()
    const suggestDialog = first.window.getByRole('dialog', { name: 'Suggested Run Commands' })
    await expect(suggestDialog).toContainText('dev')
    await expect(suggestDialog).not.toContainText('test')
    await suggestDialog.getByRole('button', { name: 'Confirm (1)' }).click()

    // Now the Target App switcher is open; start the dev Run Command.
    const switcher = first.window.getByRole('dialog', { name: 'Target App switcher' })
    await switcher.getByRole('button', { name: 'Run dev', exact: true }).click()
    await expect.poll(() => isServing(managedUrl), { timeout: 15_000 }).toBe(true)
    await expect(first.window.getByRole('textbox', { name: 'Stage URL' })).toHaveValue(managedUrl)

    // Closing Harness stops the managed Run Command it started.
    await first.harness.close()
    await expect.poll(() => isServing(managedUrl), { timeout: 10_000 }).toBe(false)

    // Reopening the project does not re-prompt suggestions, and auto-starts the command that was running.
    const reopened = await openProject(undefined, 'Claude', { userData, folder })
    await expect(reopened.window.getByRole('button', { name: 'Target App switcher' })).toBeVisible()
    await expect.poll(() => isServing(managedUrl), { timeout: 15_000 }).toBe(true)
    await expect(reopened.window.getByRole('textbox', { name: 'Stage URL' })).toHaveValue(managedUrl)

    // Stop the managed command via the switcher.
    await reopened.window.getByRole('button', { name: 'Target App switcher' }).click()
    const reopenedSwitcher = reopened.window.getByRole('dialog', { name: 'Target App switcher' })
    await reopenedSwitcher.getByRole('button', { name: 'Stop dev', exact: true }).click()
    await expect.poll(() => isServing(managedUrl), { timeout: 10_000 }).toBe(false)

    // Attach to an already-running external app.
    await reopenedSwitcher.getByRole('textbox', { name: 'Attach URL' }).fill(external.url)
    await reopenedSwitcher.getByRole('button', { name: 'Attach' }).click()
    await expect(reopened.window.getByRole('textbox', { name: 'Stage URL' })).toHaveValue(external.url)

    // Closing Harness leaves the attached external app running.
    await reopened.harness.close()
    expect(await isServing(external.url)).toBe(true)
  } finally {
    external.server.close()
  }
})
