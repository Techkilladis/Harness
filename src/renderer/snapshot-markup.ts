import type { ImageAttachment } from '../shared/agent'
import type { Annotation, Rect, ViewportSize } from '../shared/annotations'
import { imageFromDataUrl } from '../shared/attachments'

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to decode Stage snapshot.'))
    img.src = src
  })
}

/** Draws highlight rectangles and numbered pin badges onto a frozen Stage Snapshot. */
export async function markupSnapshot(
  snapshotUrl: string,
  annotations: readonly Annotation[],
  name = 'snapshot.png',
): Promise<ImageAttachment | null> {
  const img = await loadImage(snapshotUrl)
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0)

  const ref = annotations[0]
  const scaleX = ref && ref.viewport.width > 0 ? canvas.width / ref.viewport.width : 1
  const scaleY = ref && ref.viewport.height > 0 ? canvas.height / ref.viewport.height : 1
  const scale = Math.max(scaleX, scaleY, 1)

  for (const annotation of annotations) {
    const x = annotation.rect.x * scaleX
    const y = annotation.rect.y * scaleY
    const w = annotation.rect.width * scaleX
    const h = annotation.rect.height * scaleY

    if (annotation.kind !== 'point') {
      ctx.fillStyle = 'rgba(248, 81, 73, 0.14)'
      ctx.fillRect(x, y, w, h)
      ctx.strokeStyle = '#f85149'
      ctx.lineWidth = Math.max(2, 2 * scale)
      ctx.strokeRect(x, y, w, h)
    }

    const radius = Math.max(11, 11 * scale)
    const cx = Math.min(Math.max(radius + 2, x), canvas.width - radius - 2)
    const cy = Math.min(Math.max(radius + 2, y), canvas.height - radius - 2)
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = '#0a0a0a'
    ctx.fill()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = Math.max(2, 1.5 * scale)
    ctx.stroke()

    ctx.fillStyle = '#fff'
    ctx.font = `600 ${Math.round(12 * scale)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(annotation.id), cx, cy + 0.5)
  }

  return imageFromDataUrl(name, canvas.toDataURL('image/png'))
}

/** Crops a small region (with a slight padding margin) from a Stage Snapshot. */
export async function cropRegion(
  snapshotUrl: string,
  rect: Rect,
  viewport: ViewportSize,
  name: string,
): Promise<ImageAttachment | null> {
  const img = await loadImage(snapshotUrl)
  const scaleX = viewport.width > 0 ? img.naturalWidth / viewport.width : 1
  const scaleY = viewport.height > 0 ? img.naturalHeight / viewport.height : 1
  const pad = Math.round(8 * Math.max(scaleX, scaleY, 1))
  const sx = Math.max(0, Math.floor(rect.x * scaleX) - pad)
  const sy = Math.max(0, Math.floor(rect.y * scaleY) - pad)
  const sw = Math.min(img.naturalWidth - sx, Math.ceil(rect.width * scaleX) + pad * 2)
  const sh = Math.min(img.naturalHeight - sy, Math.ceil(rect.height * scaleY) + pad * 2)
  if (sw <= 0 || sh <= 0) return null
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
  return imageFromDataUrl(name, canvas.toDataURL('image/png'))
}
