import { describe, expect, it } from 'vitest'
import { appNotes, changesApp, nextVersion, releaseBody } from './release-plan.mjs'

describe('changesApp', () => {
  it('ignores docs, tests, prototypes and CI', () => {
    expect(
      changesApp(['docs/adr/0001.md', 'README.md', 'src/main/updater.test.ts', 'e2e/x.spec.ts', 'prototypes/a.html', '.github/workflows/ci.yml']),
    ).toBe(false)
  })

  it('counts source, dependencies, packaging and bundled binaries', () => {
    for (const file of ['src/main/index.ts', 'package.json', 'electron-builder.yml', 'scripts/fetch-binaries.mjs', 'sidecars/uia/HarnessUia.cs']) {
      expect(changesApp(['SPEC.md', file])).toBe(true)
    }
  })
})

describe('nextVersion', () => {
  it('bumps the patch unless a label asks for more', () => {
    expect(nextVersion('0.1.9', [])).toBe('0.1.10')
    expect(nextVersion('0.1.9', ['bug', 'minor'])).toBe('0.2.0')
    expect(nextVersion('0.1.9', ['minor', 'major'])).toBe('1.0.0')
  })

  it('refuses anything but X.Y.Z', () => {
    expect(() => nextVersion('1.0.0-beta', [])).toThrow('Not an X.Y.Z version')
  })
})

describe('notes', () => {
  it('lists PR titles as plain text', () => {
    expect(releaseBody([{ number: 7, title: 'fix: keep <b> & `x` as text' }])).toBe('- fix: keep \\<b\\> & \\`x\\` as text (#7)')
  })

  it('gives each release the heading the app splits on', () => {
    expect(appNotes([{ tag: 'v0.1.2', body: '- Two' }, { tag: 'v0.1.1', body: '- One\n' }])).toBe('## v0.1.2\n\n- Two\n\n## v0.1.1\n\n- One\n')
  })
})
