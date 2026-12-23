// Dependency-free PNG click-ring annotator for Recording keyframes (P3.3).
// Decodes standard 8-bit RGB/RGBA non-interlaced PNGs, blends a high-contrast click ring, and re-encodes.
import { deflateSync, inflateSync } from 'node:zlib'
import type { ClickRing } from '../shared/recording'

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

function crc32(type: Uint8Array, data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < type.length; i++) c = CRC_TABLE[(c ^ type[i]!) & 0xff]! ^ (c >>> 8)
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function makeChunk(typeStr: string, data: Uint8Array): Uint8Array {
  const type = new TextEncoder().encode(typeStr)
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length, false)
  out.set(type, 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(type, data), false)
  return out
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return false
  return true
}

/** Reads pixel dimensions from a PNG IHDR chunk, or null if not a valid PNG header. */
export function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (!isPng(bytes)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  if (width === 0 || height === 0) return null
  return { width, height }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function unfilter(raw: Uint8Array, width: number, height: number, bpp: number): Uint8Array | null {
  const stride = width * bpp
  if (raw.length < height * (stride + 1)) return null
  const out = new Uint8Array(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!
    const srcStart = y * (stride + 1) + 1
    const dstStart = y * stride
    const prevStart = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const byte = raw[srcStart + x]!
      const a = x >= bpp ? out[dstStart + x - bpp]! : 0
      const b = y > 0 ? out[prevStart + x]! : 0
      const c = y > 0 && x >= bpp ? out[prevStart + x - bpp]! : 0
      let value = byte
      if (filter === 1) value = (byte + a) & 0xff
      else if (filter === 2) value = (byte + b) & 0xff
      else if (filter === 3) value = (byte + ((a + b) >>> 1)) & 0xff
      else if (filter === 4) value = (byte + paeth(a, b, c)) & 0xff
      else if (filter !== 0) return null
      out[dstStart + x] = value
    }
  }
  return out
}

function blendPixel(
  pixels: Uint8Array,
  idx: number,
  bpp: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
): void {
  const a = Math.max(0, Math.min(1, alpha))
  if (a <= 0) return
  pixels[idx] = Math.round(pixels[idx]! * (1 - a) + r * a)
  pixels[idx + 1] = Math.round(pixels[idx + 1]! * (1 - a) + g * a)
  pixels[idx + 2] = Math.round(pixels[idx + 2]! * (1 - a) + b * a)
  if (bpp === 4) pixels[idx + 3] = Math.max(pixels[idx + 3]!, Math.round(255 * a))
}

/**
 * Draws a crisp click ring (red ring with subtle white outer halo) onto a PNG buffer.
 * Returns the original bytes unchanged for unsupported PNG formats or invalid input.
 */
export function drawClickRingOnPng(pngBytes: Uint8Array, ring: ClickRing): Uint8Array {
  if (!isPng(pngBytes)) return pngBytes
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength)
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idatParts: Uint8Array[] = []

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(
      pngBytes[offset + 4]!,
      pngBytes[offset + 5]!,
      pngBytes[offset + 6]!,
      pngBytes[offset + 7]!,
    )
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > pngBytes.length) return pngBytes
    if (type === 'IHDR') {
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      bitDepth = pngBytes[dataStart + 8]!
      colorType = pngBytes[dataStart + 9]!
      interlace = pngBytes[dataStart + 12]!
    } else if (type === 'IDAT') {
      idatParts.push(pngBytes.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (width === 0 || height === 0 || bitDepth !== 8 || interlace !== 0) return pngBytes
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0
  if (bpp === 0 || idatParts.length === 0) return pngBytes

  let totalIdat = 0
  for (const part of idatParts) totalIdat += part.length
  const compressed = new Uint8Array(totalIdat)
  let writePos = 0
  for (const part of idatParts) {
    compressed.set(part, writePos)
    writePos += part.length
  }

  let inflated: Uint8Array
  try {
    inflated = new Uint8Array(inflateSync(compressed))
  } catch {
    return pngBytes
  }
  const pixels = unfilter(inflated, width, height, bpp)
  if (!pixels) return pngBytes

  const scaleX = ring.viewportWidth && ring.viewportWidth > 0 ? width / ring.viewportWidth : 1
  const scaleY = ring.viewportHeight && ring.viewportHeight > 0 ? height / ring.viewportHeight : 1
  const cx = Math.max(0, Math.min(width - 1, ring.x * scaleX))
  const cy = Math.max(0, Math.min(height - 1, ring.y * scaleY))

  const baseRadius = Math.max(8, Math.min(24, Math.round(Math.min(width, height) * 0.025)))
  const strokeWidth = Math.max(2, Math.round(baseRadius * 0.22))
  const haloWidth = strokeWidth + 2
  const bound = Math.ceil(baseRadius + haloWidth + 2)
  const x0 = Math.max(0, Math.floor(cx - bound))
  const x1 = Math.min(width - 1, Math.ceil(cx + bound))
  const y0 = Math.max(0, Math.floor(cy - bound))
  const y1 = Math.min(height - 1, Math.ceil(cy + bound))
  const stride = width * bpp

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dist = Math.hypot(x - cx, y - cy)
      const delta = Math.abs(dist - baseRadius)
      if (delta <= haloWidth / 2 + 1) {
        const idx = y * stride + x * bpp
        if (delta <= strokeWidth / 2 + 0.5) {
          const edge = Math.max(0, Math.min(1, strokeWidth / 2 + 0.5 - delta))
          blendPixel(pixels, idx, bpp, 239, 68, 68, 0.92 * edge)
        } else {
          const haloEdge = Math.max(0, Math.min(1, haloWidth / 2 + 1 - delta))
          blendPixel(pixels, idx, bpp, 255, 255, 255, 0.65 * haloEdge)
        }
      }
    }
  }

  // Re-encode with filter type 0 (None).
  const raw = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, width, false)
  ihdrView.setUint32(4, height, false)
  ihdr[8] = 8
  ihdr[9] = colorType
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const ihdrChunk = makeChunk('IHDR', ihdr)
  const idatChunk = makeChunk('IDAT', new Uint8Array(deflateSync(raw)))
  const iendChunk = makeChunk('IEND', new Uint8Array(0))
  const out = new Uint8Array(PNG_SIG.length + ihdrChunk.length + idatChunk.length + iendChunk.length)
  let pos = 0
  out.set(PNG_SIG, pos)
  pos += PNG_SIG.length
  out.set(ihdrChunk, pos)
  pos += ihdrChunk.length
  out.set(idatChunk, pos)
  pos += idatChunk.length
  out.set(iendChunk, pos)
  return out
}
