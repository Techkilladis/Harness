import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// End-to-end tests must never take focus from whatever the user is doing. e2e/harness.ts opens windows in the background.
const FORBIDDEN = [
  [/\b_electron\b|\belectron\.launch\(/, 'launch Harness with launchHarness() or openProject()'],
  [/\bnew BrowserWindow\(/, 'open extra windows with openBackgroundWindow()'],
]

const files = readdirSync('e2e', { recursive: true })
  .map(String)
  .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && file !== 'harness.ts')

test('there are e2e files to check', () => expect(files.length).toBeGreaterThan(0))

test.each(files)('e2e/%s opens windows only through the background helpers in e2e/harness.ts', (file) => {
  const source = readFileSync(join('e2e', file), 'utf8')
  const problems = FORBIDDEN.filter(([pattern]) => pattern.test(source)).map(([, fix]) => fix)
  expect(problems).toEqual([])
})
