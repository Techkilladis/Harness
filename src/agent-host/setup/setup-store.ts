// App settings for Set up your Agents, in app data (SPEC "Persistence"): Agent binary overrides, and whether
// the first-run cards were finished.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentId } from '../../shared/agent'

export interface SetupSettings {
  binaries: Partial<Record<AgentId, string>>
  firstRunDone: boolean
}

export interface SetupStore {
  load(): SetupSettings
  save(settings: SetupSettings): void
}

export const SETUP_FILE = 'agent-setup.json'

/** `root` is Harness's app data folder; null keeps settings in memory only. */
export function createSetupStore(root: string | null): SetupStore {
  let memory: SetupSettings = { binaries: {}, firstRunDone: false }
  return {
    load() {
      if (!root) return memory
      try {
        const data = JSON.parse(readFileSync(join(root, SETUP_FILE), 'utf8')) as Partial<SetupSettings>
        return { binaries: data.binaries ?? {}, firstRunDone: data.firstRunDone === true }
      } catch {
        return { binaries: {}, firstRunDone: false }
      }
    },
    save(settings) {
      memory = settings
      if (!root) return
      mkdirSync(root, { recursive: true })
      // Write then rename, so a crash mid-write never leaves half a file.
      const temp = join(root, `${SETUP_FILE}.tmp`)
      writeFileSync(temp, JSON.stringify(settings, null, 2))
      renameSync(temp, join(root, SETUP_FILE))
    },
  }
}
