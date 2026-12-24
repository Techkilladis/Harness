import { describe, expect, it } from 'vitest'
import {
  addCheck,
  editCheck,
  emptySavedChecks,
  formatCheckSummary,
  normalizeCheckFields,
  normalizeSavedChecks,
  parseCheckResult,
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

describe('Check output parsing', () => {
  it('parses Vitest passed summaries and ignores failure lines on a passing run', () => {
    const output = ' Test Files  1 passed (1)\n      Tests  41 passed (41)\n   Start at  12:00\n\nFAIL old'
    expect(parseCheckResult(output, 0)).toEqual({
      status: 'passed',
      exitCode: 0,
      passed: 41,
      failed: 0,
      total: 41,
      failingNames: [],
    })
  })

  it('parses ANSI-coloured Vitest failures and dedupes failing names', () => {
    const output = [
      '\u001b[2m      Tests \u001b[22m \u001b[31m2 failed\u001b[39m | \u001b[32m41 passed\u001b[39m \u001b[2m(43)\u001b[22m',
      ' FAIL  src/math.test.ts > add > adds numbers',
      ' FAIL  src/math.test.ts > add > adds numbers',
      ' FAIL  src/math.test.ts > subtract > subtracts numbers',
    ].join('\n')
    const parsed = parseCheckResult(output, 1)
    expect(parsed.status).toBe('failed')
    expect(parsed.passed).toBe(41)
    expect(parsed.failed).toBe(2)
    expect(parsed.total).toBe(43)
    expect(parsed.failingNames).toEqual(['add > adds numbers', 'subtract > subtracts numbers'])
  })

  it('parses multi-line and spaced Vitest summaries', () => {
    expect(parseCheckResult(['Tests', '   2 failed', '   41 passed (43)'].join('\n'), 1)).toMatchObject({
      passed: 41,
      failed: 2,
      total: 43,
    })
    expect(parseCheckResult('      Tests   3   passed   ( 3 )', 0)).toMatchObject({
      passed: 3,
      failed: 0,
      total: 3,
    })
  })

  it('parses Jest summaries and extracts Jest failure names', () => {
    const output = [
      'Test Suites: 1 failed, 1 passed, 2 total',
      'Tests:       2 failed, 41 passed, 43 total',
      'Snapshots:   0 total',
      '  ● math › adds numbers',
      '  ● Console',
      '  ● math › subtracts numbers',
    ].join('\n')
    expect(parseCheckResult(output, 1)).toEqual({
      status: 'failed',
      exitCode: 1,
      passed: 41,
      failed: 2,
      total: 43,
      failingNames: ['math › adds numbers', 'math › subtracts numbers'],
    })
    expect(parseCheckResult('Tests:       1 failed, 1 total', 1)).toMatchObject({
      passed: 0,
      failed: 1,
      total: 1,
    })
  })

  it('extracts names from verbose failing lines without durations', () => {
    const parsed = parseCheckResult('Tests  1 failed | 2 passed (3)\n × adds numbers 3ms', 1)
    expect(parsed.failingNames).toEqual(['adds numbers'])
  })

  it('caps deduped failing names at ten', () => {
    const lines = Array.from({ length: 12 }, (_, i) => ` FAIL  src/a.test.ts > suite > test ${i + 1}`)
    lines.push(' FAIL  src/a.test.ts > suite > test 1')
    const parsed = parseCheckResult(lines.join('\n'), 1)
    expect(parsed.failingNames).toHaveLength(10)
    expect(parsed.failingNames[0]).toBe('suite > test 1')
    expect(parsed.failingNames[9]).toBe('suite > test 10')
  })

  it('reports only status and exit code when no summary is recognised', () => {
    expect(parseCheckResult('something broke\n', 2)).toEqual({
      status: 'failed',
      exitCode: 2,
      failingNames: [],
    })
    expect(parseCheckResult('ok\n', 0)).toEqual({ status: 'passed', exitCode: 0, failingNames: [] })
  })
})

describe('formatCheckSummary', () => {
  it('formats configured Check names with counts, fallback, exit codes and cancellation', () => {
    expect(formatCheckSummary('Tests', { status: 'passed', exitCode: 0, passed: 41, failed: 0 })).toBe(
      'Tests: 41 passed',
    )
    expect(formatCheckSummary('Tests', { status: 'failed', exitCode: 1, passed: 41, failed: 2 })).toBe(
      'Tests: 41 passed, 2 failed',
    )
    expect(formatCheckSummary('Build', { status: 'passed', exitCode: 0 })).toBe('Build: passed')
    expect(formatCheckSummary('Build', { status: 'failed', exitCode: 2 })).toBe('Build: failed (exit 2)')
    expect(formatCheckSummary('Build', { status: 'failed', exitCode: null })).toBe('Build: failed')
    expect(formatCheckSummary('Tests', { status: 'cancelled', exitCode: null })).toBe('Tests: cancelled')
  })
})
