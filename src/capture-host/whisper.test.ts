import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ensureWhisperModel } from './whisper'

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
