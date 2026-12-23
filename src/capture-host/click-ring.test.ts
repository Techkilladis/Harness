import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { drawClickRingOnPng, parsePngDimensions } from './click-ring'

describe('drawClickRingOnPng', () => {
  const redSquare = new Uint8Array(readFileSync('test/fixtures/images/red-square.png'))

  it('parses width and height from a PNG IHDR chunk', () => {
    const dims = parsePngDimensions(redSquare)
    expect(dims).not.toBeNull()
    expect(dims!.width).toBeGreaterThan(0)
    expect(dims!.height).toBeGreaterThan(0)
  })

  it('draws a click ring deterministically onto a PNG buffer without breaking its header', () => {
    const dims = parsePngDimensions(redSquare)!
    const ring = {
      x: dims.width / 2,
      y: dims.height / 2,
      viewportWidth: dims.width,
      viewportHeight: dims.height,
    }
    const first = drawClickRingOnPng(redSquare, ring)
    const second = drawClickRingOnPng(redSquare, ring)

    // Still a valid PNG with the same dimensions
    expect(first.slice(0, 8)).toEqual(redSquare.slice(0, 8))
    expect(parsePngDimensions(first)).toEqual(dims)
    // Deterministic output
    expect(first).toEqual(second)
    // Actually modified the image bytes to include the ring
    expect(Buffer.compare(Buffer.from(first), Buffer.from(redSquare))).not.toBe(0)
  })

  it('returns original bytes unchanged for non-PNG input', () => {
    const bogus = new Uint8Array([1, 2, 3, 4, 5])
    expect(drawClickRingOnPng(bogus, { x: 10, y: 10 })).toBe(bogus)
  })
})
