import { expect, test } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openProject, sendPrompt, tempDir } from './harness'

/** A copy of a recorded Claude transcript with `edit` applied to each line's text. */
function editedClaudeTranscript(name: string, edit: (line: string) => string): string {
  const path = join(tempDir(), `${name}.jsonl`)
  const lines = readFileSync(`test/fixtures/claude/${name}.jsonl`, 'utf8').split('\n')
  writeFileSync(path, lines.map(edit).join('\n'))
  return path
}

test('an Agent CLI at a version Harness was tested with shows no badge; any other version does', async () => {
  const tested = await openProject('test/fixtures/claude/two-turn-text.jsonl')
  try {
    await sendPrompt(tested.panel, 'Say hello')
    await expect(tested.panel.locator('.message.assistant')).toContainText('Hello from Harness')
    await expect(tested.panel.getByText('Untested version')).toHaveCount(0)
  } finally {
    await tested.harness.close()
  }

  const newer = editedClaudeTranscript('two-turn-text', (line) => line.replace('"claude_code_version":"2.1.300"', '"claude_code_version":"2.2.0"'))
  const untested = await openProject(newer)
  try {
    await sendPrompt(untested.panel, 'Say hello')
    await expect(untested.panel.locator('.message.assistant')).toContainText('Hello from Harness')
    const badge = untested.panel.getByText('Untested version')
    await expect(badge).toBeVisible()
    await expect(badge).toHaveAttribute('title', /2\.2\.0.*Tested: 2\.1\.300/)
  } finally {
    await untested.harness.close()
  }
})

test('nearing the usage limit shows an inline notice and a Tray card with the reset time', async () => {
  const nearing = editedClaudeTranscript('two-turn-text', (line) =>
    line.includes('"rate_limit_event"') ? line.replace('"status":"allowed"', '"status":"allowed_warning"') : line,
  )
  const { harness, window, panel } = await openProject(nearing)
  try {
    await sendPrompt(panel, 'Say hello')
    const notice = panel.locator('.message.usage')
    await expect(notice).toHaveText(/^Claude is nearing its usage limit\. It resets at .+\.$/)

    // The Tray card shows even though the panel is docked, and goes once dismissed.
    const card = window.getByRole('region', { name: 'Tray' }).locator('.tray-card')
    await expect(card).toHaveCount(1)
    await expect(card).toHaveAttribute('data-usage', 'near')
    await expect(card).toContainText((await notice.textContent())!)
    await card.getByRole('button', { name: 'Dismiss' }).click()
    await expect(window.getByRole('region', { name: 'Tray' })).toHaveCount(0)
    await expect(notice, 'the inline notice stays in the chat').toBeVisible()
  } finally {
    await harness.close()
  }
})

test("two panels whose unreviewed changes touch the same file both show an overlap badge until it's reviewed", async () => {
  // Two Claude panels, each replaying the same recorded turn that writes note.txt.
  const { harness, window } = await openProject('test/fixtures/claude/write-approved.jsonl')
  try {
    await window.getByRole('button', { name: 'New Agent Panel' }).click()
    await window.getByRole('menuitem', { name: 'Claude' }).click()
    const area = window.locator('.dock-area').first()
    const areaBox = (await area.boundingBox())!
    await window.getByRole('tab').nth(1).dragTo(area, { targetPosition: { x: areaBox.width / 2, y: areaBox.height * 0.8 } })
    await expect(window.locator('.dock-area')).toHaveCount(2)
    const [top, bottom] = [0, 1].map((n) => window.locator('.dock-area').nth(n).getByRole('region', { name: 'Claude Agent Panel' }))

    await sendPrompt(top!, 'Create note.txt containing hello')
    await top!.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(top!.locator('.diff-block > summary')).toContainText('Changed files (1)')
    await expect(top!.getByRole('status', { name: /^Overlap:/ }), 'no overlap with one panel').toHaveCount(0)

    await sendPrompt(bottom!, 'Create note.txt containing hello')
    await bottom!.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(bottom!.locator('.diff-block > summary')).toContainText('Changed files (1)')

    const topBadge = top!.getByRole('status', { name: /^Overlap:/ })
    const bottomBadge = bottom!.getByRole('status', { name: /^Overlap:/ })
    // The recording names the file by its path on the recording machine.
    await expect(topBadge).toHaveAttribute('title', /^Claude · .+ also changed \S*note\.txt$/)
    await expect(bottomBadge).toHaveAttribute('title', /^Claude · .+ also changed \S*note\.txt$/)

    // Reviewing one side's diff clears both badges.
    await bottom!.locator('.diff-block > summary').click()
    await expect(topBadge).toHaveCount(0)
    await expect(bottomBadge).toHaveCount(0)
  } finally {
    await harness.close()
  }
})
