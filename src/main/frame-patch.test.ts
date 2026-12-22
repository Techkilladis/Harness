import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  patchFrameAddDataId,
  patchFrameDelete,
  patchFrameFileDataId,
  patchFrameFileDelete,
  patchFrameFileRestore,
  patchFrameFileStyle,
  patchFrameFileText,
  patchFrameRestore,
  patchFrameStyle,
  patchFrameText,
} from './frame-patch'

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

describe('patchFrameStyle (golden files)', () => {
  it('adds style attribute and missing data-id in one byte-preserving patch', () => {
    const input = readFileSync(join(fixturesDir, 'style-add.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'style-add.golden.html'), 'utf8')
    const result = patchFrameStyle(input, {
      selector: 'main.card > h1.title',
      newDataId: 'title-1',
      property: 'color',
      value: 'var(--canvas-accent)',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'title-1',
      property: 'color',
      previousValue: null,
      value: 'var(--canvas-accent)',
    })
  })

  it('updates an existing CSS property inside style attribute without disturbing sibling declarations', () => {
    const input = readFileSync(join(fixturesDir, 'style-update.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'style-update.golden.html'), 'utf8')
    const result = patchFrameStyle(input, {
      selector: '[data-id="btn-1"]',
      dataId: 'btn-1',
      property: 'color',
      value: 'var(--canvas-accent)',
    })
    expect(result).toEqual({
      status: 'patched',
      html: golden,
      dataId: 'btn-1',
      property: 'color',
      previousValue: '#111111',
      value: 'var(--canvas-accent)',
    })
  })

  it('appends background-color without touching color, and removes property cleanly when value is null', () => {
    const start = '<body><div data-id="d1" style="color: #111111">Box</div></body>'
    const added = patchFrameStyle(start, {
      selector: '[data-id="d1"]',
      dataId: 'd1',
      property: 'background-color',
      value: '#2563eb',
    })
    expect(added).toEqual({
      status: 'patched',
      html: '<body><div data-id="d1" style="color: #111111; background-color: #2563eb">Box</div></body>',
      dataId: 'd1',
      property: 'background-color',
      previousValue: null,
      value: '#2563eb',
    })

    if (added.status === 'patched') {
      const reverted = patchFrameStyle(added.html, {
        selector: '[data-id="d1"]',
        dataId: 'd1',
        property: 'background-color',
        value: null,
      })
      expect(reverted).toEqual({
        status: 'patched',
        html: start,
        dataId: 'd1',
        property: 'background-color',
        previousValue: '#2563eb',
        value: null,
      })
    }
  })

  it('removes the entire style attribute when reverting the only property', () => {
    const styled = '<body><p data-id="p1" style="color: #ff0000">Hi</p></body>'
    const reverted = patchFrameStyle(styled, {
      selector: '[data-id="p1"]',
      dataId: 'p1',
      property: 'color',
      value: null,
    })
    expect(reverted).toEqual({
      status: 'patched',
      html: '<body><p data-id="p1">Hi</p></body>',
      dataId: 'p1',
      property: 'color',
      previousValue: '#ff0000',
      value: null,
    })
  })

  it('returns unchanged when value matches and data-id already exists', () => {
    const input = '<body><p data-id="p1" style="color: var(--canvas-fg)">Hi</p></body>'
    expect(
      patchFrameStyle(input, {
        selector: '[data-id="p1"]',
        dataId: 'p1',
        property: 'color',
        value: 'var(--canvas-fg)',
      }),
    ).toEqual({
      status: 'unchanged',
      html: input,
      dataId: 'p1',
      property: 'color',
      previousValue: 'var(--canvas-fg)',
      value: 'var(--canvas-fg)',
    })
  })

  it('refuses duplicate data-id and reports missing elements', () => {
    const dup = '<body><p data-id="d">A</p><p data-id="d">B</p></body>'
    const dupRes = patchFrameStyle(dup, { selector: '[data-id="d"]', dataId: 'd', property: 'color', value: '#000' })
    expect(dupRes.status).toBe('error')
    if (dupRes.status === 'error') expect(dupRes.reason).toBe('duplicate')

    const missRes = patchFrameStyle('<body><p>A</p></body>', {
      selector: '[data-id="gone"]',
      dataId: 'gone',
      property: 'color',
      value: '#000',
    })
    expect(missRes.status).toBe('error')
    if (missRes.status === 'error') expect(missRes.reason).toBe('missing')
  })

  it('re-reads and patches style on disk inside design/ only', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-patch-style-'))
    try {
      mkdirSync(join(dir, 'design'), { recursive: true })
      const framePath = join(dir, 'design', 'home.html')
      writeFileSync(framePath, '<body><h1 id="t">Hi</h1></body>\n', 'utf8')
      const res = patchFrameFileStyle(dir, 'design/home.html', {
        selector: 'h1#t',
        newDataId: 't1',
        property: 'background-color',
        value: 'var(--canvas-bg)',
      })
      expect(res).toEqual({
        status: 'patched',
        dataId: 't1',
        property: 'background-color',
        previousValue: null,
        value: 'var(--canvas-bg)',
      })
      expect(readFileSync(framePath, 'utf8')).toBe('<body><h1 id="t" data-id="t1" style="background-color: var(--canvas-bg)">Hi</h1></body>\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('patchFrameDelete & patchFrameRestore (golden files)', () => {
  it('deletes an element leaving all other bytes identical, and restores byte-for-byte', () => {
    const input = readFileSync(join(fixturesDir, 'delete-basic.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'delete-basic.golden.html'), 'utf8')
    const deleted = patchFrameDelete(input, { selector: '[data-id="gone"]', dataId: 'gone' })
    expect(deleted.status).toBe('patched')
    if (deleted.status !== 'patched') return
    expect(deleted.html).toBe(golden)
    expect(deleted.dataId).toBe('gone')
    expect(deleted.deletedHtml).toBe('<button data-id="gone">Delete me</button>')

    const restored = patchFrameRestore(deleted.html, { offset: deleted.offset, html: deleted.deletedHtml })
    expect(restored).toEqual({ status: 'patched', html: input })
  })

  it('deletes a nested element subtree cleanly', () => {
    const input = readFileSync(join(fixturesDir, 'delete-nested.input.html'), 'utf8')
    const golden = readFileSync(join(fixturesDir, 'delete-nested.golden.html'), 'utf8')
    const deleted = patchFrameDelete(input, { selector: '[data-id="card"]', dataId: 'card' })
    expect(deleted.status).toBe('patched')
    if (deleted.status !== 'patched') return
    expect(deleted.html).toBe(golden)
    expect(patchFrameRestore(deleted.html, { offset: deleted.offset, html: deleted.deletedHtml })).toEqual({
      status: 'patched',
      html: input,
    })
  })

  it('deletes a self-closing void element cleanly', () => {
    const input = '<body><input data-id="email" type="email" /><span>ok</span></body>'
    const deleted = patchFrameDelete(input, { selector: '[data-id="email"]', dataId: 'email' })
    expect(deleted.status).toBe('patched')
    if (deleted.status !== 'patched') return
    expect(deleted.html).toBe('<body><span>ok</span></body>')
    expect(deleted.deletedHtml).toBe('<input data-id="email" type="email" />')
  })

  it('refuses duplicate data-id and reports missing element on delete', () => {
    const dup = '<body><p data-id="d">A</p><p data-id="d">B</p></body>'
    const dupRes = patchFrameDelete(dup, { selector: '[data-id="d"]', dataId: 'd' })
    expect(dupRes.status).toBe('error')
    if (dupRes.status === 'error') expect(dupRes.reason).toBe('duplicate')

    const missRes = patchFrameDelete('<body><p>A</p></body>', { selector: '[data-id="gone"]', dataId: 'gone' })
    expect(missRes.status).toBe('error')
    if (missRes.status === 'error') expect(missRes.reason).toBe('missing')
  })

  it('reports missing when restoring past EOF', () => {
    const res = patchFrameRestore('<body></body>', { offset: 999, html: '<p>x</p>' })
    expect(res.status).toBe('error')
    if (res.status === 'error') expect(res.reason).toBe('missing')
  })

  it('refuses restore when target.html or target.dataId collides with an existing data-id', () => {
    const current = '<body><p data-id="el-1">Existing</p></body>'
    const resHtml = patchFrameRestore(current, { offset: 6, html: '<div><span data-id="el-1">Old</span></div>' })
    expect(resHtml.status).toBe('error')
    if (resHtml.status === 'error') expect(resHtml.reason).toBe('duplicate')

    const resDataId = patchFrameRestore(current, { offset: 6, html: '<p>Old</p>', dataId: 'el-1' })
    expect(resDataId.status).toBe('error')
    if (resDataId.status === 'error') expect(resDataId.reason).toBe('duplicate')
  })

  it('deletes and restores on disk inside design/', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-patch-del-'))
    try {
      mkdirSync(join(dir, 'design'), { recursive: true })
      const framePath = join(dir, 'design', 'home.html')
      const original = '<body><p data-id="a">A</p><p data-id="b">B</p></body>\n'
      writeFileSync(framePath, original, 'utf8')

      const del = patchFrameFileDelete(dir, 'design/home.html', { selector: '[data-id="a"]', dataId: 'a' })
      expect(del.status).toBe('patched')
      if (del.status !== 'patched') return
      expect(readFileSync(framePath, 'utf8')).toBe('<body><p data-id="b">B</p></body>\n')

      const res = patchFrameFileRestore(dir, 'design/home.html', { offset: del.offset, html: del.html, dataId: del.dataId })
      expect(res).toEqual({ status: 'patched', dataId: 'a' })
      expect(readFileSync(framePath, 'utf8')).toBe(original)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
