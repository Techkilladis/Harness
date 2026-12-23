// Downloads the pinned third-party binaries Harness ships via extraResources into resources/bin:
// ffmpeg, whisper.cpp and scrcpy-server. Each download is checked against its published SHA-256.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'resources', 'bin')
const manifestPath = join(outDir, '.fetched.json')

/** `pick` maps a path inside the archive to its shipped name, or null to leave it out. */
const BINARIES = [
  {
    // LGPL build of the 8.1 release branch; month-end autobuilds are the ones upstream keeps.
    name: 'ffmpeg',
    url: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-win64-lgpl-8.1.zip',
    sha256: 'a38f0e8a61686838186ac51e7b81afe3e23a5950b5e9346b38114689da8e02bc',
    pick: (file) => ({ 'ffmpeg.exe': 'ffmpeg.exe', 'LICENSE.txt': 'ffmpeg-LICENSE.txt' })[basename(file)] ?? null,
  },
  {
    name: 'whisper.cpp',
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
    // whisper-cli.exe loads its ggml/whisper DLLs from its own folder.
    pick: (file) => (/^(whisper-cli\.exe|(whisper|ggml.*)\.dll)$/i.test(basename(file)) ? basename(file) : null),
  },
  {
    // Must match SCRCPY_SERVER_VERSION in src/shared/android-stage.ts.
    name: 'scrcpy-server',
    url: 'https://github.com/Genymobile/scrcpy/releases/download/v3.1/scrcpy-server-v3.1',
    sha256: '958f0944a62f23b1f33a16e9eb14844c1a04b882ca175a738c16d23cb22b86c0',
    file: 'scrcpy-server.jar',
  },
]

async function fetchBinary({ name, url, sha256, file, pick }) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${name}: download failed (${res.status})`)
  const bytes = Buffer.from(await res.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== sha256) throw new Error(`${name}: SHA-256 mismatch (expected ${sha256}, got ${actual})`)
  if (file) {
    writeFileSync(join(outDir, file), bytes)
    return [file]
  }

  const temp = mkdtempSync(join(tmpdir(), 'harness-bin-'))
  try {
    const archive = join(temp, 'archive.zip')
    const extracted = join(temp, 'files')
    writeFileSync(archive, bytes)
    mkdirSync(extracted)
    // Windows' own bsdtar reads zip files; Git Bash's GNU tar does not.
    const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    const result = spawnSync(tar, ['-xf', archive, '-C', extracted], { stdio: 'inherit' })
    if (result.status !== 0) throw new Error(`${name}: could not extract the archive`)
    const shipped = []
    for (const entry of readdirSync(extracted, { recursive: true })) {
      const target = pick(entry)
      if (!target) continue
      copyFileSync(join(extracted, entry), join(outDir, target))
      shipped.push(target)
    }
    if (!shipped.some((f) => f.endsWith('.exe'))) throw new Error(`${name}: no executable in the archive`)
    return shipped
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

if (process.platform !== 'win32') {
  console.log('Skipping binary downloads: not on Windows.')
  process.exit(0)
}

mkdirSync(outDir, { recursive: true })
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {}
const results = await Promise.allSettled(
  BINARIES.map(async (binary) => {
    const have = manifest[binary.name]
    if (have?.sha256 === binary.sha256 && have.files.every((f) => existsSync(join(outDir, f)))) return
    const files = await fetchBinary(binary)
    manifest[binary.name] = { sha256: binary.sha256, files }
    console.log(`Fetched ${binary.name}: ${files.join(', ')}`)
  }),
)
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
const failures = results.filter((r) => r.status === 'rejected')
for (const { reason } of failures) console.error(reason.message)
if (failures.length > 0) process.exit(1)
