// Per-project state in app data (SPEC "Persistence"): `projects\<id>\`, keyed by the folder path.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import type { StageUrlEntry } from '../shared/stage-urls'

/** Per-project app data folder (`%APPDATA%\Harness\projects\<id>`). Windows paths ignore case and trailing separators. */
export function projectDir(root: string, folder: string): string {
  const hash = createHash('sha256').update(win32.resolve(folder).toLowerCase()).digest('hex').slice(0, 16)
  return join(root, 'projects', hash)
}

export interface ProjectStore {
  loadStageUrls(folder: string): Promise<StageUrlEntry[]>
  saveStageUrls(folder: string, urls: StageUrlEntry[]): Promise<void>
}

/** `root` is Harness's app data folder (`%APPDATA%\Harness`). */
export function createProjectStore(root: string): ProjectStore {
  const dirFor = (folder: string) => projectDir(root, folder)

  async function readJson<T>(folder: string, file: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(dirFor(folder), file), 'utf8')) as T
    } catch {
      return null
    }
  }

  // One write at a time, so quick saves land in order and never share the temp file.
  let writes = Promise.resolve()
  function writeJson(folder: string, file: string, data: unknown): Promise<void> {
    const write = writes.then(async () => {
      const dir = dirFor(folder)
      await mkdir(dir, { recursive: true })
      // Write then rename, so a crash mid-write never leaves half a file.
      const temp = join(dir, `${file}.tmp`)
      await writeFile(temp, JSON.stringify(data, null, 2))
      await rename(temp, join(dir, file))
    })
    writes = write.catch(() => undefined)
    return write
  }

  return {
    async loadStageUrls(folder) {
      return (await readJson<{ urls: StageUrlEntry[] }>(folder, 'stage.json'))?.urls ?? []
    },
    async saveStageUrls(folder, urls) {
      await writeJson(folder, 'stage.json', { folder, urls })
    },
  }
}
