// Creates a draft GitHub Release via electron-builder (SPEC "Packaging and updates").
// Installed copies need no token; only the release build requires GH_TOKEN.
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

if (!process.env.GH_TOKEN) {
  console.error('GH_TOKEN is required to publish a draft GitHub Release.')
  process.exit(1)
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
console.log(`Building and publishing draft release v${pkg.version}...`)

execSync('npm run build:sidecars', { stdio: 'inherit' })
execSync('npm run build', { stdio: 'inherit' })
execSync('npx electron-builder --win --publish always', { stdio: 'inherit' })
