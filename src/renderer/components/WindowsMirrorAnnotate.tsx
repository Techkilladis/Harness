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
export interface MirrorElementCandidate {
  selector: string
  outerHtml: string
  uiaPath?: string[]
  reactPath?: string[]
  source?: string
  normalizedRect: Rect
}

export interface MirrorElementHit extends MirrorElementCandidate {
  ancestors?: MirrorElementCandidate[]
}

const DRAG_THRESHOLD_PX = 6

interface DraftTarget {
  kind: 'element' | 'region'
  selector: string
  outerHtml?: string
  uiaPath?: string[]
  reactPath?: string[]
  source?: string
  rect: Rect
  viewport: { width: number; height: number }
  ancestors?: MirrorElementCandidate[]
  ancestorIndex?: number
}

function candidateRectToImage(normRect: Rect, imgWidth: number, imgHeight: number): Rect {
  return {
    x: Math.round(normRect.x * imgWidth),
    y: Math.round(normRect.y * imgHeight),
    width: Math.max(8, Math.round(normRect.width * imgWidth)),
    height: Math.max(8, Math.round(normRect.height * imgHeight)),
  }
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
  label?: string
  emptyMessage?: string
  onElementAt?(nx: number, ny: number): Promise<MirrorElementHit | null>
  onAdd(input: LiveAnnotateSubmission): void
  onPopoverChange(open: boolean): void
}) {
  const {
    snapshot,
    title,
    targetUrl,
    pins,
    label = 'Windows region annotation overlay',
    emptyMessage = 'Frozen mirror unavailable — drag to annotate a region',
    onElementAt,
    onAdd,
    onPopoverChange,
  } = props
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

  const getImageRect = useCallback((): { left: number; top: number; containerW: number; containerH: number; rect: Rect } => {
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
  }, [containerSize.width, containerSize.height, naturalSize.width, naturalSize.height])

  useEffect(() => {
    if (!draft || draft.kind !== 'element' || !draft.ancestors || draft.ancestors.length < 2) return
    const onWheel = (event: WheelEvent) => {
      if (!event.altKey) return
      event.preventDefault()
      event.stopPropagation()
      const { rect: imgRect } = getImageRect()
      setDraft((prev) => {
        if (!prev || prev.kind !== 'element' || !prev.ancestors || prev.ancestors.length < 2) return prev
        const cur = prev.ancestorIndex ?? prev.ancestors.length - 1
        const next = event.deltaY < 0 ? Math.max(0, cur - 1) : Math.min(prev.ancestors.length - 1, cur + 1)
        if (next === cur) return prev
        const candidate = prev.ancestors[next]
        if (!candidate) return prev
        return {
          ...prev,
          selector: candidate.selector,
          outerHtml: candidate.outerHtml,
          uiaPath: candidate.uiaPath,
          reactPath: candidate.reactPath,
          source: candidate.source,
          rect: candidateRectToImage(candidate.normalizedRect, imgRect.width, imgRect.height),
          ancestorIndex: next,
        }
      })
    }
    window.addEventListener('wheel', onWheel, { capture: true, passive: false })
    return () => window.removeEventListener('wheel', onWheel, true)
  }, [draft, getImageRect])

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
    const toRegionDraft = (
      gesture: { type: 'drag'; start: Point; end: Point } | { type: 'click'; point: Point },
    ): DraftTarget => {
      const resolved = resolveGesture(emptyTree, gesture)
      return { kind: 'region', selector: resolved.selector, rect: resolved.rect, viewport }
    }
    const moved = Math.hypot(end.x - start.x, end.y - start.y)
    setComment('')
    if (moved >= DRAG_THRESHOLD_PX) {
      setDraft(toRegionDraft({ type: 'drag', start, end }))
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
            const ancestors = hit.ancestors && hit.ancestors.length > 0 ? hit.ancestors : undefined
            setDraft({
              kind: 'element',
              selector: hit.selector,
              outerHtml: hit.outerHtml,
              uiaPath: hit.uiaPath,
              reactPath: hit.reactPath,
              source: hit.source,
              rect: candidateRectToImage(hit.normalizedRect, imgRect.width, imgRect.height),
              viewport,
              ...(ancestors ? { ancestors, ancestorIndex: ancestors.length - 1 } : {}),
            })
            return
          }
          setDraft(toRegionDraft({ type: 'click', point: end }))
        })
      return
    }
    setDraft(toRegionDraft({ type: 'click', point: end }))
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    const trimmed = comment.trim()
    if (!draft || !trimmed) return
    const base = {
      selector: draft.selector,
      rect: draft.rect,
      url: targetUrl,
      viewport: draft.viewport,
      comment: trimmed,
      snapshot: snapshot ?? '',
    }
    if (draft.kind === 'element') {
      onAdd({
        ...base,
        kind: 'element',
        outerHtml: draft.outerHtml ?? '',
        ...(draft.uiaPath && draft.uiaPath.length > 0 ? { uiaPath: draft.uiaPath } : {}),
        ...(draft.reactPath && draft.reactPath.length > 0 ? { reactPath: draft.reactPath } : {}),
        ...(draft.source ? { source: draft.source } : {}),
      })
    } else {
      onAdd({
        ...base,
        kind: 'region',
        elements: [],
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
      aria-label={label}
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
        <div className="win-annotate-empty">{emptyMessage}</div>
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
              {draft.reactPath && draft.reactPath.length > 0 && (
                <div className="win-annotate-path">{draft.reactPath.join(' > ')}</div>
              )}
              {draft.source && <div className="win-annotate-path">{draft.source}</div>}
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
