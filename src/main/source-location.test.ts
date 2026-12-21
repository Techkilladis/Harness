import { describe, expect, it } from 'vitest'
import {
  decodeSourceMap,
  extractSourceMappingUrl,
  formatSourceLocation,
  parseDebugStack,
  resolveDataUrlSourceMap,
  resolveRawReactSource,
  type SourceMapV3,
} from './source-location'

describe('parseDebugStack', () => {
  it('picks the first user frame from a React 19 _debugStack skipping React internals', () => {
    const stack = [
      'Error: react-stack-top-frame',
      '    at exports.jsxDEV (http://127.0.0.1:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=123:247:30)',
      '    at SaveButton (http://127.0.0.1:5173/src/App.tsx?t=99:14:9)',
      '    at Object.react_stack_bottom_frame (http://127.0.0.1:5173/node_modules/.vite/deps/react-dom_client.js?v=123:18509:20)',
    ].join('\n')

    expect(parseDebugStack(stack)).toEqual({
      file: 'http://127.0.0.1:5173/src/App.tsx?t=99',
      line: 14,
      column: 9,
    })
  })

  it('handles bare stack frames without a function name', () => {
    const stack = [
      'Error: react-stack-top-frame',
      '    at http://127.0.0.1:4173/assets/app.js:3:12',
    ].join('\n')

    expect(parseDebugStack(stack)).toEqual({
      file: 'http://127.0.0.1:4173/assets/app.js',
      line: 3,
      column: 12,
    })
  })

  it('returns null when only internal or anonymous frames exist', () => {
    const stack = [
      'Error: react-stack-top-frame',
      '    at jsxDEV (http://127.0.0.1:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js:10:5)',
      '    at <anonymous>:1:1',
    ].join('\n')

    expect(parseDebugStack(stack)).toBeNull()
  })
})

describe('decodeSourceMap', () => {
  // Mappings generated for:
  // line 1: empty
  // line 2: genCol 0 -> src 0, line 10 (0-based 9), col 0  ("AASA")
  // line 2: genCol 4 -> src 0, line 10 (delta 0), col 6    ("IAAM")
  // line 3: genCol 2 -> src 0, line 42 (delta +32), col 4  ("EAgCF")
  const sampleMap: SourceMapV3 = {
    sourceRoot: '',
    sources: ['src/App.tsx'],
    mappings: ';AASA,IAAM;EAgCF',
  }

  it('maps 1-based generated line/column back to original source file:line:column', () => {
    expect(decodeSourceMap(sampleMap, 2, 1)).toEqual({ file: 'src/App.tsx', line: 10, column: 1 })
    expect(decodeSourceMap(sampleMap, 2, 6)).toEqual({ file: 'src/App.tsx', line: 10, column: 7 })
    expect(decodeSourceMap(sampleMap, 3, 5)).toEqual({ file: 'src/App.tsx', line: 42, column: 5 })
  })

  it('returns null when the generated line has no mappings', () => {
    expect(decodeSourceMap(sampleMap, 1, 1)).toBeNull()
    expect(decodeSourceMap(sampleMap, 99, 1)).toBeNull()
  })
})

describe('extractSourceMappingUrl and resolveDataUrlSourceMap', () => {
  it('extracts the last sourceMappingURL comment', () => {
    const code = 'console.log(1)\n//# sourceMappingURL=app.js.map\n'
    expect(extractSourceMappingUrl(code)).toBe('app.js.map')
  })

  it('decodes base64 data URL source maps', () => {
    const map: SourceMapV3 = { sources: ['src/Card.tsx'], mappings: ';AAAA' }
    const dataUrl = `data:application/json;charset=utf-8;base64,${Buffer.from(JSON.stringify(map)).toString('base64')}`
    expect(resolveDataUrlSourceMap(dataUrl)).toEqual(map)
  })
})

describe('formatSourceLocation', () => {
  it('normalizes same-origin URLs, query strings, and file:// URLs', () => {
    expect(formatSourceLocation('http://127.0.0.1:5173/src/App.tsx?t=123', 42, 'http://127.0.0.1:5173/')).toBe('src/App.tsx:42')
    expect(formatSourceLocation('file:///C:/repo/src/Button.tsx', 18)).toBe('C:/repo/src/Button.tsx:18')
    expect(formatSourceLocation('src/Card.tsx', 7)).toBe('src/Card.tsx:7')
  })
})

describe('resolveRawReactSource', () => {
  it('resolves React 18 _debugSource directly', async () => {
    const result = await resolveRawReactSource(
      { debugSource: { fileName: 'C:\\proj\\src\\Button.tsx', lineNumber: 27 } },
      'http://127.0.0.1:5173/',
      async () => null,
    )
    expect(result).toBe('C:/proj/src/Button.tsx:27')
  })

  it('resolves React 19 _debugStack through a fetched source map', async () => {
    // gen line 2, col 0 -> src 0 ('../src/Counter.tsx'), original line 15 (0-based 14), col 4 (0-based 4)
    const map: SourceMapV3 = { sources: ['../src/Counter.tsx'], mappings: ';AAcI' }
    const raw = {
      debugStack: [
        'Error: react-stack-top-frame',
        '    at Counter (http://127.0.0.1:5173/assets/bundle.js:2:1)',
      ].join('\n'),
    }
    const result = await resolveRawReactSource(raw, 'http://127.0.0.1:5173/', async (url) => {
      expect(url).toBe('http://127.0.0.1:5173/assets/bundle.js')
      return map
    })
    expect(result).toBe('src/Counter.tsx:15')
  })

  it('falls back to the formatted stack frame when no source map is available', async () => {
    const raw = {
      debugStack: [
        'Error: react-stack-top-frame',
        '    at App (http://127.0.0.1:5173/src/App.tsx?t=1:19:5)',
      ].join('\n'),
    }
    const result = await resolveRawReactSource(raw, 'http://127.0.0.1:5173/', async () => null)
    expect(result).toBe('src/App.tsx:19')
  })

  it('skips an internal-only _debugStack and uses a later user frame in concatenated stacks', async () => {
    const raw = {
      debugStack: [
        'Error: react-stack-top-frame',
        '    at jsxDEV (http://127.0.0.1:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js:10:5)',
        'Error: react-stack-top-frame',
        '    at Card (http://127.0.0.1:5173/src/Card.tsx?t=2:33:7)',
      ].join('\n'),
    }
    const result = await resolveRawReactSource(raw, 'http://127.0.0.1:5173/', async () => null)
    expect(result).toBe('src/Card.tsx:33')
  })

  it('returns null when neither _debugStack nor _debugSource yields a user frame', async () => {
    expect(await resolveRawReactSource({}, 'http://127.0.0.1:5173/', async () => null)).toBeNull()
  })
})
