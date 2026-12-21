import { expect, test } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openProject, sendPrompt, tempDir } from './harness'

test('writes messages, tool calls and permission answers to SQLite and replays on reopen', async () => {
  const userData = tempDir()
  const folder = tempDir()
  const prompt = 'Create note.txt containing hello'
  const { harness, window, panel } = await openProject('test/fixtures/claude/write-approved.jsonl', 'Claude', {
    userData,
    folder,
  })

  await sendPrompt(panel, prompt)
  await panel.getByRole('region', { name: 'Permission request' }).getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(panel.getByText('Edited 1 file')).toBeVisible()
  await expect(panel.locator('.message.assistant').last()).toHaveText('done')

  // Verify the append-only SQLite Event Log exists and contains the prompt, tool call, permission answer and reply.
  const projectsRoot = join(userData, 'projects')
  const projectDirs = readdirSync(projectsRoot)
  expect(projectDirs).toHaveLength(1)
  const eventsDir = join(projectsRoot, projectDirs[0]!, 'events')
  const dbFiles = readdirSync(eventsDir).filter((file) => file.endsWith('.sqlite'))
  expect(dbFiles).toHaveLength(1)

  const db = new DatabaseSync(join(eventsDir, dbFiles[0]!), { readOnly: true })
  const types = (db.prepare('SELECT type FROM events ORDER BY seq ASC').all() as { type: string }[]).map((row) => row.type)
  db.close()
  expect(types).toContain('user-prompt')
  expect(types).toContain('tool-call-started')
  expect(types).toContain('permission-resolved')
  expect(types).toContain('tool-call-completed')
  expect(types).toContain('message-completed')

  // Close and reopen the panel; the Session replays identically without re-asking for permission.
  await panel.getByRole('button', { name: 'More actions' }).click()
  await panel.getByRole('menuitem', { name: 'Close panel' }).click()
  await expect(panel).toBeHidden()
  await window.getByRole('button', { name: 'Reopen session' }).click()

  await expect(panel).toBeVisible()
  await expect(panel.getByText(prompt)).toBeVisible()
  await expect(panel.getByText('Edited 1 file')).toBeVisible()
  await expect(panel.locator('.message.assistant').last()).toHaveText('done')
  await expect(panel.getByRole('region', { name: 'Permission request' })).toHaveCount(0)

  await harness.close()
})
