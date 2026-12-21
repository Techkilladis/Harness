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
    // Shown as soon as the panel opens: Claude reports its version before the first prompt.
    const badge = untested.panel.getByText('Untested version')
    await expect(badge).toBeVisible()
    await expect(badge).toHaveAttribute('title', /2\.2\.0.*Tested: 2\.1\.300/)
    await expect(untested.panel.locator('.message')).toHaveCount(0)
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

test('a turn refused at the usage limit shows the usage notice, not an error', async () => {
  const refused = editedClaudeTranscript('signed-out', (line) => line.replace('"error":"authentication_failed"', '"error":"rate_limit"'))
  const { harness, window, panel } = await openProject(refused)
  try {
    await sendPrompt(panel, 'Say hello')
    await expect(panel.locator('.message.usage')).toHaveText('Claude has hit its usage limit.')
    await expect(panel.locator('.message.error')).toHaveCount(0)
    await expect(window.getByRole('region', { name: 'Tray' }).locator('.tray-card')).toHaveAttribute('data-usage', 'hit')
  } finally {
    await harness.close()
  }
})

test("a Claude and a Codex panel whose unreviewed changes touch the same file both show an overlap badge until it's reviewed", async () => {
  // Each replays a recorded turn that creates note.txt: Claude with its Write tool, Codex with a file change.
  const { harness, window, panel: claude } = await openProject('test/fixtures/claude/write-approved.jsonl', 'Claude', {
    transcripts: { Codex: 'test/fixtures/codex/edit-approved.jsonl' },
  })
  try {
    await window.getByRole('button', { name: 'New Agent Panel' }).click()
    await window.getByRole('menuitem', { name: 'Codex' }).click()
    const area = window.locator('.dock-area').first()
    const areaBox = (await area.boundingBox())!
    await window.getByRole('tab').nth(1).dragTo(area, { targetPosition: { x: areaBox.width / 2, y: areaBox.height * 0.8 } })
    await expect(window.locator('.dock-area')).toHaveCount(2)
    const codex = window.getByRole('region', { name: 'Codex Agent Panel' })

    await sendPrompt(claude, 'Create note.txt containing hello')
    await claude.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(claude.locator('.diff-block > summary')).toContainText('Changed files (1)')
    await expect(claude.getByRole('status', { name: /^Overlap:/ }), 'no overlap with one panel').toHaveCount(0)

    await sendPrompt(codex, 'Create note.txt containing hello')
    await codex.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(codex.locator('.diff-block > summary')).toContainText('Changed files (1)')

    const claudeBadge = claude.getByRole('status', { name: /^Overlap:/ })
    const codexBadge = codex.getByRole('status', { name: /^Overlap:/ })
    // Both recordings name the file by its path on the recording machine.
    await expect(claudeBadge).toHaveAttribute('title', /^Codex · .+ also changed \S*note\.txt$/)
    await expect(codexBadge).toHaveAttribute('title', /^Claude · .+ also changed \S*note\.txt$/)

    // Reviewing one side's diff clears both badges.
    await codex.locator('.diff-block > summary').click()
    await expect(claudeBadge).toHaveCount(0)
    await expect(codexBadge).toHaveCount(0)
  } finally {
    await harness.close()
  }
})
