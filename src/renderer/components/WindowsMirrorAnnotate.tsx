import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  resolveGesture,
  type Annotation,
  type FrozenTree,
  type LiveAnnotateSubmission,
  type Point,
  type Rect,
} from '../../shared/annotations'
import type { WindowsElementHit } from '../../shared/uia'

const DRAG_THRESHOLD_PX = 6

interface DraftTarget {
  kind: 'element' | 'region'
  selector: string
  outerHtml?: string
  uiaPath?: string[]
  rect: Rect
  viewport: { width: number; height: number }
}

function computeContainedImageRect(
  containerWidth: number,
  containerHeight: number,
  naturalWidth: number,
  naturalHeight: number,
): Rect {
  if (naturalWidth <= 0 || naturalHeight <= 0 || containerWidth <= 0 || containerHeight <= 0) {
    return { x: 0, y: 0, width: Math.max(0, containerWidth), height: Math.max(0, containerHeight) }
  }
  const scale = Math.min(containerWidth / naturalWidth, containerHeight / naturalHeight)
  const width = naturalWidth * scale
  const height = naturalHeight * scale
  return {
    x: (containerWidth - width) / 2,
    y: (containerHeight - height) / 2,
    width,
    height,
  }
}

export function WindowsMirrorAnnotate(props: {
  snapshot: string | null
  title: string
  targetUrl: string
  pins: readonly Annotation[]
  onElementAt?(nx: number, ny: number): Promise<WindowsElementHit | null>
  onAdd(input: LiveAnnotateSubmission): void
  onPopoverChange(open: boolean): void
}) {
  const { snapshot, title, targetUrl, pins, onElementAt, onAdd, onPopoverChange } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dragStartRef = useRef<Point | null>(null)
  const lookupSeqRef = useRef(0)
  const [dragRect, setDragRect] = useState<Rect | null>(null)
  const [draft, setDraft] = useState<DraftTarget | null>(null)
  const [comment, setComment] = useState('')
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 })
  const [naturalSize, setNaturalSize] = useState({ width: 0, height: 0 })

  const cancelDraft = useCallback(() => {
    lookupSeqRef.current++
    setDraft(null)
    setComment('')
  }, [])

  useEffect(() => {
    setNaturalSize({ width: 0, height: 0 })
  }, [snapshot])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const sync = () => {
      const bounds = el.getBoundingClientRect()
      setContainerSize({ width: bounds.width, height: bounds.height })
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    onPopoverChange(draft !== null)
    if (draft) inputRef.current?.focus()
  }, [draft, onPopoverChange])

  useEffect(
    () => () => {
      lookupSeqRef.current++
      onPopoverChange(false)
    },
    [onPopoverChange],
  )

  useEffect(() => {
    if (!draft) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      cancelDraft()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [draft, cancelDraft])

  const getImageRect = (): { left: number; top: number; containerW: number; containerH: number; rect: Rect } => {
    const bounds = containerRef.current?.getBoundingClientRect()
    const containerW = bounds?.width ?? containerSize.width
    const containerH = bounds?.height ?? containerSize.height
    return {
      left: bounds?.left ?? 0,
      top: bounds?.top ?? 0,
      containerW,
      containerH,
      rect: computeContainedImageRect(containerW, containerH, naturalSize.width, naturalSize.height),
    }
  }

  const localPoint = (event: ReactPointerEvent<HTMLDivElement>): Point => {
    const { left, top, rect } = getImageRect()
    const rawX = event.clientX - (left + rect.x)
    const rawY = event.clientY - (top + rect.y)
    return {
      x: Math.round(Math.min(Math.max(0, rawX), Math.max(0, rect.width))),
      y: Math.round(Math.min(Math.max(0, rawY), Math.max(0, rect.height))),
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
    const { rect: imgRect } = getImageRect()
    const viewport = {
      width: Math.max(1, Math.round(imgRect.width)),
      height: Math.max(1, Math.round(imgRect.height)),
    }
    const emptyTree: FrozenTree = { url: targetUrl, viewport, nodes: [] }
    const moved = Math.hypot(end.x - start.x, end.y - start.y)
    setComment('')
    if (moved >= DRAG_THRESHOLD_PX) {
      const resolved = resolveGesture(emptyTree, { type: 'drag', start, end })
      setDraft({ kind: 'region', selector: resolved.selector, rect: resolved.rect, viewport })
      return
    }
    const seq = ++lookupSeqRef.current
    if (onElementAt && imgRect.width > 0 && imgRect.height > 0) {
      const nx = Math.min(1, Math.max(0, end.x / imgRect.width))
      const ny = Math.min(1, Math.max(0, end.y / imgRect.height))
      void onElementAt(nx, ny)
        .catch(() => null)
        .then((hit) => {
          if (lookupSeqRef.current !== seq) return
          if (hit) {
            setDraft({
              kind: 'element',
              selector: hit.selector,
              outerHtml: hit.outerHtml,
              uiaPath: hit.uiaPath,
              rect: {
                x: Math.round(hit.normalizedRect.x * imgRect.width),
                y: Math.round(hit.normalizedRect.y * imgRect.height),
                width: Math.max(8, Math.round(hit.normalizedRect.width * imgRect.width)),
                height: Math.max(8, Math.round(hit.normalizedRect.height * imgRect.height)),
              },
              viewport,
            })
            return
          }
          const resolved = resolveGesture(emptyTree, { type: 'click', point: end })
          setDraft({ kind: 'region', selector: resolved.selector, rect: resolved.rect, viewport })
        })
      return
    }
    const resolved = resolveGesture(emptyTree, { type: 'click', point: end })
    setDraft({ kind: 'region', selector: resolved.selector, rect: resolved.rect, viewport })
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = comment.trim()
    if (!draft || !trimmed) return
    if (draft.kind === 'element') {
      onAdd({
        kind: 'element',
        selector: draft.selector,
        outerHtml: draft.outerHtml ?? '',
        ...(draft.uiaPath && draft.uiaPath.length > 0 ? { uiaPath: draft.uiaPath } : {}),
        rect: draft.rect,
        url: targetUrl,
        viewport: draft.viewport,
        comment: trimmed,
        snapshot: snapshot ?? '',
      })
    } else {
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
    }
    cancelDraft()
  }

  const imgRect = computeContainedImageRect(
    containerSize.width,
    containerSize.height,
    naturalSize.width,
    naturalSize.height,
  )

  const popoverStyle = draft
    ? {
        left: Math.min(
          Math.max(8, imgRect.x + draft.rect.x),
          Math.max(8, containerSize.width - 280),
        ),
        top:
          imgRect.y + draft.rect.y + draft.rect.height + 148 > containerSize.height
            ? Math.max(8, imgRect.y + draft.rect.y - 140)
            : imgRect.y + draft.rect.y + draft.rect.height + 8,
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
        <img
          className="stage-still win-annotate-image"
          src={snapshot}
          alt={title}
          draggable={false}
          onLoad={(event) => {
            const img = event.currentTarget
            setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
          }}
        />
      ) : (
        <div className="win-annotate-empty">Frozen mirror unavailable — drag to annotate a region</div>
      )}
      <div className="win-annotate-notice" role="status">
        Drag a region or click to annotate · Esc when done
      </div>
      {pins.map((pin) => (
        <div
          key={pin.id}
          className={`annotate-pin win-annotate-pin${pin.status === 'sent' ? ' sent' : ''}`}
          style={{ left: imgRect.x + pin.rect.x, top: imgRect.y + pin.rect.y }}
          title={pin.comment}
        >
          {pin.id}
        </div>
      ))}
      {dragRect && (
        <div
          className="win-annotate-marquee"
          style={{
            left: imgRect.x + dragRect.x,
            top: imgRect.y + dragRect.y,
            width: dragRect.width,
            height: dragRect.height,
          }}
        />
      )}
      {draft && (
        <>
          <div
            className="win-annotate-marquee active"
            style={{
              left: imgRect.x + draft.rect.x,
              top: imgRect.y + draft.rect.y,
              width: draft.rect.width,
              height: draft.rect.height,
            }}
          />
          <form
            className="annotate-popover win-annotate-popover"
            role="dialog"
            aria-label="Add annotation"
            style={popoverStyle}
            onSubmit={handleSubmit}
          >
            <div className="win-annotate-meta">
              {draft.selector}
              {draft.uiaPath && draft.uiaPath.length > 0 && (
                <div className="win-annotate-path">{draft.uiaPath.join(' > ')}</div>
              )}
            </div>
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
