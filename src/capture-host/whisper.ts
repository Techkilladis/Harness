// whisper.cpp transcriber for the Capture host (P3.2).
// Downloads the default ggml model into `%APPDATA%\Harness\models` on first use.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  DEFAULT_WHISPER_MODEL,
  DEFAULT_WHISPER_MODEL_URL,
  parseWhisperJson,
  type TranscriptSegment,
} from '../shared/recording'

const execFileAsync = promisify(execFile)

export interface WhisperTranscriber {
  transcribe(input: { wavPath: string; modelsDir: string }): Promise<TranscriptSegment[]>
}

/** Resolves the bundled whisper.cpp binary (`resources/bin/whisper-cli.exe`), env override, or PATH. */
export function resolveWhisperPath(options: { resourcesPath?: string; cwd?: string } = {}): string {
  const override = process.env.HARNESS_WHISPER_PATH
  if (override && existsSync(override)) return override
  const resourcesPath = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const names = ['whisper-cli.exe', 'main.exe']
  for (const base of [resourcesPath, options.cwd ?? process.cwd()]) {
    if (!base) continue
    for (const name of names) {
      const candidate = join(base, 'bin', name)
      if (existsSync(candidate)) return candidate
    }
  }
  return 'whisper-cli'
}

/** Ensures the whisper.cpp model exists locally, downloading it on first use via atomic rename. */
export async function ensureWhisperModel(
  modelsDir: string,
  options: { modelName?: string; url?: string; fetchFn?: typeof fetch } = {},
): Promise<string> {
  const modelName = options.modelName ?? DEFAULT_WHISPER_MODEL
  const modelPath = join(modelsDir, modelName)
  if (existsSync(modelPath)) return modelPath
  mkdirSync(modelsDir, { recursive: true })
  const fetchFn = options.fetchFn ?? fetch
  const res = await fetchFn(options.url ?? DEFAULT_WHISPER_MODEL_URL)
  if (!res.ok) throw new Error(`Failed to download whisper model (${res.status})`)
  const tmpPath = `${modelPath}.tmp`
  try {
    writeFileSync(tmpPath, new Uint8Array(await res.arrayBuffer()))
    renameSync(tmpPath, modelPath)
  } catch (err) {
    if (existsSync(tmpPath)) rmSync(tmpPath, { force: true })
    throw err
  }
  return modelPath
}

async function isWhisperAvailable(whisperPath: string): Promise<boolean> {
  if (whisperPath.includes('\\') || whisperPath.includes('/')) return existsSync(whisperPath)
  try {
    await execFileAsync(process.platform === 'win32' ? 'where' : 'which', [whisperPath], { timeout: 2000 })
    return true
  } catch {
    return false
  }
}

export function createWhisperTranscriber(
  options: { whisperPath?: string; modelName?: string; modelUrl?: string; fetchFn?: typeof fetch } = {},
): WhisperTranscriber {
  const whisperPath = options.whisperPath ?? resolveWhisperPath()
  return {
    async transcribe({ wavPath, modelsDir }) {
      // Avoid downloading the ~148 MB model if the whisper.cpp binary is missing.
      if (!(await isWhisperAvailable(whisperPath))) {
        throw new Error('whisper.cpp binary not found')
      }
      const modelPath = await ensureWhisperModel(modelsDir, {
        modelName: options.modelName,
        url: options.modelUrl,
        fetchFn: options.fetchFn,
      })
      const outPrefix = `${wavPath}.whisper`
      const jsonPath = `${outPrefix}.json`
      try {
        await execFileAsync(whisperPath, ['-m', modelPath, '-f', wavPath, '-oj', '-of', outPrefix, '-np'])
        if (!existsSync(jsonPath)) return []
        return parseWhisperJson(readFileSync(jsonPath, 'utf8'))
      } finally {
        if (existsSync(jsonPath)) rmSync(jsonPath, { force: true })
      }
    },
  }
}
