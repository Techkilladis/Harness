// Decides what merging a PR into main releases (SPEC "Packaging and updates"). Run by .github/workflows/release.yml
// as `node scripts/release-plan.mjs <notes folder>`; needs `gh`, GH_TOKEN, GH_REPO and PR_NUMBER.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Paths that don't change the installed app, so merging only these releases nothing. */
const NOT_SHIPPED = [
  /^(\.github|\.claude|\.impeccable|docs|e2e|prototypes|test)\//,
  /^[^/]+\.md$/,
  /^\.gitignore$/,
  /^(playwright|vitest)\.config\.ts$/,
  /^scripts\/(record-|release-)/,
  /\.test\.(ts|mjs)$/,
  /\/__fixtures__\//,
]

/** @param {string[]} files */
export const changesApp = (files) => files.some((file) => !NOT_SHIPPED.some((pattern) => pattern.test(file)))

/** The next version: the biggest bump any PR's labels ask for, patch by default. */
export function nextVersion(current, labels) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current)
  if (!match) throw new Error(`Not an X.Y.Z version: ${current}`)
  const [major, minor, patch] = match.slice(1).map(Number)
  if (labels.includes('major')) return `${major + 1}.0.0`
  if (labels.includes('minor')) return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/** One bullet per PR. Titles are shown as text, so Markdown and HTML characters are escaped. */
export const releaseBody = (prs) =>
  prs.map(({ number, title }) => `- ${title.replace(/[\\`*_[\]<>]/g, '\\$&')} (#${number})`).join('\n') || '- Maintenance'

/** What the app shows: this release and earlier ones, so someone who skipped versions sees everything. */
export const appNotes = (releases) => releases.map(({ tag, body }) => `## ${tag}\n\n${body.trim()}\n`).join('\n')

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim()
const lines = (text) => (text ? text.split('\n') : [])

function plan(notesDir) {
  const trigger = Number(process.env.PR_NUMBER)
  const { version: current } = JSON.parse(readFileSync('package.json', 'utf8'))
  const lastTag = lines(run('git', ['tag', '--list', 'v*', '--merged', 'HEAD', '--sort=-version:refname']))[0]
  // Everything since the last release, so a PR whose own release failed goes out with the next one.
  const release = !lastTag || changesApp(lines(run('git', ['diff', '--name-only', lastTag, 'HEAD'])))
  if (!release) return { release }

  const merged = JSON.parse(
    run('gh', ['pr', 'list', '--state', 'merged', '--base', 'main', '--limit', '100', '--json', 'number,title,labels,mergeCommit']),
  )
  const commits = new Set(lastTag ? lines(run('git', ['rev-list', `${lastTag}..HEAD`])) : [])
  const prs = merged.filter((pr) => pr.number === trigger || commits.has(pr.mergeCommit?.oid))
  const version = nextVersion(current, prs.flatMap((pr) => pr.labels.map((label) => label.name)))
  const tag = `v${version}`
  const body = releaseBody(prs)

  const earlier = JSON.parse(run('gh', ['release', 'list', '--exclude-drafts', '--limit', '10', '--json', 'tagName'])).map(
    ({ tagName }) => ({ tag: tagName, body: run('gh', ['release', 'view', tagName, '--json', 'body', '--jq', '.body']) }),
  )
  mkdirSync(notesDir, { recursive: true })
  writeFileSync(join(notesDir, 'release.md'), body)
  writeFileSync(join(notesDir, 'app.md'), appNotes([{ tag, body }, ...earlier]))
  return { release, version, tag, prs: prs.map((pr) => pr.number).join(' ') }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = plan(process.argv[2])
  console.log(result)
  const output = Object.entries(result).map(([key, value]) => `${key}=${value}\n`)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output.join(''))
}
