import { describe, expect, it } from 'vitest'
import { acceptImages, imageExtension, imageFromDataUrl, removeImage, type ImageCandidate } from './attachments'

const candidate = (name: string, type: string, size = 100): ImageCandidate => ({ name, type, size })

describe('acceptImages', () => {
  it('accepts PNG, JPEG, GIF and WebP images', () => {
    const { accepted, rejected } = acceptImages([
      candidate('a.png', 'image/png'),
      candidate('b.jpg', 'image/jpeg'),
      candidate('c.gif', 'image/gif'),
      candidate('d.webp', 'image/webp'),
    ])
    expect(accepted.map((c) => c.name)).toEqual(['a.png', 'b.jpg', 'c.gif', 'd.webp'])
    expect(rejected).toEqual([])
  })

  it('turns away files that are not images every Agent can read', () => {
    const { accepted, rejected } = acceptImages([candidate('notes.txt', 'text/plain'), candidate('icon.svg', 'image/svg+xml')])
    expect(accepted).toEqual([])
    expect(rejected).toEqual(['notes.txt is not a PNG, JPEG, GIF or WebP image.', 'icon.svg is not a PNG, JPEG, GIF or WebP image.'])
  })

  it('turns away images over 5 MB', () => {
    const { accepted, rejected } = acceptImages([candidate('huge.png', 'image/png', 5 * 1024 * 1024 + 1), candidate('ok.png', 'image/png', 5 * 1024 * 1024)])
    expect(accepted.map((c) => c.name)).toEqual(['ok.png'])
    expect(rejected).toEqual(['huge.png is over 5 MB.'])
  })
})

describe('imageFromDataUrl', () => {
  it('splits a FileReader data URL into its media type and base64 data', () => {
    expect(imageFromDataUrl('shot.png', 'data:image/png;base64,iVBORw0KGgo=')).toEqual({
      name: 'shot.png',
      mimeType: 'image/png',
      data: 'iVBORw0KGgo=',
    })
  })

  it('names an unnamed pasted image after its type', () => {
    expect(imageFromDataUrl('', 'data:image/jpeg;base64,AAAA')).toMatchObject({ name: 'image.jpg' })
  })

  it('returns null for anything but a base64 image data URL', () => {
    expect(imageFromDataUrl('a.txt', 'data:text/plain;base64,AAAA')).toBeNull()
    expect(imageFromDataUrl('a.png', 'not a data url')).toBeNull()
  })
})

describe('removeImage', () => {
  it('removes one attachment by position, leaving the others in order', () => {
    const images = ['a', 'b', 'c'].map((name) => ({ name, mimeType: 'image/png' as const, data: name }))
    expect(removeImage(images, 1).map((i) => i.name)).toEqual(['a', 'c'])
    expect(removeImage(images, 5)).toBe(images)
  })
})

describe('imageExtension', () => {
  it('maps each accepted media type to its file extension', () => {
    expect((['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const).map(imageExtension)).toEqual(['png', 'jpg', 'gif', 'webp'])
  })
})
