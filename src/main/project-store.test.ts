import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StageUrlEntry } from '../shared/stage-urls'
import { createProjectStore, projectDir } from './project-store'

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

  it('tracks recent projects most recent first, deduplicated across Windows spellings, capped at 10', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadRecentProjects()).toEqual([])

    for (let i = 0; i < 12; i++) await store.addRecentProject(`C:\\work\\p${i}`)
    const recent = await store.loadRecentProjects()
    expect(recent).toHaveLength(10)
    expect(recent[0]).toBe('C:\\work\\p11')
    expect(recent[9]).toBe('C:\\work\\p2')

    await store.addRecentProject('c:/work/p5/')
    const reopened = await createProjectStore(root).loadRecentProjects()
    expect(reopened[0]).toBe('c:/work/p5/')
    expect(reopened.filter((p) => p.toLowerCase().includes('p5'))).toHaveLength(1)
  })

  it('stores Session display names per project folder, across store instances', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadSessionNames('C:\\work\\app')).toEqual({})

    await store.saveSessionNames('C:\\work\\app', { s1: 'Auth refactor', s2: 'Bug fix' })
    const reopened = createProjectStore(root)
    expect(await reopened.loadSessionNames('c:/Work/App/')).toEqual({ s1: 'Auth refactor', s2: 'Bug fix' })
    expect(await reopened.loadSessionNames('C:\\work\\other')).toEqual({})
  })

  it('stores per-Agent model, effort and permission-mode defaults per project folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadAgentSettings('C:\\work\\app')).toEqual({})

    await store.saveAgentSettings('C:\\work\\app', {
      claude: { model: 'claude-opus-4', effort: 'high', permissionMode: 'auto-edit' },
      codex: { model: 'gpt-5-codex', effort: 'medium', permissionMode: 'plan' },
    })
    const reopened = createProjectStore(root)
    expect(await reopened.loadAgentSettings('c:/Work/App/')).toEqual({
      claude: { model: 'claude-opus-4', effort: 'high', permissionMode: 'auto-edit' },
      codex: { model: 'gpt-5-codex', effort: 'medium', permissionMode: 'plan' },
    })
    expect(await reopened.loadAgentSettings('C:\\work\\other')).toEqual({})
  })

  it('stores Dock layout per project folder, across store instances', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadDockLayout('C:\\work\\app')).toBeNull()

    await store.saveDockLayout('C:\\work\\app', {
      side: 'right',
      width: 520,
      hidden: false,
      splitRatio: 0.4,
      areas: [
        { id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' },
        { id: 'area-2', panelIds: ['p2'], activePanelId: 'p2' },
      ],
      panels: [
        { id: 'p1', agent: 'claude', sessionId: 's1' },
        { id: 'p2', agent: 'codex', sessionId: 's2' },
      ],
      minimizedPanelIds: ['p2'],
    })

    const reopened = createProjectStore(root)
    expect(await reopened.loadDockLayout('c:/Work/App/')).toEqual({
      side: 'right',
      width: 520,
      hidden: false,
      splitRatio: 0.4,
      areas: [
        { id: 'area-1', panelIds: ['p1'], activePanelId: 'p1' },
      ],
      panels: [
        { id: 'p1', agent: 'claude', sessionId: 's1' },
        { id: 'p2', agent: 'codex', sessionId: 's2' },
      ],
      minimizedPanelIds: ['p2'],
    })
    expect(await reopened.loadDockLayout('C:\\work\\other')).toBeNull()
  })

  it('stores unsent and unresolved Annotations per project folder, across store instances', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadAnnotations('C:\\work\\app')).toEqual([])

    const saved = [
      {
        id: 1,
        panelId: 'panel-1',
        kind: 'element' as const,
        selector: 'button#save',
        outerHtml: '<button id="save">Save</button>',
        rect: { x: 10, y: 20, width: 80, height: 32 },
        url: 'http://127.0.0.1:4173/',
        viewport: { width: 960, height: 720 },
        timestamp: 1700000000000,
        comment: 'Fix padding',
        snapshot: 'data:image/png;base64,AAAA',
        status: 'sent' as const,
      },
    ]
    await store.saveAnnotations('C:\\work\\app', saved)
    const reopened = createProjectStore(root)
    expect(await reopened.loadAnnotations('c:/Work/App/')).toEqual(saved)
    expect(await reopened.loadAnnotations('C:\\work\\other')).toEqual([])
  })

  it('remembers the selected microphone device in app-settings.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadMicDeviceId()).toBeNull()

    await store.saveMicDeviceId('mic-usb-1')
    expect(await createProjectStore(root).loadMicDeviceId()).toBe('mic-usb-1')

    await store.saveMicDeviceId(null)
    expect(await createProjectStore(root).loadMicDeviceId()).toBeNull()
  })

  it('stores Stage mode per project folder and preserves urls and mode across saves', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadStageMode('C:\\work\\app')).toBe('app')

    await store.saveStageUrls('C:\\work\\app', [entry])
    await store.saveStageMode('C:\\work\\app', 'canvas')

    const reopened = createProjectStore(root)
    expect(await reopened.loadStageMode('c:/Work/App/')).toBe('canvas')
    expect(await reopened.loadStageUrls('c:/Work/App/')).toEqual([entry])

    // Saving URLs again must not wipe the saved Canvas mode.
    await reopened.saveStageUrls('C:\\work\\app', [])
    expect(await createProjectStore(root).loadStageMode('C:\\work\\app')).toBe('canvas')
    expect(await createProjectStore(root).loadStageUrls('C:\\work\\app')).toEqual([])
    expect(await createProjectStore(root).loadStageMode('C:\\work\\other')).toBe('app')
  })

  it('serializes concurrent saveStageUrls and saveStageMode writes without clobbering stage.json', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    await Promise.all([
      store.saveStageUrls('C:\\work\\app', [entry]),
      store.saveStageMode('C:\\work\\app', 'canvas'),
    ])
    const reopened = createProjectStore(root)
    expect(await reopened.loadStageUrls('C:\\work\\app')).toEqual([entry])
    expect(await reopened.loadStageMode('C:\\work\\app')).toBe('canvas')
  })

  it('stores Checks per project folder and normalises corrupt files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-store-'))
    const store = createProjectStore(root)
    expect(await store.loadChecks('C:\\work\\app')).toEqual({ confirmed: false, checks: [], autoRun: false })

    const saved = {
      confirmed: true,
      autoRun: true,
      checks: [{ id: 'script:test', name: 'test', command: 'npm run test' }],
    }
    await store.saveChecks('C:\\work\\app', saved)
    const reopened = createProjectStore(root)
    expect(await reopened.loadChecks('c:/Work/App/')).toEqual(saved)
    expect(await reopened.loadChecks('C:\\work\\other')).toEqual({ confirmed: false, checks: [], autoRun: false })

    const badDir = projectDir(root, 'C:\\work\\bad')
    mkdirSync(badDir, { recursive: true })
    writeFileSync(join(badDir, 'checks.json'), '{not json')
    expect(await reopened.loadChecks('C:\\work\\bad')).toEqual({ confirmed: false, checks: [], autoRun: false })
  })
})
