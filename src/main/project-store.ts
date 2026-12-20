// Per-project state in app data (SPEC "Persistence"): `projects\<id>\`, keyed by the folder path.
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import type { StageUrlEntry } from '../shared/stage-urls'

export interface ProjectStore {
  loadStageUrls(folder: string): Promise<StageUrlEntry[]>
  saveStageUrls(folder: string, urls: StageUrlEntry[]): Promise<void>
}

/** `root` is Harness's app data folder (`%APPDATA%\Harness`). */
export function createProjectStore(root: string): ProjectStore {
  // Windows paths ignore case and trailing separators, so `C:\Work\App\` and `c:/work/app` are one project.
  const projectDir = (folder: string) =>
    join(root, 'projects', createHash('sha256').update(win32.resolve(folder).toLowerCase()).digest('hex').slice(0, 16))

  async function readJson<T>(folder: string, file: string): Promise<T | null> {
    try {
      return JSON.parse(await readFile(join(projectDir(folder), file), 'utf8')) as T
    } catch {
      return null
    }
  }

  // One write at a time, so quick saves land in order and never share the temp file.
  let writes = Promise.resolve()
  function writeJson(folder: string, file: string, data: unknown): Promise<void> {
    const write = writes.then(async () => {
      const dir = projectDir(folder)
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
