import { describe, expect, it } from 'vitest'
import {
  addCheck,
  editCheck,
  emptySavedChecks,
  normalizeCheckFields,
  normalizeSavedChecks,
  removeCheck,
  suggestChecks,
} from './checks'

describe('Check suggestions', () => {
  it('suggests Checks from matching package.json scripts in declared order', () => {
    const suggestions = suggestChecks({
      scripts: {
        dev: 'vite',
        build: 'tsc -b',
        start: 'vite preview',
        test: 'vitest',
        'test:e2e': 'playwright test',
        lint: 'eslint .',
        'check:types': 'tsc --noEmit',
        'check-deps': 'madge',
        check: 'custom-check',
        typecheck: 'tsc',
        'type-check': 'vue-tsc',
        other: 'echo hi',
        number: 1,
      },
    })
    expect(suggestions.map((check) => check.name)).toEqual([
      'build',
      'test',
      'lint',
      'check:types',
      'check-deps',
      'check',
      'typecheck',
      'type-check',
    ])
    expect(suggestions.every((check) => check.command === `npm run ${check.name}`)).toBe(true)
    expect(suggestions.map((check) => check.id)).toEqual(suggestions.map((check) => `script:${check.name}`))
  })

  it('returns no suggestions for invalid package.json or missing scripts', () => {
    expect(suggestChecks(null)).toEqual([])
    expect(suggestChecks({})).toEqual([])
    expect(suggestChecks({ scripts: [] })).toEqual([])
    expect(suggestChecks({ scripts: { test: 1 } })).toEqual([])
  })
})

describe('saved Checks', () => {
  it('starts empty, unconfirmed and with auto-run off', () => {
    expect(emptySavedChecks()).toEqual({ confirmed: false, checks: [], autoRun: false })
  })

  it('normalises missing or corrupt saved data', () => {
    expect(normalizeSavedChecks(null)).toEqual(emptySavedChecks())
    expect(normalizeSavedChecks('nope')).toEqual(emptySavedChecks())
    expect(
      normalizeSavedChecks({
        confirmed: true,
        autoRun: true,
        checks: [
          { id: 'script:test', name: ' test ', command: ' npm run test ' },
          { id: 'script:test', name: 'dupe', command: 'npm run dupe' },
          { id: '', name: 'bad', command: 'x' },
          { id: 'c2', name: '', command: 'x' },
          { id: 'c3', name: 'x', command: '   ' },
          null,
          'nope',
        ],
      }),
    ).toEqual({
      confirmed: true,
      autoRun: true,
      checks: [{ id: 'script:test', name: 'test', command: 'npm run test' }],
    })
  })

  it('adds, edits and removes Checks with validation and stable ids', () => {
    const base = [{ id: 'script:test', name: 'test', command: 'npm run test' }]
    expect(addCheck(base, { id: 'custom:1', name: 'Unit', command: 'npm run unit' })).toEqual([
      ...base,
      { id: 'custom:1', name: 'Unit', command: 'npm run unit' },
    ])
    expect(base).toHaveLength(1)
    expect(addCheck(base, { id: 'custom:2', name: '  ', command: 'npm run x' })).toEqual(base)
    expect(addCheck(base, { id: 'custom:2', name: 'X', command: '' })).toEqual(base)

    expect(editCheck(base, 'script:test', { name: 'Tests', command: 'npm test' })).toEqual([
      { id: 'script:test', name: 'Tests', command: 'npm test' },
    ])
    expect(editCheck(base, 'script:test', { name: 'Tests', command: '   ' })).toEqual(base)
    expect(editCheck(base, 'missing', { name: 'X', command: 'node x.js' })).toEqual(base)

    expect(removeCheck(base, 'script:test')).toEqual([])
    expect(removeCheck(base, 'missing')).toEqual(base)
  })

  it('trims Check fields and rejects empty values', () => {
    expect(normalizeCheckFields('  Unit tests  ', '  npm test  ')).toEqual({
      name: 'Unit tests',
      command: 'npm test',
    })
    expect(normalizeCheckFields('', 'npm test')).toBeNull()
    expect(normalizeCheckFields('Unit tests', '  ')).toBeNull()
  })
})
