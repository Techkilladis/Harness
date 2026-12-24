// Per-project state in app data (SPEC "Persistence"): `projects\<id>\`, keyed by the folder path.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentId, AgentSettings } from '../shared/agent'
import type { Annotation } from '../shared/annotations'
import { normalizeStageMode, type StageMode } from '../shared/canvas'
import { normalizeSavedChecks, type SavedChecks } from '../shared/checks'
import { normalizeDockLayout, type DockLayout } from '../shared/dock-layout'
import { normalizeSavedDrafts, type SavedDrafts } from '../shared/drafts'
import { normalizeFolderKey, projectDir } from '../shared/project-paths'
import { normalizeSavedRunCommands, type SavedRunCommands } from '../shared/run-commands'
import type { StageUrlEntry } from '../shared/stage-urls'

export { projectDir }

const MAX_RECENT_PROJECTS = 10

export interface ProjectStore {
  loadRecentProjects(): Promise<string[]>
  addRecentProject(folder: string): Promise<string[]>
  loadStageUrls(folder: string): Promise<StageUrlEntry[]>
  saveStageUrls(folder: string, urls: StageUrlEntry[]): Promise<void>
  loadStageMode(folder: string): Promise<StageMode>
  saveStageMode(folder: string, mode: StageMode): Promise<void>
  loadSessionNames(folder: string): Promise<Record<string, string>>
  saveSessionNames(folder: string, names: Record<string, string>): Promise<void>
  loadAgentSettings(folder: string): Promise<Partial<Record<AgentId, AgentSettings>>>
  saveAgentSettings(folder: string, settings: Partial<Record<AgentId, AgentSettings>>): Promise<void>
  loadDockLayout(folder: string): Promise<DockLayout | null>
  saveDockLayout(folder: string, layout: DockLayout): Promise<void>
  loadAnnotations(folder: string): Promise<Annotation[]>
  saveAnnotations(folder: string, annotations: Annotation[]): Promise<void>
  loadDrafts(folder: string): Promise<SavedDrafts>
  saveDrafts(folder: string, drafts: SavedDrafts): Promise<void>
  loadRunCommands(folder: string): Promise<SavedRunCommands>
  saveRunCommands(folder: string, runCommands: SavedRunCommands): Promise<void>
  loadChecks(folder: string): Promise<SavedChecks>
  saveChecks(folder: string, checks: SavedChecks): Promise<void>
  loadMicDeviceId(): Promise<string | null>
  saveMicDeviceId(deviceId: string | null): Promise<void>
}

