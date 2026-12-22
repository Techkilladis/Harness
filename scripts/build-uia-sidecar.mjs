// Compiles sidecars/uia/HarnessUia.cs into resources/bin/harness-uia.exe using Windows' built-in .NET Framework 4.x csc.exe.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'sidecars', 'uia', 'HarnessUia.cs')
const outDir = join(root, 'resources', 'bin')
const outExe = join(outDir, 'harness-uia.exe')

if (process.platform !== 'win32') {
  console.log('Skipping UIA sidecar build: not on Windows.')
  process.exit(0)
}

const frameworkDir = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319'
const csc = join(frameworkDir, 'csc.exe')
const wpfDir = join(frameworkDir, 'WPF')

if (!existsSync(csc)) {
  console.error(`Could not find .NET Framework compiler at ${csc}`)
  process.exit(1)
}

mkdirSync(outDir, { recursive: true })

const refs = [
  join(wpfDir, 'UIAutomationClient.dll'),
  join(wpfDir, 'UIAutomationTypes.dll'),
  join(wpfDir, 'WindowsBase.dll'),
  join(frameworkDir, 'System.Web.Extensions.dll'),
]

const args = [
  '/nologo',
  '/target:exe',
  '/optimize+',
  `/out:${outExe}`,
  ...refs.map((r) => `/reference:${r}`),
  src,
]

const result = spawnSync(csc, args, { stdio: 'inherit' })
if (result.status !== 0) {
  process.exit(result.status ?? 1)
}
console.log(`Built ${outExe}`)
