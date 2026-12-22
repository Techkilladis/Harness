import { Minus, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { DEFAULT_FRAME_HEIGHT, frameUrl, type CanvasBridgeMessage, type CanvasFrame } from '../../shared/canvas'

const MIN_ZOOM = 0.15
const MAX_ZOOM = 3
const ZOOM_STEP = 1.15
const MIN_FRAME_HEIGHT = 40
const MAX_FRAME_HEIGHT = 20000

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(3))))
}

interface CanvasProps {
  folder: string | null
}

/** Pan/zoom board displaying `<project>/design/*.html` as sandboxed iframes (opaque origin, scripts on). */
export function Canvas({ folder }: CanvasProps) {
  const [frames, setFrames] = useState<CanvasFrame[]>([])
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [pointerFiles, setPointerFiles] = useState<string[]>([])
  const [view, setView] = useState({ zoom: 0.5, pan: { x: 40, y: 40 } })
  const boardRef = useRef<HTMLDivElement>(null)
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map())
  const dragRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null)
  const [panning, setPanning] = useState(false)

  useEffect(() => {
    setFrames([])
    setHeights({})
    setPointerFiles([])
    if (!folder) return
    let active = true
    void window.harness.canvas.open(folder).then((result) => {
      if (!active) return
      setFrames(result.frames)
      setPointerFiles(result.instructionFiles)
    })
    const unsubscribe = window.harness.canvas.onChanged((nextFrames) => {
      if (!active) return
      setFrames(nextFrames)
    })
    return () => {
      active = false
      unsubscribe()
      window.harness.canvas.close()
    }
  }, [folder])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== 'null') return
      const data = event.data as Partial<CanvasBridgeMessage> | null
      if (!data || data.type !== 'harness:frame-size' || typeof data.frame !== 'string' || typeof data.height !== 'number') {
        return
      }
      if (!Number.isFinite(data.height)) return
      const sourceIframe = iframeRefs.current.get(data.frame)
      if (!sourceIframe || sourceIframe.contentWindow !== event.source) return
      const nextHeight = Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.ceil(data.height)))
      setHeights((prev) => (prev[data.frame!] === nextHeight ? prev : { ...prev, [data.frame!]: nextHeight }))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  useEffect(() => {
    const board = boardRef.current
    if (!board) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey && event.deltaY === 0) return
      event.preventDefault()
      const rect = board.getBoundingClientRect()
      const cursorX = event.clientX - rect.left
      const cursorY = event.clientY - rect.top
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
      setView((prev) => {
        const nextZoom = clampZoom(prev.zoom * factor)
        const ratio = nextZoom / prev.zoom
        return {
          zoom: nextZoom,
          pan: {
            x: cursorX - (cursorX - prev.pan.x) * ratio,
            y: cursorY - (cursorY - prev.pan.y) * ratio,
          },
        }
      })
    }
    board.addEventListener('wheel', onWheel, { passive: false })
    return () => board.removeEventListener('wheel', onWheel)
  }, [])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('.canvas-frame, .canvas-controls, .canvas-banner')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startY: event.clientY, panX: view.pan.x, panY: view.pan.y }
    setPanning(true)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag) return
    setView((prev) => ({
      ...prev,
      pan: {
        x: drag.panX + (event.clientX - drag.startX),
        y: drag.panY + (event.clientY - drag.startY),
      },
    }))
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    dragRef.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function resetView() {
    setView({ zoom: 1, pan: { x: 40, y: 40 } })
  }

  async function addPointerLines() {
    if (!folder || pointerFiles.length === 0) return
    await window.harness.canvas.addPointers(folder, pointerFiles)
    setPointerFiles([])
  }

  return (
    <div
      ref={boardRef}
      className={`canvas-board${panning ? ' panning' : ''}`}
      role="region"
      aria-label="Design Canvas"
      data-zoom={view.zoom}
      data-pan-x={Math.round(view.pan.x)}
      data-pan-y={Math.round(view.pan.y)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {pointerFiles.length > 0 && (
        <div className="canvas-banner" role="status">
          <span>
            Add a pointer line for <code>design/README.md</code> to {pointerFiles.join(', ')}?
          </span>
          <div className="canvas-banner-actions">
            <button type="button" className="canvas-banner-btn primary" onClick={() => void addPointerLines()}>
              Add pointer
            </button>
            <button type="button" className="canvas-banner-btn" onClick={() => setPointerFiles([])}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {frames.length === 0 ? (
        <p className="canvas-empty">
          No HTML frames in <code>design/</code> yet.
          <br />
          Add a <code>.html</code> file there or ask an Agent to create one.
        </p>
      ) : (
        <div
          className="canvas-surface"
          style={{ transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})` }}
        >
          {frames.map((frame) => {
            const height = heights[frame.name] ?? DEFAULT_FRAME_HEIGHT
            return (
              <div
                key={frame.name}
                className="canvas-frame"
                data-frame-name={frame.name}
                data-frame-width={frame.width}
                data-frame-height={height}
                style={{ left: frame.x, top: frame.y, width: frame.width }}
              >
                <div className="canvas-frame-header">
                  <span className="canvas-frame-title">{frame.name}</span>
                  <span className="canvas-frame-meta">{frame.width}px</span>
                </div>
                <iframe
                  ref={(el) => {
                    if (el) iframeRefs.current.set(frame.name, el)
                    else iframeRefs.current.delete(frame.name)
                  }}
                  className="canvas-frame-iframe"
                  title={frame.name}
                  sandbox="allow-scripts"
                  src={frameUrl(frame.name, frame.version)}
                  style={{ width: frame.width, height }}
                />
              </div>
            )
          })}
        </div>
      )}

      <div className="canvas-controls" role="toolbar" aria-label="Canvas zoom controls">
        <button
          type="button"
          className="icon-button"
          aria-label="Zoom out"
          onClick={() => setView((prev) => ({ ...prev, zoom: clampZoom(prev.zoom / ZOOM_STEP) }))}
        >
          <Minus aria-hidden="true" />
        </button>
        <button
          type="button"
          className="canvas-zoom-readout"
          aria-label="Reset zoom"
          title="Reset to 100%"
          onClick={resetView}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Zoom in"
          onClick={() => setView((prev) => ({ ...prev, zoom: clampZoom(prev.zoom * ZOOM_STEP) }))}
        >
          <Plus aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Reset view"
          title="Reset pan and zoom"
          onClick={resetView}
        >
          <RotateCcw aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
