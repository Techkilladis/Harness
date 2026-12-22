import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchFrameAddDataId, patchFrameFileDataId, patchFrameFileText, patchFrameText } from './frame-patch'

const fixturesDir = resolve('src/main/__fixtures__/frame-patch')

describe('patchFrameAddDataId (golden files)', () => {
  it('inserts data-id into the target opening tag leaving all other bytes identical', () => {
    const input = readFileSync(join(fixturesDir, 'basic.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'basic.golden.html'), 'utf8')
    const result = patchFrameAddDataId(input, {
      selector: 'main.hero > a.cta',
      newDataId: 'cta-1',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'cta-1',
    })
  })

  it('inserts data-id before self-closing /> on void tags while preserving surrounding bytes', () => {
    const input = readFileSync(join(fixturesDir, 'void-and-nth.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'void-and-nth.golden.html'), 'utf8')
    const result = patchFrameAddDataId(input, {
      selector: 'div.card > input',
      newDataId: 'email-1',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'email-1',
    })
  })

  it('matches :nth-of-type selectors and preserves CRLF line endings byte-for-byte', () => {
    const input = '<!doctype html>\r\n<body>\r\n  <div class="card">\r\n    <button>One</button>\r\n    <button>Two</button>\r\n  </div>\r\n</body>\r\n'
    const expected = '<!doctype html>\r\n<body>\r\n  <div class="card">\r\n    <button>One</button>\r\n    <button data-id="btn-2">Two</button>\r\n  </div>\r\n</body>\r\n'
    const result = patchFrameAddDataId(input, {
      selector: 'div.card > button:nth-of-type(2)',
      newDataId: 'btn-2',
    })
    expect(result).toEqual({ status: 'patched', html: expected, dataId: 'btn-2' })
  })

  it('ignores fake tags inside HTML comments and script blocks', () => {
    const input = '<body><!-- <button class="fake">x</button> --><script>const s = "<button class=\\"fake\\">y</button>"</script><button class="fake">Real</button></body>'
    const result = patchFrameAddDataId(input, {
      selector: 'button.fake',
      newDataId: 'real-1',
    })
    expect(result).toEqual({
      status: 'patched',
      html: '<body><!-- <button class="fake">x</button> --><script>const s = "<button class=\\"fake\\">y</button>"</script><button class="fake" data-id="real-1">Real</button></body>',
      dataId: 'real-1',
    })
  })

  it('returns unchanged when the element already has a unique data-id', () => {
    const input = '<body><button data-id="existing-1">Save</button></body>'
    expect(patchFrameAddDataId(input, { selector: '[data-id="existing-1"]', dataId: 'existing-1' })).toEqual({
      status: 'unchanged',
      html: input,
      dataId: 'existing-1',
    })
  })

  it('handles escaped quotes inside [data-id="..."] selectors produced by JSON.stringify', () => {
    const input = "<body><button data-id='say \"hi\"'>Save</button></body>"
    expect(patchFrameAddDataId(input, { selector: '[data-id="say \\"hi\\""]' })).toEqual({
      status: 'unchanged',
      html: input,
      dataId: 'say "hi"',
    })
  })

  it('refuses duplicate data-id values already present in the document', () => {
    const dupInput = '<body><button data-id="dup">A</button><button data-id="dup">B</button></body>'
    const res1 = patchFrameAddDataId(dupInput, { selector: '[data-id="dup"]', dataId: 'dup' })
    expect(res1.status).toBe('error')
    if (res1.status === 'error') expect(res1.reason).toBe('duplicate')

    const collisionInput = '<body><span data-id="taken">A</span><button class="cta">B</button></body>'
    const res2 = patchFrameAddDataId(collisionInput, { selector: 'button.cta', newDataId: 'taken' })
    expect(res2.status).toBe('error')
    if (res2.status === 'error') expect(res2.reason).toBe('duplicate')
  })

  it('reports missing elements without modifying the document', () => {
    const input = '<body><div class="hero"><h1>Hi</h1></div></body>'
    const result = patchFrameAddDataId(input, { selector: 'button.missing', newDataId: 'm-1' })
    expect(result.status).toBe('error')
    if (result.status === 'error') expect(result.reason).toBe('missing')
  })

  it('recovers cleanly on badly formed HTML (unclosed tags)', () => {
    const input = '<body><div><p>unclosed<button id="go">Go</button></body>'
    const result = patchFrameAddDataId(input, { selector: 'button#go', newDataId: 'go-1' })
    expect(result).toEqual({
      status: 'patched',
      html: '<body><div><p>unclosed<button id="go" data-id="go-1">Go</button></body>',
      dataId: 'go-1',
    })
  })

  it('patches a frame file on disk inside design/ and refuses paths outside design/', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-patch-'))
    try {
      mkdirSync(join(dir, 'design'), { recursive: true })
      const framePath = join(dir, 'design', 'home.html')
      writeFileSync(framePath, '<body><h1 id="title">Hi</h1></body>\n', 'utf8')

      const ok = patchFrameFileDataId(dir, 'design/home.html', {
        selector: 'h1#title',
        newDataId: 'el-title',
      })
      expect(ok).toEqual({ status: 'patched', dataId: 'el-title' })
      expect(readFileSync(framePath, 'utf8')).toBe('<body><h1 id="title" data-id="el-title">Hi</h1></body>\n')

      const outside = patchFrameFileDataId(dir, '../escape.html', {
        selector: 'h1#title',
        newDataId: 'el-title',
      })
      expect(outside.status).toBe('error')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('patchFrameText (golden files)', () => {
  it('replaces text and inserts missing data-id in one patch while preserving surrounding whitespace bytes', () => {
    const input = readFileSync(join(fixturesDir, 'text-basic.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'text-basic.golden.html'), 'utf8')
    const result = patchFrameText(input, {
      selector: 'main.card > h1.title',
      newDataId: 'title-1',
      text: 'Welcome back',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'title-1',
      previousText: 'Sign in',
      text: 'Welcome back',
    })
  })

  it('patches badly formed HTML (unclosed tags) and escapes HTML special characters in text', () => {
    const input = readFileSync(join(fixturesDir, 'text-malformed.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'text-malformed.golden.html'), 'utf8')
    const result = patchFrameText(input, {
      selector: 'h2#sub',
      newDataId: 'sub-1',
      text: 'New & improved <title>',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'sub-1',
      previousText: 'Old heading',
      text: 'New & improved <title>',
    })
  })

  it('replaces only the first direct text node on mixed-content elements', () => {
    const input = readFileSync(join(fixturesDir, 'text-mixed.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'text-mixed.golden.html'), 'utf8')
    const result = patchFrameText(input, {
      selector: '[data-id="lead"]',
      dataId: 'lead',
      text: 'Goodbye',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'lead',
      previousText: 'Hello',
      text: 'Goodbye',
    })
  })

  it('preserves CRLF line endings and decodes existing HTML entities in previousText', () => {
    const input = '<!doctype html>\r\n<body>\r\n  <button data-id="b1">Save &amp; close</button>\r\n</body>\r\n'
    const result = patchFrameText(input, {
      selector: '[data-id="b1"]',
      dataId: 'b1',
      text: 'Save now',
    })
    expect(result).toEqual({
      status: 'patched',
      html: '<!doctype html>\r\n<body>\r\n  <button data-id="b1">Save now</button>\r\n</body>\r\n',
      dataId: 'b1',
      previousText: 'Save & close',
      text: 'Save now',
    })
  })

  it('returns unchanged when text matches decoded content and element already has a unique data-id', () => {
    const input = '<body><button data-id="b1">Save &amp; exit</button></body>'
    expect(
      patchFrameText(input, {
        selector: '[data-id="b1"]',
        dataId: 'b1',
        text: 'Save & exit',
      }),
    ).toEqual({
      status: 'unchanged',
      html: input,
      dataId: 'b1',
      previousText: 'Save & exit',
      text: 'Save & exit',
    })
  })

  it('refuses duplicate data-id and reports missing or void/no-text elements', () => {
    const dup = '<body><p data-id="d">One</p><p data-id="d">Two</p></body>'
    const dupRes = patchFrameText(dup, { selector: '[data-id="d"]', dataId: 'd', text: 'New' })
    expect(dupRes.status).toBe('error')
    if (dupRes.status === 'error') expect(dupRes.reason).toBe('duplicate')

    const missing = '<body><p>Only</p></body>'
    const missRes = patchFrameText(missing, { selector: '[data-id="gone"]', dataId: 'gone', text: 'New' })
    expect(missRes.status).toBe('error')
    if (missRes.status === 'error') expect(missRes.reason).toBe('missing')

    const voidEl = '<body><input data-id="email" type="email" /></body>'
    const voidRes = patchFrameText(voidEl, { selector: '[data-id="email"]', dataId: 'email', text: 'hi' })
    expect(voidRes.status).toBe('error')
    if (voidRes.status === 'error') expect(voidRes.reason).toBe('no-text')
  })

  it('allows setting text on an empty non-void element', () => {
    const input = '<body><p data-id="empty"></p></body>'
    expect(patchFrameText(input, { selector: '[data-id="empty"]', dataId: 'empty', text: 'Filled' })).toEqual({
      status: 'patched',
      html: '<body><p data-id="empty">Filled</p></body>',
      dataId: 'empty',
      previousText: '',
      text: 'Filled',
    })
  })

  it('handles out-of-range numeric entities without throwing and treats bare < as literal text', () => {
    const entityInput = '<body><p data-id="e1">Bad &#99999999; ref</p></body>'
    const entityRes = patchFrameText(entityInput, { selector: '[data-id="e1"]', dataId: 'e1', text: 'Fixed' })
    expect(entityRes).toEqual({
      status: 'patched',
      html: '<body><p data-id="e1">Fixed</p></body>',
      dataId: 'e1',
      previousText: 'Bad &#99999999; ref',
      text: 'Fixed',
    })

    const bareLtInput = '<body><p data-id="lt">a < b</p></body>'
    const bareLtRes = patchFrameText(bareLtInput, { selector: '[data-id="lt"]', dataId: 'lt', text: 'x <= y' })
    expect(bareLtRes).toEqual({
      status: 'patched',
      html: '<body><p data-id="lt">x &lt;= y</p></body>',
      dataId: 'lt',
      previousText: 'a < b',
      text: 'x <= y',
    })
  })

  it('re-reads the frame file before patching and refuses paths outside design/', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-patch-text-'))
    try {
      mkdirSync(join(dir, 'design'), { recursive: true })
      const framePath = join(dir, 'design', 'home.html')
      writeFileSync(framePath, '<body><h1 id="title">Old</h1></body>\n', 'utf8')

      const ok = patchFrameFileText(dir, 'design/home.html', {
        selector: 'h1#title',
        newDataId: 'el-title',
        text: 'New',
      })
      expect(ok).toEqual({ status: 'patched', dataId: 'el-title', previousText: 'Old', text: 'New' })
      expect(readFileSync(framePath, 'utf8')).toBe('<body><h1 id="title" data-id="el-title">New</h1></body>\n')

      // Simulate Agent editing the file externally to remove the element.
      writeFileSync(framePath, '<body><p>Replaced</p></body>\n', 'utf8')
      const gone = patchFrameFileText(dir, 'design/home.html', {
        selector: '[data-id="el-title"]',
        dataId: 'el-title',
        text: 'Undo',
      })
      expect(gone.status).toBe('error')
      if (gone.status === 'error') expect(gone.reason).toBe('missing')

      const outside = patchFrameFileText(dir, '../escape.html', {
        selector: 'h1#title',
        text: 'Nope',
      })
      expect(outside.status).toBe('error')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
