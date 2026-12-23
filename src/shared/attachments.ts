// Image attachments pasted or dropped into the composer (P1.14). Only the image types every Agent's image
// route takes are accepted, and each image must fit Claude's 5 MB per-image limit.
import type { ImageAttachment, ImageMimeType } from './agent'

const IMAGE_TYPES: Record<ImageMimeType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}
const MAX_IMAGE_BYTES = 5 * 1024 * 1024

const isImageType = (type: string): type is ImageMimeType => type in IMAGE_TYPES

/** A pasted or dropped file, before it is read (the slice of a DOM File this needs). */
export interface ImageCandidate {
  name: string
  type: string
  size: number
}

/** Splits pasted or dropped files into the images to attach and a reason for each one turned away. */
export function acceptImages<T extends ImageCandidate>(files: readonly T[]): { accepted: T[]; rejected: string[] } {
  const accepted: T[] = []
  const rejected: string[] = []
  for (const file of files) {
    const name = file.name || 'Pasted file'
    if (!isImageType(file.type)) rejected.push(`${name} is not a PNG, JPEG, GIF or WebP image.`)
    else if (file.size > MAX_IMAGE_BYTES) rejected.push(`${name} is over 5 MB.`)
    else accepted.push(file)
  }
  return { accepted, rejected }
}

/** Turns a FileReader data URL into an attachment; null unless it is a base64 image of an accepted type. */
export function imageFromDataUrl(name: string, dataUrl: string): ImageAttachment | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  const mimeType = match?.[1]
  if (!match || !mimeType || !isImageType(mimeType)) return null
  return { name: name || `image.${imageExtension(mimeType)}`, mimeType, data: match[2]! }
}

export function removeImage(images: readonly ImageAttachment[], index: number): readonly ImageAttachment[] {
  if (index < 0 || index >= images.length) return images
  return images.filter((_, i) => i !== index)
}

export function imageExtension(mimeType: ImageMimeType): string {
  return IMAGE_TYPES[mimeType]
}
