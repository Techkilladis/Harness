import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StageUrlEntry } from '../shared/stage-urls'
import { createProjectStore } from './project-store'

const entry: StageUrlEntry = { url: 'http://localhost:5173/', agent: 'claude', sessionId: 's1', detectedAt: 1000, isNew: true }

describe('project store', () => {
  it('has no Stage URLs for a project it has never seen', async () => {
    const store = createProjectStore(mkdtempSync(join(tmpdir(), 'harness-store-')))
    expect(await store.loadStageUrls('C:\\work\\app')).toEqual([])
  })

  it('remembers Stage URLs per project folder, across store instances', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    await createProjectStore(root).saveStageUrls('C:\\work\\app', [entry])

    const reopened = createProjectStore(root)
    expect(await reopened.loadStageUrls('C:\\work\\app')).toEqual([entry])
    expect(await reopened.loadStageUrls('C:\\work\\other')).toEqual([])
  })

  it('keys a folder the same however its path is spelled', async () => {
    const store = createProjectStore(mkdtempSync(join(tmpdir(), 'harness-store-')))
    await store.saveStageUrls('C:\\Work\\App\\', [entry])
    expect(await store.loadStageUrls('c:/work/app')).toEqual([entry])
  })

  it('keeps each project in its own folder under projects\\', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    await store.saveStageUrls('C:\\work\\a', [entry])
    await store.saveStageUrls('C:\\work\\b', [entry])
    expect(readdirSync(join(root, 'projects'))).toHaveLength(2)
  })
})
