import type { ImageAttachment } from '../shared/agent'
import type { Annotation } from '../shared/annotations'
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

    ctx.fillStyle = 'rgba(248, 81, 73, 0.14)'
    ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = '#f85149'
    ctx.lineWidth = Math.max(2, 2 * scale)
    ctx.strokeRect(x, y, w, h)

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