/** `root` is Harness's app data folder (`%APPDATA%\Harness`). */
export function createProjectStore(root: string): ProjectStore {
  const dirFor = (folder: string) => projectDir(root, folder)

  async function readJsonAt<T>(dir: string, file: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(dir, file), 'utf8')) as T
    } catch {
      return null
    }
  }

  // One write at a time, so quick saves land in order and never share the temp file.
  let writes = Promise.resolve()
  function writeJsonAt(dir: string, file: string, data: unknown): Promise<void> {
    const write = writes.then(async () => {
      await mkdir(dir, { recursive: true })
      // Write then rename, so a crash mid-write never leaves half a file.
      const temp = join(dir, `${file}.tmp`)
      await writeFile(temp, JSON.stringify(data, null, 2))
      await rename(temp, join(dir, file))
    })
    writes = write.catch(() => undefined)
    return write
  }
  function updateJsonAt(
    dir: string,
    file: string,
    update: (existing: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void> {
    const write = writes.then(async () => {
      const existing = (await readJsonAt<Record<string, unknown>>(dir, file)) ?? {}
      await mkdir(dir, { recursive: true })
      const temp = join(dir, `${file}.tmp`)
      await writeFile(temp, JSON.stringify(update(existing), null, 2))
      await rename(temp, join(dir, file))
    })
    writes = write.catch(() => undefined)
    return write
  }

  return {
    async loadRecentProjects() {
      return (await readJsonAt<{ folders: string[] }>(root, 'recent-projects.json'))?.folders ?? []
    },
    async addRecentProject(folder) {
      const existing = await this.loadRecentProjects()
      const key = normalizeFolderKey(folder)
      const folders = [folder, ...existing.filter((entry) => normalizeFolderKey(entry) !== key)].slice(0, MAX_RECENT_PROJECTS)
      await writeJsonAt(root, 'recent-projects.json', { folders })
      return folders
    },
    async loadStageUrls(folder) {
      return (await readJsonAt<{ urls: StageUrlEntry[] }>(dirFor(folder), 'stage.json'))?.urls ?? []
    },
    async saveStageUrls(folder, urls) {
      await updateJsonAt(dirFor(folder), 'stage.json', (existing) => ({ ...existing, folder, urls }))
    },
    async loadStageMode(folder) {
      const data = await readJsonAt<{ mode?: unknown }>(dirFor(folder), 'stage.json')
      return normalizeStageMode(data?.mode)
    },
    async saveStageMode(folder, mode) {
      await updateJsonAt(dirFor(folder), 'stage.json', (existing) => ({ ...existing, folder, mode: normalizeStageMode(mode) }))
    },
    async loadSessionNames(folder) {
      return (await readJsonAt<{ names: Record<string, string> }>(dirFor(folder), 'session-names.json'))?.names ?? {}
    },
    async saveSessionNames(folder, names) {
      await writeJsonAt(dirFor(folder), 'session-names.json', { folder, names })
    },
    async loadAgentSettings(folder) {
      return (await readJsonAt<{ settings: Partial<Record<AgentId, AgentSettings>> }>(dirFor(folder), 'agent-settings.json'))?.settings ?? {}
    },
    async saveAgentSettings(folder, settings) {
      await writeJsonAt(dirFor(folder), 'agent-settings.json', { folder, settings })
    },
    async loadDockLayout(folder) {
      const data = await readJsonAt<{ layout?: DockLayout }>(dirFor(folder), 'dock-layout.json')
      return normalizeDockLayout(data?.layout)
    },
    async saveDockLayout(folder, layout) {
      await writeJsonAt(dirFor(folder), 'dock-layout.json', { folder, layout })
    },
    async loadAnnotations(folder) {
      return (await readJsonAt<{ annotations?: Annotation[] }>(dirFor(folder), 'annotations.json'))?.annotations ?? []
    },
    async saveAnnotations(folder, annotations) {
      await writeJsonAt(dirFor(folder), 'annotations.json', { folder, annotations })
    },
    async loadDrafts(folder) {
      return normalizeSavedDrafts(await readJsonAt(dirFor(folder), 'drafts.json'))
    },
    async saveDrafts(folder, { drafts, parked }) {
      await writeJsonAt(dirFor(folder), 'drafts.json', { folder, drafts, parked })
    },
    async loadRunCommands(folder) {
      const data = await readJsonAt<{ runCommands?: SavedRunCommands }>(dirFor(folder), 'run-commands.json')
      return normalizeSavedRunCommands(data?.runCommands)
    },
    async saveRunCommands(folder, runCommands) {
      await writeJsonAt(dirFor(folder), 'run-commands.json', { folder, runCommands })
    },
    async loadChecks(folder) {
      const data = await readJsonAt<{ checks?: SavedChecks }>(dirFor(folder), 'checks.json')
      return normalizeSavedChecks(data?.checks)
    },
    async saveChecks(folder, checks) {
      await writeJsonAt(dirFor(folder), 'checks.json', { folder, checks })
    },
    async loadMicDeviceId() {
      return (await readJsonAt<{ micDeviceId?: string | null }>(root, 'app-settings.json'))?.micDeviceId ?? null
    },
    async saveMicDeviceId(deviceId) {
      const existing = (await readJsonAt<Record<string, unknown>>(root, 'app-settings.json')) ?? {}
      await writeJsonAt(root, 'app-settings.json', { ...existing, micDeviceId: deviceId })
    },
  }
}
