import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listProjectFiles } from './project-files'

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-files-'))
  writeFileSync(join(dir, '.gitignore'), 'ignored.log\nbuild/\n')
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'build'), { recursive: true })
  writeFileSync(join(dir, 'src', 'app.ts'), 'export {}\n')
  writeFileSync(join(dir, 'README.md'), '# demo\n')
  writeFileSync(join(dir, 'ignored.log'), 'noise\n')
  writeFileSync(join(dir, 'build', 'out.js'), 'noise\n')
  return dir
}

describe('listProjectFiles', () => {
  it('lists files respecting .gitignore in a non-git folder', async () => {
    const dir = makeProject()
    try {
      const files = await listProjectFiles(dir)
      expect(files).toContain('README.md')
      expect(files).toContain('src/app.ts')
      expect(files).not.toContain('ignored.log')
      expect(files).not.toContain('build/out.js')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('lists files respecting .gitignore in a git repo', async () => {
    const dir = makeProject()
    try {
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
      const files = await listProjectFiles(dir)
      expect(files).toContain('README.md')
      expect(files).toContain('src/app.ts')
      expect(files).not.toContain('ignored.log')
      expect(files).not.toContain('build/out.js')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
