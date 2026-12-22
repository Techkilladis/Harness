import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchFrameAddDataId, patchFrameFileDataId } from './frame-patch'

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
