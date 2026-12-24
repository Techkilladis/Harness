import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, tempDir } from './harness'

test('Checks: run, fail, Run all, Stop, Console tags and statuses without crash offers', async () => {
  const userData = tempDir()
  const folder = tempDir()
  writeFileSync(join(folder, 'pass.mjs'), "console.log('build ok')\n")
  writeFileSync(
    join(folder, 'fail-tests.mjs'),
    [
      "console.log('Tests  1 failed | 2 passed (3)')",
      "console.log(' FAIL  src/sample.test.ts > adds numbers')",
      "console.error('test runner failed')",
      'process.exit(1)',
      '',
    ].join('\n'),
  )
  writeFileSync(join(folder, 'slow.mjs'), "console.log('slow started')\nsetTimeout(() => {}, 30000)\n")
  writeFileSync(
    join(folder, 'package.json'),
    JSON.stringify({
      name: 'checks-run-demo',
      scripts: {
        build: 'node pass.mjs',
        test: 'node fail-tests.mjs',
        lint: 'node pass.mjs',
        'check-slow': 'node slow.mjs',
        'check-slow2': 'node slow.mjs',
      },
    }),
  )

  const { window, harness, panel } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    // Open Console first so Check output is visible while Running and the Checks menu stays open.
    await window.getByRole('button', { name: 'Console' }).click()
    const consoleDrawer = window.getByRole('region', { name: 'Console drawer' })
    await window.getByRole('button', { name: 'Checks', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Checks' })
    await dialog.getByRole('button', { name: 'Confirm (5)' }).click()
    const row = (id: string) => dialog.locator(`[data-check-id="${id}"]`)
    const status = (id: string) => row(id).locator('.check-status')
    const summary = (id: string) => row(id).locator('.check-summary')

    // Run one passing Check.
    await dialog.getByRole('button', { name: 'Run build' }).click()
    await expect(status('script:build')).toHaveText('passed')
    await expect(summary('script:build')).toHaveText('build: passed')
    await expect(consoleDrawer).toContainText('Check: build')
    await expect(consoleDrawer).toContainText('build ok')

    // Run one failing Check: parsed summary, warning-level stderr, no crash offer.
    await dialog.getByRole('button', { name: 'Run test' }).click()
    await expect(status('script:test')).toHaveText('failed')
    await expect(summary('script:test')).toHaveText('test: 2 passed, 1 failed')
    await expect(consoleDrawer).toContainText('Check: test')
    await expect(consoleDrawer).toContainText('FAIL  src/sample.test.ts > adds numbers')
    await expect(consoleDrawer.locator('.console-line.warn')).toContainText('test runner failed')
    await expect(window.getByRole('button', { name: 'Console', exact: true })).toBeVisible()
    await expect(window.getByText(/App crashed/)).toHaveCount(0)
    await expect(panel).not.toContainText('App crashed')

    // Run all runs in list order; Stop cancels the active and remaining slow Checks.
    await dialog.getByRole('button', { name: 'Run all' }).click()
    await expect(status('script:build')).toHaveText('passed')
    await expect(status('script:test')).toHaveText('failed')
    await expect(status('script:lint')).toHaveText('passed')
    await expect(status('script:check-slow')).toHaveText('running')
    await expect(dialog.getByRole('button', { name: 'Run all' })).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Run build' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Stop check-slow' }).click()
    await expect(status('script:check-slow')).toHaveText('cancelled')
    await expect(summary('script:check-slow')).toHaveText('check-slow: cancelled')
    await expect(status('script:check-slow2')).toHaveText('cancelled')
    await expect(summary('script:check-slow2')).toHaveText('check-slow2: cancelled')
    await expect(dialog.getByRole('button', { name: 'Run all' })).toBeEnabled()
    await expect(consoleDrawer).toContainText('Check: check-slow')
    await expect(consoleDrawer).toContainText('slow started')
    await expect(window.getByText(/App crashed/)).toHaveCount(0)
  } finally {
    await harness.close()
  }
})
