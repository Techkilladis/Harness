import type { ImageAttachment } from '../../shared/agent'

export const imageSrc = (image: ImageAttachment) => `data:${image.mimeType};base64,${image.data}`

/** Images attached in the composer, each with a remove button, and why any pasted or dropped file was turned away. */
export function AttachmentChips({
  images,
  error,
  onRemove,
}: {
  images: readonly ImageAttachment[]
  error: string | null
  onRemove(index: number): void
}) {
  return (
    <>
      {images.length > 0 && (
        <ul className="attachment-chips" aria-label="Attached images">
          {images.map((image, index) => (
            <li key={index} className="attachment-chip">
              <img src={imageSrc(image)} alt="" />
              <span className="attachment-name">{image.name}</span>
              <button type="button" className="ghost attachment-remove" aria-label={`Remove ${image.name}`} onClick={() => onRemove(index)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="attachment-error" role="status">
          {error}
        </div>
      )}
    </>
  )
}
