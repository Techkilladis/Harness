import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWhisperTranscriber, ensureWhisperModel, resolveWhisperPath } from './whisper'

const tempDirs: string[] = []
function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-whisper-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('ensureWhisperModel', () => {
  it('downloads the model on first use and reuses the cached file thereafter', async () => {
    const modelsDir = makeTemp()
    const payload = new Uint8Array([0x67, 0x67, 0x6d, 0x6c])
    const fetchFn = vi.fn(async () => new Response(payload, { status: 200 }))

    const first = await ensureWhisperModel(modelsDir, {
      modelName: 'test.bin',
      url: 'https://example.test/test.bin',
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    expect(existsSync(first)).toBe(true)
    expect(new Uint8Array(readFileSync(first))).toEqual(payload)
    expect(fetchFn).toHaveBeenCalledTimes(1)

    const second = await ensureWhisperModel(modelsDir, {
      modelName: 'test.bin',
      url: 'https://example.test/test.bin',
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    expect(second).toBe(first)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('throws and leaves no temp file when the download fails', async () => {
    const modelsDir = makeTemp()
    const fetchFn = vi.fn(async () => new Response('nope', { status: 503 }))
    await expect(
      ensureWhisperModel(modelsDir, {
        modelName: 'bad.bin',
        url: 'https://example.test/bad.bin',
        fetchFn: fetchFn as unknown as typeof fetch,
      }),
    ).rejects.toThrow('503')
    expect(existsSync(join(modelsDir, 'bad.bin'))).toBe(false)
    expect(existsSync(join(modelsDir, 'bad.bin.tmp'))).toBe(false)
  })
})

describe('resolveWhisperPath & createWhisperTranscriber', () => {
  it('prefers resourcesPath/bin/whisper-cli.exe and falls back to PATH name', () => {
    const resDir = makeTemp()
    const binDir = join(resDir, 'bin')
    mkdirSync(binDir, { recursive: true })
    const exePath = join(binDir, 'whisper-cli.exe')
    writeFileSync(exePath, '')
    expect(resolveWhisperPath({ resourcesPath: resDir, cwd: makeTemp() })).toBe(exePath)
    expect(resolveWhisperPath({ resourcesPath: makeTemp(), cwd: makeTemp() })).toBe('whisper-cli')
  })

  it('finds the binary fetched into resources/bin when running from the repo', () => {
    const cwd = makeTemp()
    const binDir = join(cwd, 'resources', 'bin')
    mkdirSync(binDir, { recursive: true })
    const exePath = join(binDir, 'whisper-cli.exe')
    writeFileSync(exePath, '')
    expect(resolveWhisperPath({ resourcesPath: makeTemp(), cwd })).toBe(exePath)
  })

  it('uses HARNESS_WHISPER_PATH even when it is missing, instead of the bundled binary', () => {
    const resDir = makeTemp()
    mkdirSync(join(resDir, 'bin'), { recursive: true })
    writeFileSync(join(resDir, 'bin', 'whisper-cli.exe'), '')
    const missing = join(makeTemp(), 'whisper-cli.exe')
    vi.stubEnv('HARNESS_WHISPER_PATH', missing)
    try {
      expect(resolveWhisperPath({ resourcesPath: resDir })).toBe(missing)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('fails fast without downloading the model when the whisper binary is missing', async () => {
    const fetchFn = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }))
    const transcriber = createWhisperTranscriber({
      whisperPath: join(makeTemp(), 'missing-whisper-cli.exe'),
      fetchFn: fetchFn as unknown as typeof fetch,
    })
    await expect(
      transcriber.transcribe({ wavPath: 'test/fixtures/recording/narration.wav', modelsDir: makeTemp() }),
    ).rejects.toThrow('whisper.cpp binary not found')
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
