import { useState } from 'react'
import type { QueuedPrompt } from '../../shared/prompt-queue'

/** Prompts sent during a turn, pending until it ends; each can be edited or cancelled until it goes out. */
export function QueuedPrompts({
  queue,
  held,
  onEdit,
  onCancel,
}: {
  queue: readonly QueuedPrompt[]
  /** The last turn failed: pending prompts wait for a turn to succeed. */
  held: boolean
  onEdit(id: string, text: string): void
  onCancel(id: string): void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')

  function save(id: string) {
    onEdit(id, editingText)
    setEditingId(null)
  }

  return (
    <ol className="queued-prompts" aria-label="Pending prompts">
      {held && <li className="queued-prompts-held">Held because the last turn failed. They go out after the next turn succeeds.</li>}
      {queue.map((prompt) => (
        <li key={prompt.id} className="queued-prompt">
          {editingId === prompt.id ? (
            <form
              className="queued-prompt-edit"
              onSubmit={(event) => {
                event.preventDefault()
                save(prompt.id)
              }}
            >
              <textarea
                aria-label="Edit pending prompt"
                value={editingText}
                rows={2}
                autoFocus
                onChange={(event) => setEditingText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    save(prompt.id)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    setEditingId(null)
                  }
                }}
              />
              <button type="submit" className="ghost">
                Save
              </button>
            </form>
          ) : (
            <>
              <span className="queued-prompt-label">{held ? 'Held' : 'Pending'}</span>
              <span className="queued-prompt-text">
                {prompt.text}
                {prompt.images?.length ? (
                  <span className="queued-prompt-images">
                    {prompt.images.length === 1 ? '1 image' : `${prompt.images.length} images`}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                className="ghost"
                aria-label={`Edit pending prompt: ${prompt.text}`}
                onClick={() => {
                  setEditingId(prompt.id)
                  setEditingText(prompt.text)
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="ghost"
                aria-label={`Cancel pending prompt: ${prompt.text}`}
                onClick={() => onCancel(prompt.id)}
              >
                Cancel
              </button>
            </>
          )}
        </li>
      ))}
    </ol>
  )
}
