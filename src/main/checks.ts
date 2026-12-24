import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { suggestChecks, type CheckDefinition } from '../shared/checks'

export async function suggestChecksForFolder(folder: string): Promise<CheckDefinition[]> {
  try {
    const raw = await readFile(join(folder, 'package.json'), 'utf8')
    return suggestChecks(JSON.parse(raw))
  } catch {
    return []
  }
}
