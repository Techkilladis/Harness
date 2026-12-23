import { describe, expect, it } from 'vitest'
import { suggestWebRunCommands, toggleAutoStartId, emptySavedRunCommands, normalizeSavedRunCommands } from './run-commands'

describe('suggestWebRunCommands', () => {
  it('suggests web and service scripts from package.json', () => {
    const pkg = {
      name: 'demo-app',
      scripts: {
        dev: 'vite',
        build: 'tsc && vite build',
        test: 'vitest run',
        lint: 'eslint .',
        preview: 'vite preview',
        api: 'node server.js',
        start: 'node dist/index.js',
      },
    }

    const suggestions = suggestWebRunCommands(pkg)

    expect(suggestions).toEqual([
      { id: 'web:dev', name: 'dev', command: 'npm run dev', kind: 'web' },
      { id: 'web:preview', name: 'preview', command: 'npm run preview', kind: 'web' },
      { id: 'service:api', name: 'api', command: 'npm run api', kind: 'service' },
      { id: 'web:start', name: 'start', command: 'npm run start', kind: 'web' },
    ])
  })

  it('ignores non-server scripts and malformed package.json values', () => {
    expect(suggestWebRunCommands(null)).toEqual([])
    expect(suggestWebRunCommands({ scripts: { test: 'vitest', typecheck: 'tsc --noEmit' } })).toEqual([])
    expect(suggestWebRunCommands({ scripts: { dev: 123 as unknown as string } })).toEqual([])
  })

  it('detects web scripts by runner command even with custom script names', () => {
    const suggestions = suggestWebRunCommands({
      scripts: {
        frontend: 'vite --port 4000',
        docs: 'astro dev',
        backend: 'node api.mjs',
      },
    })
    expect(suggestions).toEqual([
      { id: 'web:frontend', name: 'frontend', command: 'npm run frontend', kind: 'web' },
      { id: 'web:docs', name: 'docs', command: 'npm run docs', kind: 'web' },
      { id: 'service:backend', name: 'backend', command: 'npm run backend', kind: 'service' },
    ])
  })
})

describe('toggleAutoStartId', () => {
  it('adds and removes command ids without duplicates', () => {
    expect(toggleAutoStartId([], 'web:dev', true)).toEqual(['web:dev'])
    expect(toggleAutoStartId(['web:dev'], 'web:dev', true)).toEqual(['web:dev'])
    expect(toggleAutoStartId(['web:dev', 'service:api'], 'web:dev', false)).toEqual(['service:api'])
  })

  it('creates empty unconfirmed saved state', () => {
    expect(emptySavedRunCommands()).toEqual({
      confirmed: false,
      commands: [],
      autoStartIds: [],
      activeTargetId: null,
      windowsTarget: null,
      androidTarget: null,
      autoRestart: false,
    })
  })

  it('normalizes autoRestart defaulting to false and preserving true', () => {
    expect(normalizeSavedRunCommands({}).autoRestart).toBe(false)
    expect(normalizeSavedRunCommands({ autoRestart: false }).autoRestart).toBe(false)
    expect(normalizeSavedRunCommands({ autoRestart: true }).autoRestart).toBe(true)
    expect(normalizeSavedRunCommands(null).autoRestart).toBe(false)
  })
})
