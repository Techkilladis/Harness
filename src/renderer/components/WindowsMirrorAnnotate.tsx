import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import {
  resolveGesture,
  type Annotation,
  type FrozenTree,
  type LiveAnnotateSubmission,
  type Point,
  type Rect,
} from '../../shared/annotations'

const DRAG_THRESHOLD_PX = 6

interface DraftTarget {
  selector: string
  rect: Rect
  viewport: { width: number; height: number }
}

export function WindowsMirrorAnnotate(props: {
  snapshot: string | null
  title: string
  targetUrl: string
  pins: readonly Annotation[]
  onAdd(input: LiveAnnotateSubmission): void
  onPopoverChange(open: boolean): void
}) {
  const { snapshot, title, targetUrl, pins, onAdd, onPopoverChange } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dragStartRef = useRef<Point | null>(null)
  const [dragRect, setDragRect] = useState<Rect | null>(null)
  const [draft, setDraft] = useState<DraftTarget | null>(null)
  const [comment, setComment] = useState('')

  useEffect(() => {
    onPopoverChange(draft !== null)
    if (draft) inputRef.current?.focus()
  }, [draft, onPopoverChange])

  useEffect(() => () => onPopoverChange(false), [onPopoverChange])

  useEffect(() => {
    if (!draft) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setDraft(null)
      setComment('')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [draft])

  const localPoint = (event: ReactPointerEvent<HTMLDivElement>): Point => {
    const bounds = containerRef.current?.getBoundingClientRect()
    return {
      x: Math.round(event.clientX - (bounds?.left ?? 0)),
      y: Math.round(event.clientY - (bounds?.top ?? 0)),
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || draft) return
    if ((event.target as Element).closest('.win-annotate-popover')) return
    const start = localPoint(event)
    dragStartRef.current = start
    setDragRect({ x: start.x, y: start.y, width: 0, height: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    const curr = localPoint(event)
    setDragRect({
      x: Math.min(start.x, curr.x),
      y: Math.min(start.y, curr.y),
      width: Math.abs(curr.x - start.x),
      height: Math.abs(curr.y - start.y),
    })
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current
    if (!start) return
    dragStartRef.current = null
    setDragRect(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const end = localPoint(event)
    const bounds = containerRef.current?.getBoundingClientRect()
    const viewport = {
      width: Math.max(1, Math.round(bounds?.width ?? 0)),
      height: Math.max(1, Math.round(bounds?.height ?? 0)),
    }
    const emptyTree: FrozenTree = { url: targetUrl, viewport, nodes: [] }
    const moved = Math.hypot(end.x - start.x, end.y - start.y)
    const resolved =
      moved >= DRAG_THRESHOLD_PX
        ? resolveGesture(emptyTree, { type: 'drag', start, end })
        : resolveGesture(emptyTree, { type: 'click', point: end })
    setComment('')
    setDraft({ selector: resolved.selector, rect: resolved.rect, viewport })
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = comment.trim()
    if (!draft || !trimmed) return
    onAdd({
      kind: 'region',
      selector: draft.selector,
      rect: draft.rect,
      elements: [],
      url: targetUrl,
      viewport: draft.viewport,
      comment: trimmed,
      snapshot: snapshot ?? '',
    })
    setDraft(null)
    setComment('')
  }

  const cancelDraft = () => {
    setDraft(null)
    setComment('')
  }

  const popoverStyle = draft
    ? {
        left: Math.min(Math.max(8, draft.rect.x), Math.max(8, draft.viewport.width - 276)),
        top:
          draft.rect.y + draft.rect.height + 148 > draft.viewport.height
            ? Math.max(8, draft.rect.y - 140)
            : draft.rect.y + draft.rect.height + 8,
      }
    : undefined

  return (
    <div
      ref={containerRef}
      className="win-annotate-layer"
      aria-label="Windows region annotation overlay"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      {snapshot ? (
        <img className="stage-still win-annotate-image" src={snapshot} alt={title} draggable={false} />
      ) : (
        <div className="win-annotate-empty">Frozen mirror unavailable — drag to annotate a region</div>
      )}
      <div className="win-annotate-notice" role="status">
        Drag a region or click to annotate · Esc when done
      </div>
      {pins.map((pin) => (
        <div
          key={pin.id}
          className={`win-annotate-pin${pin.status === 'sent' ? ' sent' : ''}`}
          style={{ left: pin.rect.x, top: pin.rect.y }}
          title={pin.comment}
        >
          #{pin.id}
        </div>
      ))}
      {dragRect && (
        <div
          className="win-annotate-marquee"
          style={{ left: dragRect.x, top: dragRect.y, width: dragRect.width, height: dragRect.height }}
        />
      )}
      {draft && (
        <>
          <div
            className="win-annotate-marquee active"
            style={{ left: draft.rect.x, top: draft.rect.y, width: draft.rect.width, height: draft.rect.height }}
          />
          <form className="win-annotate-popover" style={popoverStyle} onSubmit={handleSubmit}>
            <div className="win-annotate-meta">{draft.selector}</div>
            <textarea
              ref={inputRef}
              aria-label="Annotation comment"
              placeholder="What should change here?"
              rows={2}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  handleSubmit(event)
                }
              }}
            />
            <div className="win-annotate-actions">
              <button type="button" className="win-annotate-btn" onClick={cancelDraft}>
                Cancel
              </button>
              <button type="submit" className="win-annotate-btn primary" disabled={!comment.trim()}>
                Add
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  )
}
