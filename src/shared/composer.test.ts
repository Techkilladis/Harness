import { describe, expect, it } from 'vitest'
import {
  buildSlashMenuEntries,
  extractFileMentions,
  filterSlashEntries,
  findComposerTrigger,
  fuzzyFilterFiles,
  parseLeadingCommand,
  replaceTrigger,
} from './composer'

describe('composer helpers', () => {
  it('detects @file and leading /command triggers at the cursor', () => {
    expect(findComposerTrigger('@src/ap', 7)).toEqual({ kind: 'file', query: 'src/ap', start: 0, end: 7 })
    expect(findComposerTrigger('look at @app', 12)).toEqual({ kind: 'file', query: 'app', start: 8, end: 12 })
    expect(findComposerTrigger('user@example.com', 16)).toBeNull()
    expect(findComposerTrigger('/mod', 4)).toEqual({ kind: 'command', query: 'mod', start: 0, end: 4 })
    expect(findComposerTrigger('  /doc', 6)).toEqual({ kind: 'command', query: 'doc', start: 2, end: 6 })
    expect(findComposerTrigger('open /etc/hosts', 15)).toBeNull()
    expect(findComposerTrigger('/review src/a.ts', 16)).toBeNull()
  })

  it('fuzzy-filters file paths preferring basename prefix matches', () => {
    const files = ['src/main/stage-url.ts', 'src/renderer/components/Stage.tsx', 'docs/architecture.md', 'src/shared/agent.ts']
    expect(fuzzyFilterFiles(files, 'st').slice(0, 2)).toEqual(['src/renderer/components/Stage.tsx', 'src/main/stage-url.ts'])
    expect(fuzzyFilterFiles(files, 'agnt')).toEqual(['src/shared/agent.ts'])
    expect(fuzzyFilterFiles(files, 'zzz')).toEqual([])
    expect(fuzzyFilterFiles(files, '', 2)).toEqual(files.slice(0, 2))
  })

  it('merges Agent commands/skills with mapped, hidden and terminal-only policies', () => {
    const claude = buildSlashMenuEntries('claude', [
      { name: 'review', description: 'Review diff', kind: 'command' },
      { name: 'deploy', description: 'Deploy app', kind: 'skill' },
      { name: 'color', kind: 'command', terminalOnly: true },
      { name: 'doctor', kind: 'command', terminalOnly: true },
      { name: 'custom-term', kind: 'command', terminalOnly: true },
    ])

    expect(claude.find((c) => c.name === 'color')).toBeUndefined()
    expect(claude.find((c) => c.name === 'review')).toMatchObject({ action: 'pass', kind: 'command' })
    expect(claude.find((c) => c.name === 'deploy')).toMatchObject({ action: 'pass', kind: 'skill' })
    expect(claude.find((c) => c.name === 'model')).toMatchObject({ action: 'map', target: 'model' })
    expect(claude.find((c) => c.name === 'doctor')).toMatchObject({ action: 'hint', terminalCommand: 'claude doctor' })
    expect(claude.find((c) => c.name === 'custom-term')).toMatchObject({ action: 'hint', terminalCommand: '/custom-term' })

    const filtered = filterSlashEntries(claude, 'mod')
    expect(filtered[0]?.name).toBe('model')
  })

  it('splits a prompt that opens with a command, and nothing else', () => {
    expect(parseLeadingCommand('/unslop the home page')).toEqual({ name: 'unslop', rest: ' the home page' })
    expect(parseLeadingCommand('/tdd')).toEqual({ name: 'tdd', rest: '' })
    expect(parseLeadingCommand('use /tdd')).toBeNull()
    expect(parseLeadingCommand('/ hello')).toBeNull()
  })

  it('replaces active trigger text and extracts unique @file mentions', () => {
    const trigger = findComposerTrigger('fix @src/a', 10)!
    expect(replaceTrigger('fix @src/a now', trigger, '@src/app.ts ')).toEqual({
      value: 'fix @src/app.ts  now',
      cursor: 16,
    })
    expect(extractFileMentions('check @src/app.ts, @README.md and @src/app.ts!')).toEqual(['src/app.ts', 'README.md'])
  })
})
