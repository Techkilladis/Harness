import { Ellipsis, Minus, Plus, RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from 'react'
import {
  reconcileCanvasPin,
  reconcileCanvasPins,
  resolveGesture,
  type FrozenTree,
  type OverlayAnnotationPayload,
  type Point,
  type Rect,
  type ResolvedTarget,
  type TreeNode,
} from '../../shared/annotations'
import {
  createCanvasHistory,
  DEFAULT_FRAME_HEIGHT,
  frameUrl,
  MAX_FRAME_WIDTH,
  MIN_FRAME_WIDTH,
  PAN_THRESHOLD,
  pushCanvasHistory,
  redoCanvasHistory,
  roundPosition,
  undoCanvasHistory,
  type CanvasBridgeMessage,
  type CanvasFrame,
  type CanvasFreezeRequest,
  type CanvasHistory,
  type CanvasMode,
  type CanvasStyleProperty,
  type DesignToken,
  type FramePosition,
} from '../../shared/canvas'
import { frameOverlapSummary, panelOptionLabel, useHarness, useStageAnnotations } from '../store'

const MIN_ZOOM = 0.15
const MAX_ZOOM = 3
const ZOOM_STEP = 1.15
const MIN_FRAME_HEIGHT = 40
const MAX_FRAME_HEIGHT = 20000
const DRAG_THRESHOLD = 8
const FRAME_WIDTH_PRESETS = [390, 768, 1280, 1440] as const

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(zoom.toFixed(3))))
}

function clampToFrame(point: Point, width: number, height: number): Point {
  return {
    x: Math.min(Math.max(0, point.x), width),
    y: Math.min(Math.max(0, point.y), height),
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.matches('input, textarea, select')
}

function updateFrameCoords(prev: CanvasFrame[], name: string, pos: FramePosition): CanvasFrame[] {
  return prev.map((f) => (f.name === name ? { ...f, x: pos.x, y: pos.y } : f))
}

function ensureOuterHtmlDataId(outerHtml: string, dataId: string): string {
  if (!outerHtml) return ''
  const closeIdx = outerHtml.indexOf('>')
  if (closeIdx === -1) return outerHtml
  const openTag = outerHtml.slice(0, closeIdx)
  if (/\sdata-id\s*=/i.test(openTag)) return outerHtml
  const escaped = dataId.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  const selfClosing = openTag.endsWith('/')
  const insertAt = selfClosing ? openTag.slice(0, -1).trimEnd().length : closeIdx
  return `${outerHtml.slice(0, insertAt)} data-id="${escaped}"${outerHtml.slice(insertAt)}`
}

function targetForNode(selector: string, node?: TreeNode): { selector: string; dataId?: string } {
  return { selector, ...(node?.dataId ? { dataId: node.dataId } : {}) }
}

interface CanvasProps {
  folder: string | null
}

interface FrameDragState {
  frame: string
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
  currentX: number
  currentY: number
  zoom: number
}

interface RegionDragState {
  frame: string
  pointerId: number
  start: Point
  current: Point
  width: number
  height: number
}

interface PendingCanvasAnnotation {
  frame: CanvasFrame
  target: ResolvedTarget
  snapshot: string
  viewport: { width: number; height: number }
  url: string
}

interface InlineTextEdit {
  frame: CanvasFrame
  node: TreeNode
  rect: Rect
  value: string
}

interface FrameMenuState {
  frame: CanvasFrame
  x: number
  y: number
  showAgents: boolean
}

type FrameDialogState =
  | { kind: 'rename'; frame: CanvasFrame; value: string }
  | { kind: 'width'; frame: CanvasFrame; value: string }

/** Pan/zoom board displaying `<project>/design/*.html` as sandboxed iframes (opaque origin, scripts on). */
export function Canvas({ folder }: CanvasProps) {
  const annotations = useStageAnnotations()
  const detachedPinIds = useHarness((s) => s.detachedPinIds)
  const project = useHarness((s) => s.project)
  const panels = useHarness((s) => s.panels)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions)
  const addAnnotation = useHarness((s) => s.addAnnotation)
  const resolveAnnotation = useHarness((s) => s.resolveAnnotation)
  const setFrameDetachedPins = useHarness((s) => s.setFrameDetachedPins)
  const updateAnnotationRect = useHarness((s) => s.updateAnnotationRect)
  const recordManualCanvasEdit = useHarness((s) => s.recordManualCanvasEdit)
  const attachFrame = useHarness((s) => s.attachFrame)
  const restorePanel = useHarness((s) => s.restorePanel)
  const renameAttachedFrame = useHarness((s) => s.renameAttachedFrame)
  const removeAttachedFrame = useHarness((s) => s.removeAttachedFrame)
  const dockHidden = useHarness((s) => s.dock.hidden)
  const minimizedPanelIds = useHarness((s) => s.dock.minimizedPanelIds)
  const [frames, setFrames] = useState<CanvasFrame[]>([])
  const [designTokens, setDesignTokens] = useState<DesignToken[]>([])
  const [framesLoaded, setFramesLoaded] = useState(false)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [pointerFiles, setPointerFiles] = useState<string[]>([])
  const [view, setView] = useState({ zoom: 0.5, pan: { x: 40, y: 40 } })
  const [canvasMode, setCanvasMode] = useState<CanvasMode>('interact')
  const [frozenTrees, setFrozenTrees] = useState<Record<string, FrozenTree>>({})
  const [hoverHighlight, setHoverHighlight] = useState<{ frame: string; rect: Rect; label: string } | null>(null)
  const [regionDrag, setRegionDrag] = useState<RegionDragState | null>(null)
  const [pending, setPending] = useState<PendingCanvasAnnotation | null>(null)
  const [popoverTab, setPopoverTab] = useState<'comment' | 'text' | 'colour'>('comment')
  const [textDraft, setTextDraft] = useState('')
  const [colorDraft, setColorDraft] = useState('#111111')
  const [bgDraft, setBgDraft] = useState('#ffffff')
  const [inlineEdit, setInlineEdit] = useState<InlineTextEdit | null>(null)
  const [activePinId, setActivePinId] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const [toastError, setToastError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [frameMenu, setFrameMenu] = useState<FrameMenuState | null>(null)
  const [frameDialog, setFrameDialog] = useState<FrameDialogState | null>(null)

  const boardRef = useRef<HTMLDivElement>(null)
  const iframeRefs = useRef<Map<string, HTMLIFrameElement>>(new Map())
  const overlayRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  /** The pan in progress: the last pointer position, and whether it has passed the threshold for a drag. */
  const panRef = useRef<{ x: number; y: number; moved: boolean; inFrame: boolean } | null>(null)
  const suppressContextMenuRef = useRef(false)
  const frameDragRef = useRef<FrameDragState | null>(null)
  const regionDragRef = useRef<RegionDragState | null>(null)
  const altScrollRef = useRef<{ frame: string; point: Point; steps: number } | null>(null)
  const freezeReqSeqRef = useRef(0)
  const frameSelectHandlerRef = useRef<(message: Extract<CanvasBridgeMessage, { type: 'harness:frame-select' }>) => void>(() => {})
  const pendingFreezeReqIdsRef = useRef<Map<string, string>>(new Map())
  const frozenSnapshotsRef = useRef<Map<string, string>>(new Map())
  const selectSessionGenRef = useRef(0)
  const popoverGenRef = useRef(0)
  const canvasModeRef = useRef<CanvasMode>(canvasMode)
  canvasModeRef.current = canvasMode
  const toastTimerRef = useRef<number | null>(null)
  const pendingFramesRef = useRef<CanvasFrame[] | null>(null)
  const historyRef = useRef<CanvasHistory>(createCanvasHistory())
  const [panning, setPanning] = useState(false)
  const [draggingFrame, setDraggingFrame] = useState<string | null>(null)

  const showToastError = useCallback((message: string) => {
    setToastError(message)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null
      setToastError(null)
    }, 6000)
  }, [])

  const clearToastError = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current)
      toastTimerRef.current = null
    }
    setToastError(null)
  }, [])

  const dismissPending = useCallback(() => {
    popoverGenRef.current += 1
    setPending(null)
    setPopoverTab('comment')
    setTextDraft('')
    setComment('')
    setSubmitting(false)
  }, [])

  const captureFrameSnapshot = useCallback(async (frameName: string): Promise<string> => {
    const overlay = overlayRefs.current.get(frameName)
    if (!overlay) return ''
    const rect = overlay.getBoundingClientRect()
    return (
      (await window.harness.canvas.captureFrame({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      })) ?? ''
    )
  }, [])

  const requestFreezeForFrame = useCallback((frameName: string) => {
    const iframe = iframeRefs.current.get(frameName)
    if (!iframe?.contentWindow) return
    iframe.contentWindow.postMessage(
      { type: 'harness:select-mode', frame: frameName, enabled: canvasModeRef.current === 'select' },
      '*',
    )
    const requestId = `frz-${++freezeReqSeqRef.current}`
    pendingFreezeReqIdsRef.current.set(frameName, requestId)
    const msg: CanvasFreezeRequest = { type: 'harness:freeze-request', frame: frameName, requestId }
    iframe.contentWindow.postMessage(msg, '*')
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    }
  }, [])

  useEffect(() => {
    setFrames([])
    setDesignTokens([])
    setFramesLoaded(false)
    setHeights({})
    setPointerFiles([])
    setCanvasMode('interact')
    setFrozenTrees({})
    pendingFreezeReqIdsRef.current.clear()
    frozenSnapshotsRef.current.clear()
    selectSessionGenRef.current += 1
    popoverGenRef.current += 1
    setHoverHighlight(null)
    setRegionDrag(null)
    setPending(null)
    setPopoverTab('comment')
    setTextDraft('')
    setInlineEdit(null)
    setActivePinId(null)
    setComment('')
    setFrameMenu(null)
    setFrameDialog(null)
    clearToastError()
    historyRef.current = createCanvasHistory()
    frameDragRef.current = null
    regionDragRef.current = null
    pendingFramesRef.current = null
    setDraggingFrame(null)
    if (!folder) return
    let active = true
    void window.harness.canvas.open(folder).then((result) => {
      if (!active) return
      setFrames(result.frames)
      setDesignTokens(result.tokens ?? [])
      setFramesLoaded(true)
      setPointerFiles(result.instructionFiles)
    })
    const unsubscribe = window.harness.canvas.onChanged(({ frames: nextFrames, tokens: nextTokens }) => {
      if (!active) return
      setDesignTokens(nextTokens)
      if (frameDragRef.current) {
        pendingFramesRef.current = nextFrames
        return
      }
      setFrames(nextFrames)
    })
    return () => {
      active = false
      unsubscribe()
      window.harness.canvas.close()
    }
  }, [folder])

  useEffect(() => {
    if (canvasMode !== 'select') {
      for (const [frame, iframe] of iframeRefs.current) {
        iframe.contentWindow?.postMessage({ type: 'harness:select-mode', frame, enabled: false }, '*')
      }
      selectSessionGenRef.current += 1
      popoverGenRef.current += 1
      frozenSnapshotsRef.current.clear()
      setHoverHighlight(null)
      setRegionDrag(null)
      setPending(null)
      setPopoverTab('comment')
      setTextDraft('')
      setInlineEdit(null)
      setComment('')
      setSubmitting(false)
      clearToastError()
      regionDragRef.current = null
      altScrollRef.current = null
      return
    }
    for (const frame of frames) {
      if (!frozenSnapshotsRef.current.has(frame.name)) {
        requestFreezeForFrame(frame.name)
      }
    }
  }, [canvasMode, clearToastError, frames, requestFreezeForFrame])

  useEffect(() => {
    for (const frame of frames) {
      const hasPins = annotations.some((a) => a.frame === frame.file)
      if (!hasPins) continue
      if (!frozenTrees[frame.name] && !pendingFreezeReqIdsRef.current.has(frame.name)) {
        requestFreezeForFrame(frame.name)
      }
    }
  }, [annotations, frames, frozenTrees, requestFreezeForFrame])

  useEffect(() => {
    if (!framesLoaded) return
    const frameNames = new Set(frames.map((f) => f.name))
    setFrozenTrees((prev) => {
      let changed = false
      const next = { ...prev }
      for (const name of Object.keys(next)) {
        if (!frameNames.has(name)) {
          delete next[name]
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [frames, framesLoaded])

  useEffect(() => {
    for (const frame of frames) {
      const tree = frozenTrees[frame.name]
      if (!tree) continue
      const frameAnnotations = annotations.filter((a) => a.frame === frame.file)
      const reconciled = reconcileCanvasPins(frameAnnotations, tree)
      const detachedIds: number[] = []
      for (const pin of reconciled) {
        if (pin.detached) {
          detachedIds.push(pin.id)
          continue
        }
        const annotation = frameAnnotations.find((a) => a.id === pin.id)
        if (
          annotation &&
          annotation.kind === 'element' &&
          (Math.round(annotation.rect.x) !== pin.x || Math.round(annotation.rect.y) !== pin.y)
        ) {
          updateAnnotationRect(pin.id, pin.x, pin.y)
        }
      }
      setFrameDetachedPins(frame.file, detachedIds)
    }
    if (!framesLoaded) return
    const existingFiles = new Set(frames.map((f) => f.file))
    const missingByFrame = new Map<string, number[]>()
    for (const annotation of annotations) {
      if (!annotation.frame || existingFiles.has(annotation.frame)) continue
      const ids = missingByFrame.get(annotation.frame)
      if (ids) ids.push(annotation.id)
      else missingByFrame.set(annotation.frame, [annotation.id])
    }
    for (const [missingFrame, ids] of missingByFrame) {
      setFrameDetachedPins(missingFrame, ids)
    }
  }, [annotations, frames, framesLoaded, frozenTrees, setFrameDetachedPins, updateAnnotationRect])

  useEffect(() => {
    if (activePinId === null) return
    if (!annotations.some((a) => a.id === activePinId && a.status === 'sent')) {
      setActivePinId(null)
    }
  }, [activePinId, annotations])

  useEffect(() => {
    if (!folder) return
    const moveFrameAndSave = (frameName: string, pos: FramePosition) => {
      setFrames((prev) => updateFrameCoords(prev, frameName, pos))
      void window.harness.canvas
        .savePositions(folder, { [frameName]: pos })
        .catch((error: unknown) => console.error('Failed to save canvas positions:', error))
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && frameMenu) {
        event.preventDefault()
        setFrameMenu(null)
        return
      }
      if (event.key === 'Escape' && frameDialog) {
        event.preventDefault()
        setFrameDialog(null)
        return
      }
      if (event.key === 'Escape' && inlineEdit) {
        event.preventDefault()
        setInlineEdit(null)
        return
      }
      if (event.key === 'Escape' && activePinId !== null) {
        event.preventDefault()
        setActivePinId(null)
        return
      }
      if (event.key === 'Escape' && pending) {
        event.preventDefault()
        dismissPending()
        return
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.key.toLowerCase() !== 'z') return
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return
      if (frameDragRef.current) return
      const result = event.shiftKey ? redoCanvasHistory(historyRef.current) : undoCanvasHistory(historyRef.current)
      if (!result.entry) return
      event.preventDefault()
      const nextHistory = result.history
      const applyHistoryPatch = (
        action: Promise<{ status: 'error'; message: string } | { status: string }>,
        label: string,
      ) => {
        void action
          .then((patchResult) => {
            if (patchResult.status === 'error' && 'message' in patchResult) {
              showToastError(patchResult.message)
              return
            }
            historyRef.current = nextHistory
          })
          .catch((error: unknown) => console.error(`Failed to undo/redo canvas ${label}:`, error))
      }
      if (result.entry.kind === 'move') {
        historyRef.current = nextHistory
        moveFrameAndSave(result.entry.frame, event.shiftKey ? result.entry.to : result.entry.from)
      } else if (result.entry.kind === 'text') {
        const entry = result.entry
        const nextText = event.shiftKey ? entry.to : entry.from
        applyHistoryPatch(
          window.harness.canvas.patchText(folder, entry.file, {
            selector: `[data-id=${JSON.stringify(entry.dataId)}]`,
            dataId: entry.dataId,
            text: nextText,
          }),
          'text edit',
        )
      } else if (result.entry.kind === 'style') {
        const entry = result.entry
        const nextValue = event.shiftKey ? entry.to : entry.from
        applyHistoryPatch(
          window.harness.canvas.patchStyle(folder, entry.file, {
            selector: `[data-id=${JSON.stringify(entry.dataId)}]`,
            dataId: entry.dataId,
            property: entry.property,
            value: nextValue,
          }),
          'style edit',
        )
      } else if (result.entry.kind === 'delete') {
        const entry = result.entry
        const action = event.shiftKey
          ? window.harness.canvas.deleteElement(folder, entry.file, {
              selector: entry.selector,
              ...(entry.dataId ? { dataId: entry.dataId } : {}),
            })
          : window.harness.canvas.restoreElement(folder, entry.file, {
              offset: entry.offset,
              html: entry.html,
              ...(entry.dataId ? { dataId: entry.dataId } : {}),
            })
        applyHistoryPatch(action, 'element delete')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [activePinId, dismissPending, folder, frameDialog, frameMenu, inlineEdit, pending, showToastError])

  /** Zooms the board one step around a point in window coordinates. */
  const zoomAt = useCallback((clientX: number, clientY: number, deltaY: number) => {
    const board = boardRef.current
    if (!board) return
    const rect = board.getBoundingClientRect()
    const cursorX = clientX - rect.left
    const cursorY = clientY - rect.top
    const factor = deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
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
  }, [])

  const movePan = useCallback((x: number, y: number) => {
    const drag = panRef.current
    if (!drag) return
    if (!drag.moved) {
      if (Math.hypot(x - drag.x, y - drag.y) < PAN_THRESHOLD) return
      drag.moved = true
      setPanning(true)
      setFrameMenu(null)
    }
    const dx = x - drag.x
    const dy = y - drag.y
    drag.x = x
    drag.y = y
    setView((prev) => ({ ...prev, pan: { x: prev.pan.x + dx, y: prev.pan.y + dy } }))
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== 'null') return
      const data = event.data as Partial<CanvasBridgeMessage> | null
      if (!data || typeof data.frame !== 'string') return
      const sourceIframe = iframeRefs.current.get(data.frame)
      if (!sourceIframe || sourceIframe.contentWindow !== event.source) return
      if (data.type === 'harness:frame-size' && typeof data.height === 'number' && Number.isFinite(data.height)) {
        const nextHeight = Math.min(MAX_FRAME_HEIGHT, Math.max(MIN_FRAME_HEIGHT, Math.ceil(data.height)))
        setHeights((prev) => (prev[data.frame!] === nextHeight ? prev : { ...prev, [data.frame!]: nextHeight }))
        return
      }
      if (data.type === 'harness:frame-wheel') {
        const { deltaY, clientX, clientY } = data
        if (![deltaY, clientX, clientY].every(Number.isFinite) || !deltaY) return
        const rect = sourceIframe.getBoundingClientRect()
        const scale = rect.width / sourceIframe.offsetWidth
        zoomAt(rect.left + clientX! * scale, rect.top + clientY! * scale, deltaY)
        return
      }
      if (data.type === 'harness:frame-select') {
        frameSelectHandlerRef.current(data as Extract<CanvasBridgeMessage, { type: 'harness:frame-select' }>)
        return
      }
      if (data.type === 'harness:frame-pan') {
        const { phase, x, y } = data
        if (!Number.isFinite(x) || !Number.isFinite(y)) return
        if (phase === 'start') {
          panRef.current = { x: x!, y: y!, moved: true, inFrame: true }
          setPanning(true)
          setFrameMenu(null)
        } else if (panRef.current?.inFrame) {
          if (phase === 'move') movePan(x!, y!)
          else {
            panRef.current = null
            setPanning(false)
          }
        }
        return
      }
      if (data.type === 'harness:frame-tree' && data.tree && Array.isArray(data.tree.nodes)) {
        const frameName = data.frame
        if (data.requestId !== pendingFreezeReqIdsRef.current.get(frameName)) return
        setFrozenTrees((prev) => ({ ...prev, [frameName]: data.tree as FrozenTree }))
        if (canvasModeRef.current !== 'select') return
        const gen = selectSessionGenRef.current
        const reqId = data.requestId
        void captureFrameSnapshot(frameName).then((snap) => {
          if (!snap) return
          if (selectSessionGenRef.current !== gen) return
          if (pendingFreezeReqIdsRef.current.get(frameName) !== reqId) return
          frozenSnapshotsRef.current.set(frameName, snap)
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [captureFrameSnapshot, movePan, zoomAt])

  useEffect(() => {
    const board = boardRef.current
    if (!board) return
    const onWheel = (event: WheelEvent) => {
      if (canvasMode === 'select' && event.altKey) return
      if (!event.ctrlKey && !event.metaKey && event.deltaY === 0) return
      event.preventDefault()
      zoomAt(event.clientX, event.clientY, event.deltaY)
    }
    board.addEventListener('wheel', onWheel, { passive: false })
    return () => board.removeEventListener('wheel', onWheel)
  }, [canvasMode, zoomAt])

  function frameLocalPoint(event: { clientX: number; clientY: number }, frame: CanvasFrame, height: number): Point {
    const el = iframeRefs.current.get(frame.name)
    if (!el) return { x: 0, y: 0 }
    const rect = el.getBoundingClientRect()
    const rawX = (event.clientX - rect.left) / view.zoom
    const rawY = (event.clientY - rect.top) / view.zoom
    return clampToFrame({ x: rawX, y: rawY }, frame.width, height)
  }

  function treeForFrame(frame: CanvasFrame, height: number): FrozenTree {
    return (
      frozenTrees[frame.name] ?? {
        url: frameUrl(frame.name, frame.version),
        viewport: { width: frame.width, height },
        nodes: [],
      }
    )
  }

  async function openCommentPopover(frame: CanvasFrame, target: ResolvedTarget, height: number) {
    const gen = ++popoverGenRef.current
    const sessionGen = selectSessionGenRef.current
    const tree = treeForFrame(frame, height)
    const snapshot = frozenSnapshotsRef.current.get(frame.name) ?? ''
    setComment('')
    setPopoverTab('comment')
    setTextDraft(target.kind === 'element' ? (target.node?.text ?? '') : '')
    setInlineEdit(null)
    setPending({
      frame,
      target,
      snapshot,
      viewport: tree.viewport,
      url: tree.url,
    })
    if (!snapshot) {
      void captureFrameSnapshot(frame.name).then((captured) => {
        if (!captured || popoverGenRef.current !== gen || selectSessionGenRef.current !== sessionGen) return
        frozenSnapshotsRef.current.set(frame.name, captured)
        setPending((current) =>
          current?.frame.name === frame.name && current.snapshot === '' ? { ...current, snapshot: captured } : current,
        )
      })
    }
  }

  frameSelectHandlerRef.current = (message) => {
    if (canvasModeRef.current !== 'select') return
    const frame = frames.find((candidate) => candidate.name === message.frame)
    if (!frame || ![message.startX, message.startY, message.x, message.y].every(Number.isFinite)) return
    const height = heights[frame.name] ?? DEFAULT_FRAME_HEIGHT
    const start = clampToFrame({ x: message.startX, y: message.startY }, frame.width, height)
    const end = clampToFrame({ x: message.x, y: message.y }, frame.width, height)
    const tree = treeForFrame(frame, height)
    const dx = Math.abs(end.x - start.x)
    const dy = Math.abs(end.y - start.y)
    let target: ResolvedTarget
    if (dx >= DRAG_THRESHOLD || dy >= DRAG_THRESHOLD) {
      target = resolveGesture(tree, { type: 'drag', start, end })
    } else if (message.shiftKey) {
      target = resolveGesture(tree, { type: 'point', point: end })
    } else {
      const steps = altScrollRef.current?.frame === frame.name ? altScrollRef.current.steps : 0
      target = resolveGesture(tree, { type: 'click', point: end, altScrollSteps: steps })
      altScrollRef.current = null
    }
    void openCommentPopover(frame, target, height)
  }

  async function applyTextEdit(
    frame: CanvasFrame,
    target: { selector: string; dataId?: string },
    nextText: string,
  ): Promise<boolean> {
    if (!folder) return false
    const patchResult = await window.harness.canvas.patchText(folder, frame.file, {
      selector: target.selector,
      ...(target.dataId ? { dataId: target.dataId } : {}),
      text: nextText,
    })
    if (patchResult.status === 'error') {
      showToastError(patchResult.message)
      return false
    }
    if (patchResult.status === 'patched') {
      const entry = {
        kind: 'text' as const,
        frame: frame.name,
        file: frame.file,
        dataId: patchResult.dataId,
        from: patchResult.previousText,
        to: patchResult.text,
      }
      historyRef.current = pushCanvasHistory(historyRef.current, entry)
      if (entry.from !== entry.to) recordManualCanvasEdit(entry)
    }
    return true
  }

  async function applyStyleEdit(
    frame: CanvasFrame,
    target: { selector: string; dataId?: string },
    property: CanvasStyleProperty,
    nextValue: string | null,
  ): Promise<boolean> {
    if (!folder) return false
    const patchResult = await window.harness.canvas.patchStyle(folder, frame.file, {
      selector: target.selector,
      ...(target.dataId ? { dataId: target.dataId } : {}),
      property,
      value: nextValue,
    })
    if (patchResult.status === 'error') {
      showToastError(patchResult.message)
      return false
    }
    if (patchResult.status === 'patched') {
      const entry = {
        kind: 'style' as const,
        frame: frame.name,
        file: frame.file,
        dataId: patchResult.dataId,
        property: patchResult.property,
        from: patchResult.previousValue,
        to: patchResult.value,
      }
      historyRef.current = pushCanvasHistory(historyRef.current, entry)
      if (entry.from !== entry.to) recordManualCanvasEdit(entry)
    }
    return true
  }

  async function runPopoverAction(action: (isStale: () => boolean) => Promise<boolean>) {
    if (submitting) return
    const gen = popoverGenRef.current
    const sessionGen = selectSessionGenRef.current
    const isStale = () => popoverGenRef.current !== gen || selectSessionGenRef.current !== sessionGen
    setSubmitting(true)
    try {
      const ok = await action(isStale)
      if (!isStale() && ok) dismissPending()
    } finally {
      if (!isStale()) setSubmitting(false)
    }
  }

  async function handleStyleChange(property: CanvasStyleProperty, nextValue: string) {
    if (!pending || pending.target.kind !== 'element') return
    const { frame, target } = pending
    await runPopoverAction(() => applyStyleEdit(frame, targetForNode(target.selector, target.node), property, nextValue))
  }

  async function handleDeleteElement() {
    if (!pending || pending.target.kind !== 'element' || !folder) return
    const { frame } = pending
    const target = targetForNode(pending.target.selector, pending.target.node)
    await runPopoverAction(async (isStale) => {
      const patchResult = await window.harness.canvas.deleteElement(folder, frame.file, target)
      if (isStale()) return false
      if (patchResult.status === 'error') {
        showToastError(patchResult.message)
        return false
      }
      const entry = {
        kind: 'delete' as const,
        frame: frame.name,
        file: frame.file,
        selector: target.selector,
        ...(patchResult.dataId ? { dataId: patchResult.dataId } : {}),
        offset: patchResult.offset,
        html: patchResult.html,
      }
      historyRef.current = pushCanvasHistory(historyRef.current, entry)
      recordManualCanvasEdit(entry)
      return true
    })
  }

  async function submitTextEdit(event: FormEvent) {
    event.preventDefault()
    if (!pending || pending.target.kind !== 'element' || submitting) return
    const gen = popoverGenRef.current
    const sessionGen = selectSessionGenRef.current
    setSubmitting(true)
    try {
      const ok = await applyTextEdit(pending.frame, targetForNode(pending.target.selector, pending.target.node), textDraft)
      if (popoverGenRef.current !== gen || selectSessionGenRef.current !== sessionGen) return
      if (ok) dismissPending()
    } finally {
      if (popoverGenRef.current === gen && selectSessionGenRef.current === sessionGen) {
        setSubmitting(false)
      }
    }
  }

  async function commitInlineEdit() {
    if (!inlineEdit || submitting) return
    const current = inlineEdit
    const sessionGen = selectSessionGenRef.current
    setSubmitting(true)
    try {
      const ok = await applyTextEdit(current.frame, targetForNode(current.node.selector, current.node), current.value)
      if (selectSessionGenRef.current !== sessionGen) return
      if (ok) setInlineEdit(null)
    } finally {
      if (selectSessionGenRef.current === sessionGen) {
        setSubmitting(false)
      }
    }
  }

  async function submitAnnotation(event: FormEvent) {
    event.preventDefault()
    if (!pending || !folder || submitting) return
    const trimmed = comment.trim()
    if (!trimmed) return
    const gen = popoverGenRef.current
    const sessionGen = selectSessionGenRef.current
    setSubmitting(true)
    try {
      const { frame, target, viewport, url } = pending
      let snapshot = pending.snapshot
      if (!snapshot) {
        snapshot = (await captureFrameSnapshot(frame.name)) || ''
        if (popoverGenRef.current !== gen || selectSessionGenRef.current !== sessionGen) return
        if (snapshot) frozenSnapshotsRef.current.set(frame.name, snapshot)
      }
      let payload: OverlayAnnotationPayload
      if (target.kind === 'frame') {
        payload = {
          kind: 'frame',
          frame: frame.file,
          selector: frame.file,
          rect: target.rect,
          url,
          viewport,
          comment: trimmed,
        }
      } else if (target.kind === 'region') {
        payload = {
          kind: 'region',
          frame: frame.file,
          selector: target.selector,
          rect: target.rect,
          url,
          viewport,
          comment: trimmed,
          ...(target.elements ? { elements: target.elements } : {}),
        }
      } else if (target.kind === 'point') {
        payload = {
          kind: 'point',
          frame: frame.file,
          selector: target.selector,
          rect: target.rect,
          url,
          viewport,
          comment: trimmed,
          ...(target.hintSelector ? { hintSelector: target.hintSelector } : {}),
        }
      } else {
        const patchResult = await window.harness.canvas.patchDataId(folder, frame.file, {
          selector: target.selector,
          ...(target.node?.dataId ? { dataId: target.node.dataId } : {}),
        })
        if (popoverGenRef.current !== gen || selectSessionGenRef.current !== sessionGen) return
        if (patchResult.status === 'error') {
          showToastError(patchResult.message)
          return
        }
        const dataId = patchResult.dataId
        const outerHtml =
          patchResult.status === 'patched'
            ? ensureOuterHtmlDataId(target.node?.outerHtml ?? '', dataId)
            : (target.node?.outerHtml ?? '')
        payload = {
          kind: 'element',
          frame: frame.file,
          dataId,
          selector: `[data-id=${JSON.stringify(dataId)}]`,
          outerHtml,
          rect: target.rect,
          url,
          viewport,
          comment: trimmed,
        }
      }
      addAnnotation({ ...payload, snapshot })
      dismissPending()
    } finally {
      if (popoverGenRef.current === gen && selectSessionGenRef.current === sessionGen) {
        setSubmitting(false)
      }
    }
  }

  function handleOverlayPointerMove(event: ReactPointerEvent<HTMLDivElement>, frame: CanvasFrame, height: number) {
    const point = frameLocalPoint(event, frame, height)
    const activeDrag = regionDragRef.current
    if (activeDrag && activeDrag.frame === frame.name && activeDrag.pointerId === event.pointerId) {
      event.stopPropagation()
      const next: RegionDragState = { ...activeDrag, current: point }
      regionDragRef.current = next
      setRegionDrag(next)
      return
    }
    if (pending) return
    const tree = treeForFrame(frame, height)
    const steps =
      altScrollRef.current && altScrollRef.current.frame === frame.name ? altScrollRef.current.steps : 0
    const hit = resolveGesture(tree, { type: 'click', point, altScrollSteps: steps })
    setHoverHighlight({ frame: frame.name, rect: hit.rect, label: hit.selector })
  }

  function handleOverlayPointerDown(event: ReactPointerEvent<HTMLDivElement>, frame: CanvasFrame, height: number) {
    if (inlineEdit) {
      setInlineEdit(null)
      return
    }
    if (event.button !== 0 || pending) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = frameLocalPoint(event, frame, height)
    const drag: RegionDragState = { frame: frame.name, pointerId: event.pointerId, start, current: start, width: frame.width, height }
    regionDragRef.current = drag
    setRegionDrag(drag)
  }

  function handleOverlayPointerUp(event: ReactPointerEvent<HTMLDivElement>, frame: CanvasFrame, height: number) {
    const activeDrag = regionDragRef.current
    if (!activeDrag || activeDrag.frame !== frame.name || activeDrag.pointerId !== event.pointerId) return
    event.stopPropagation()
    regionDragRef.current = null
    setRegionDrag(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const end = frameLocalPoint(event, frame, height)
    const dx = Math.abs(end.x - activeDrag.start.x)
    const dy = Math.abs(end.y - activeDrag.start.y)
    const tree = treeForFrame(frame, height)
    let target: ResolvedTarget
    if (dx >= DRAG_THRESHOLD || dy >= DRAG_THRESHOLD) {
      target = resolveGesture(tree, { type: 'drag', start: activeDrag.start, end })
    } else if (event.shiftKey) {
      target = resolveGesture(tree, { type: 'point', point: end })
    } else {
      const steps =
        altScrollRef.current && altScrollRef.current.frame === frame.name ? altScrollRef.current.steps : 0
      target = resolveGesture(tree, { type: 'click', point: end, altScrollSteps: steps })
      altScrollRef.current = null
    }
    void openCommentPopover(frame, target, height)
  }

  function handleOverlayWheel(event: ReactWheelEvent<HTMLDivElement>, frame: CanvasFrame, height: number) {
    if (!event.altKey) return
    event.preventDefault()
    event.stopPropagation()
    const point = frameLocalPoint(event, frame, height)
    const prevSteps =
      altScrollRef.current && altScrollRef.current.frame === frame.name ? altScrollRef.current.steps : 0
    const nextSteps = Math.max(0, prevSteps + (event.deltaY < 0 ? 1 : -1))
    altScrollRef.current = { frame: frame.name, point, steps: nextSteps }
    const hit = resolveGesture(treeForFrame(frame, height), { type: 'click', point, altScrollSteps: nextSteps })
    setHoverHighlight({ frame: frame.name, rect: hit.rect, label: hit.selector })
  }

  function handleOverlayDoubleClick(event: React.MouseEvent<HTMLDivElement>, frame: CanvasFrame, height: number) {
    event.preventDefault()
    event.stopPropagation()
    const point = frameLocalPoint(event, frame, height)
    const tree = treeForFrame(frame, height)
    const target = resolveGesture(tree, { type: 'click', point })
    if (target.kind !== 'element' || !target.node || target.node.text === undefined) return
    dismissPending()
    setInlineEdit({
      frame,
      node: target.node,
      rect: target.rect,
      value: target.node.text,
    })
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (!target.closest('.canvas-pin, .canvas-pin-popover')) setActivePinId(null)
    if (target.closest('.canvas-frame, .canvas-controls, .canvas-mode-switch, .canvas-banner, .canvas-annotation-popover, .canvas-toast')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    panRef.current = { x: event.clientX, y: event.clientY, moved: true, inFrame: false }
    setPanning(true)
  }

  /** Holding the right button pans from anywhere on the board, whatever is under it. Frames report their own. */
  function handleRightPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    suppressContextMenuRef.current = false
    if (event.button !== 2) return
    event.stopPropagation()
    setFrameMenu(null)
    event.currentTarget.setPointerCapture(event.pointerId)
    panRef.current = { x: event.clientX, y: event.clientY, moved: false, inFrame: false }
  }

  /** The right button's menu opens on release, so a drag must not end in one. */
  function handleContextMenuCapture(event: ReactMouseEvent<HTMLDivElement>) {
    if (!suppressContextMenuRef.current && !(panRef.current?.moved && !panRef.current.inFrame)) return
    suppressContextMenuRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = panRef.current
    if (!drag) return
    if (event.buttons === 0) handlePointerUp(event)
    else if (!drag.inFrame) movePan(event.clientX, event.clientY)
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!panRef.current) return
    suppressContextMenuRef.current = event.button === 2 && panRef.current.moved
    panRef.current = null
    setPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function handleFramePointerDown(event: ReactPointerEvent<HTMLDivElement>, frame: CanvasFrame) {
    if (event.button !== 0 || !folder) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    frameDragRef.current = {
      frame: frame.name,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: frame.x,
      originY: frame.y,
      currentX: frame.x,
      currentY: frame.y,
      zoom: view.zoom,
    }
    setDraggingFrame(frame.name)
  }

  function handleFramePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = frameDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    const next = roundPosition({
      x: drag.originX + (event.clientX - drag.startX) / drag.zoom,
      y: drag.originY + (event.clientY - drag.startY) / drag.zoom,
    })
    drag.currentX = next.x
    drag.currentY = next.y
    setFrames((prev) => updateFrameCoords(prev, drag.frame, next))
  }

  function handleFramePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = frameDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    frameDragRef.current = null
    setDraggingFrame(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const moved = drag.currentX !== drag.originX || drag.currentY !== drag.originY
    if (moved && folder) {
      historyRef.current = pushCanvasHistory(historyRef.current, {
        kind: 'move',
        frame: drag.frame,
        from: { x: drag.originX, y: drag.originY },
        to: { x: drag.currentX, y: drag.currentY },
      })
      void window.harness.canvas
        .savePositions(folder, { [drag.frame]: { x: drag.currentX, y: drag.currentY } })
        .catch((error: unknown) => console.error('Failed to save canvas positions:', error))
    }
    if (pendingFramesRef.current) {
      const pending = pendingFramesRef.current
      pendingFramesRef.current = null
      setFrames(moved ? updateFrameCoords(pending, drag.frame, { x: drag.currentX, y: drag.currentY }) : pending)
    }
  }

  function handleFramePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = frameDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    event.stopPropagation()
    frameDragRef.current = null
    setDraggingFrame(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const pending = pendingFramesRef.current
    pendingFramesRef.current = null
    if (pending) {
      setFrames(pending)
    } else {
      setFrames((prev) => updateFrameCoords(prev, drag.frame, { x: drag.originX, y: drag.originY }))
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

  function openFrameMenuAt(clientX: number, clientY: number, frame: CanvasFrame) {
    const boardRect = boardRef.current?.getBoundingClientRect()
    const x = boardRect ? Math.min(Math.max(8, clientX - boardRect.left), Math.max(8, boardRect.width - 220)) : clientX
    const y = boardRect ? Math.min(Math.max(8, clientY - boardRect.top), Math.max(8, boardRect.height - 240)) : clientY
    setFrameMenu({ frame, x, y, showAgents: false })
  }

  function handleFrameContextMenu(event: ReactMouseEvent<HTMLDivElement>, frame: CanvasFrame) {
    event.preventDefault()
    event.stopPropagation()
    openFrameMenuAt(event.clientX, event.clientY, frame)
  }

  async function runFrameOp(
    op: () => Promise<import('../../shared/canvas').FrameOpResult>,
  ): Promise<Extract<import('../../shared/canvas').FrameOpResult, { status: 'ok' }> | null> {
    try {
      const result = await op()
      if (result.status === 'error') {
        showToastError(result.message)
        return null
      }
      setFrames(result.frames)
      return result
    } catch (error) {
      showToastError(error instanceof Error ? error.message : String(error))
      return null
    }
  }

  async function handleDuplicateFrame(frame: CanvasFrame) {
    if (!folder) return
    setFrameMenu(null)
    await runFrameOp(() => window.harness.canvas.duplicateFrame(folder, frame.name))
  }

  async function handleDeleteFrame(frame: CanvasFrame) {
    if (!folder) return
    setFrameMenu(null)
    const result = await runFrameOp(() => window.harness.canvas.deleteFrame(folder, frame.name))
    if (result) removeAttachedFrame(frame.file)
  }

  async function submitFrameDialog(event: FormEvent) {
    event.preventDefault()
    if (!folder || !frameDialog) return
    const current = frameDialog
    if (current.kind === 'rename') {
      const result = await runFrameOp(() => window.harness.canvas.renameFrame(folder, current.frame.name, current.value))
      if (!result) return
      renameAttachedFrame(current.frame.file, result.file)
      setFrameDialog(null)
      return
    }
    const result = await runFrameOp(() => window.harness.canvas.setFrameWidth(folder, current.frame.name, Number(current.value)))
    if (result) setFrameDialog(null)
  }

  return (
    <div
      ref={boardRef}
      className={`canvas-board${panning ? ' panning' : ''}${draggingFrame ? ' dragging-frame' : ''}`}
      role="region"
      aria-label="Design Canvas"
      data-zoom={view.zoom}
      data-pan-x={Math.round(view.pan.x)}
      data-pan-y={Math.round(view.pan.y)}
      onPointerDownCapture={handleRightPointerDown}
      onContextMenuCapture={handleContextMenuCapture}
      onPointerDown={(event) => {
        if (frameMenu) setFrameMenu(null)
        handlePointerDown(event)
      }}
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
            const overlap = frameOverlapSummary({ project, panels, sessionNames, sessions }, frame.file)
            return (
              <div
                key={frame.name}
                className="canvas-frame"
                data-frame-name={frame.name}
                data-frame-width={frame.width}
                data-frame-height={height}
                style={{ left: frame.x, top: frame.y, width: frame.width }}
              >
                <div
                  className={`canvas-frame-header${draggingFrame === frame.name ? ' dragging' : ''}`}
                  data-frame-handle={frame.name}
                  onPointerDown={(event) => {
                    if (frameMenu) setFrameMenu(null)
                    handleFramePointerDown(event, frame)
                  }}
                  onPointerMove={handleFramePointerMove}
                  onPointerUp={handleFramePointerUp}
                  onPointerCancel={handleFramePointerCancel}
                  onContextMenu={(event) => handleFrameContextMenu(event, frame)}
                >
                  <span className="canvas-frame-title">{frame.name}</span>
                  <div className="canvas-banner-actions">
                    {overlap && (
                      <span
                        className="panel-badge overlap"
                        role="status"
                        aria-label={`Overlap: ${overlap}`}
                        title={overlap}
                      >
                        Overlap
                      </span>
                    )}
                    {canvasMode === 'select' && (
                      <button
                        type="button"
                        className="canvas-frame-annotate-btn"
                        aria-label={`Annotate frame ${frame.name}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={() => {
                          const target = resolveGesture(treeForFrame(frame, height), { type: 'frame', frame: frame.file })
                          void openCommentPopover(frame, target, height)
                        }}
                      >
                        Frame
                      </button>
                    )}
                    <span className="canvas-frame-meta">{frame.width}px</span>
                    <button
                      type="button"
                      className="canvas-frame-menu-btn"
                      aria-label={`Frame actions for ${frame.name}`}
                      aria-haspopup="menu"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation()
                        const rect = event.currentTarget.getBoundingClientRect()
                        openFrameMenuAt(rect.left, rect.bottom + 4, frame)
                      }}
                    >
                      <Ellipsis aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div className="canvas-frame-viewport" style={{ width: frame.width, height }}>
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
                    onLoad={() => {
                      frozenSnapshotsRef.current.delete(frame.name)
                      setFrozenTrees((prev) => {
                        if (!(frame.name in prev)) return prev
                        const next = { ...prev }
                        delete next[frame.name]
                        return next
                      })
                      if (canvasModeRef.current === 'select' || annotations.some((a) => a.frame === frame.file)) {
                        requestFreezeForFrame(frame.name)
                      }
                    }}
                  />
                  {canvasMode === 'select' && (
                    <div
                      ref={(el) => {
                        if (el) overlayRefs.current.set(frame.name, el)
                        else overlayRefs.current.delete(frame.name)
                      }}
                      className="canvas-frame-overlay"
                      data-frame-overlay={frame.name}
                      data-frozen={frozenTrees[frame.name] ? 'true' : 'false'}
                      onPointerDown={(event) => handleOverlayPointerDown(event, frame, height)}
                      onPointerMove={(event) => handleOverlayPointerMove(event, frame, height)}
                      onPointerUp={(event) => handleOverlayPointerUp(event, frame, height)}
                      onDoubleClick={(event) => handleOverlayDoubleClick(event, frame, height)}
                      onPointerLeave={() => {
                        if (!regionDragRef.current) setHoverHighlight((prev) => (prev?.frame === frame.name ? null : prev))
                      }}
                      onWheel={(event) => handleOverlayWheel(event, frame, height)}
                    >
                      {hoverHighlight?.frame === frame.name && !regionDrag && !inlineEdit && (
                        <div
                          className="canvas-select-highlight"
                          style={{
                            left: hoverHighlight.rect.x,
                            top: hoverHighlight.rect.y,
                            width: hoverHighlight.rect.width,
                            height: hoverHighlight.rect.height,
                          }}
                        />
                      )}
                      {inlineEdit?.frame.name === frame.name && (
                        <input
                          type="text"
                          className="canvas-inline-text-editor"
                          aria-label="Edit element text inline"
                          value={inlineEdit.value}
                          autoFocus
                          disabled={submitting}
                          style={{
                            left: inlineEdit.rect.x,
                            top: inlineEdit.rect.y,
                            width: Math.max(80, inlineEdit.rect.width),
                            height: Math.max(24, inlineEdit.rect.height),
                          }}
                          onFocus={(event) => event.currentTarget.select()}
                          onChange={(event) =>
                            setInlineEdit((prev) => (prev ? { ...prev, value: event.target.value } : null))
                          }
                          onPointerDown={(event) => event.stopPropagation()}
                          onPointerUp={(event) => event.stopPropagation()}
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault()
                              void commitInlineEdit()
                            } else if (event.key === 'Escape') {
                              event.preventDefault()
                              setInlineEdit(null)
                            }
                          }}
                        />
                      )}
                      {regionDrag?.frame === frame.name && (
                        <div
                          className="canvas-select-region"
                          style={{
                            left: Math.min(regionDrag.start.x, regionDrag.current.x),
                            top: Math.min(regionDrag.start.y, regionDrag.current.y),
                            width: Math.abs(regionDrag.current.x - regionDrag.start.x),
                            height: Math.abs(regionDrag.current.y - regionDrag.start.y),
                          }}
                        />
                      )}
                    </div>
                  )}
                  <div className="canvas-frame-pins">
                    {annotations
                      .filter((annotation) => annotation.frame === frame.file)
                      .map((annotation) => {
                        const tree = frozenTrees[frame.name] ?? null
                        const reconciled = reconcileCanvasPin(annotation, tree)
                        const pos = tree ? reconciled : { ...reconciled, detached: Boolean(detachedPinIds[annotation.id]) }
                        const status = annotation.status === 'sent' ? 'sent' : 'unsent'
                        const label = `#${annotation.id}: ${annotation.comment}${pos.detached ? ' (Detached)' : ''}`
                        const pinProps = {
                          className: 'canvas-pin',
                          'data-pin-id': annotation.id,
                          'data-pin-kind': annotation.kind,
                          'data-pin-status': status,
                          'data-detached': pos.detached ? 'true' : undefined,
                          title: label,
                          'aria-label': `Pin ${label}`,
                        }
                        if (status !== 'sent') {
                          return (
                            <span key={annotation.id} {...pinProps} style={{ left: pos.x, top: pos.y }}>
                              {annotation.id}
                            </span>
                          )
                        }
                        return (
                          <div key={annotation.id} className="canvas-pin-anchor" style={{ left: pos.x, top: pos.y }}>
                            <button
                              type="button"
                              {...pinProps}
                              aria-expanded={activePinId === annotation.id}
                              onPointerDown={(event) => event.stopPropagation()}
                              onClick={(event) => {
                                event.stopPropagation()
                                setActivePinId((prev) => (prev === annotation.id ? null : annotation.id))
                              }}
                            >
                              {annotation.id}
                            </button>
                            {activePinId === annotation.id && (
                              <div
                                className="canvas-pin-popover"
                                role="dialog"
                                aria-label={`Pin #${annotation.id}`}
                                onPointerDown={(event) => event.stopPropagation()}
                              >
                                <div className="canvas-pin-popover-head">
                                  <span className="canvas-pin-popover-id">#{annotation.id}</span>
                                  {pos.detached && <span className="panel-badge detached-badge">Detached</span>}
                                </div>
                                <p className="canvas-pin-popover-comment">{annotation.comment}</p>
                                <button
                                  type="button"
                                  className="canvas-banner-btn"
                                  onClick={() => {
                                    resolveAnnotation(annotation.id)
                                    setActivePinId(null)
                                  }}
                                >
                                  Resolve
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {frameMenu && (
        <div
          className="canvas-frame-menu"
          role="menu"
          aria-label={`Actions for ${frameMenu.frame.name}`}
          style={{ left: frameMenu.x, top: frameMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-menu-item"
            onClick={() => void handleDuplicateFrame(frameMenu.frame)}
          >
            Duplicate
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-menu-item"
            onClick={() => {
              setFrameDialog({ kind: 'rename', frame: frameMenu.frame, value: frameMenu.frame.name })
              setFrameMenu(null)
            }}
          >
            Rename…
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-menu-item"
            onClick={() => {
              setFrameDialog({ kind: 'width', frame: frameMenu.frame, value: String(frameMenu.frame.width) })
              setFrameMenu(null)
            }}
          >
            Set width…
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-menu-item"
            aria-expanded={frameMenu.showAgents}
            onClick={() => setFrameMenu((prev) => (prev ? { ...prev, showAgents: !prev.showAgents } : null))}
          >
            Send to Agent…
          </button>
          {frameMenu.showAgents && (
            <div className="canvas-frame-menu-submenu" role="group" aria-label="Choose Agent Panel">
              {panels.length === 0 ? (
                <div className="canvas-frame-menu-empty">No open Agent Panels</div>
              ) : (
                panels.map((panel) => (
                  <button
                    key={panel.id}
                    type="button"
                    role="menuitem"
                    className="canvas-frame-menu-item sub"
                    onClick={() => {
                      attachFrame(panel.id, frameMenu.frame.file)
                      if (dockHidden || minimizedPanelIds.includes(panel.id)) restorePanel(panel.id)
                      setFrameMenu(null)
                    }}
                  >
                    {panelOptionLabel({ sessionNames, sessions }, panel, dockHidden || minimizedPanelIds.includes(panel.id))}
                  </button>
                ))
              )}
            </div>
          )}
          <div className="canvas-frame-menu-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-menu-item danger"
            onClick={() => void handleDeleteFrame(frameMenu.frame)}
          >
            Delete
          </button>
        </div>
      )}

      {frameDialog && (
        <form
          className="canvas-annotation-popover"
          role="dialog"
          aria-label={frameDialog.kind === 'rename' ? 'Rename frame' : 'Set frame width'}
          onPointerDown={(event) => event.stopPropagation()}
          onSubmit={(event) => void submitFrameDialog(event)}
        >
          <div className="canvas-annotation-meta">
            <span className="canvas-annotation-kind">{frameDialog.kind === 'rename' ? 'Rename' : 'Width'}</span>
            <span className="canvas-annotation-target" title={frameDialog.frame.name}>
              {frameDialog.frame.name}
            </span>
          </div>
          {frameDialog.kind === 'rename' ? (
            <input
              type="text"
              className="canvas-annotation-input"
              aria-label="New frame name"
              value={frameDialog.value}
              autoFocus
              onChange={(event) => setFrameDialog({ ...frameDialog, value: event.target.value })}
            />
          ) : (
            <>
              <input
                type="number"
                className="canvas-annotation-input"
                aria-label="Frame width in pixels"
                min={MIN_FRAME_WIDTH}
                max={MAX_FRAME_WIDTH}
                value={frameDialog.value}
                autoFocus
                onChange={(event) => setFrameDialog({ ...frameDialog, value: event.target.value })}
              />
              <div className="canvas-width-presets" role="group" aria-label="Width presets">
                {FRAME_WIDTH_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="canvas-banner-btn"
                    onClick={() => setFrameDialog({ ...frameDialog, value: String(preset) })}
                  >
                    {preset}px
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="canvas-annotation-actions">
            <button type="button" className="canvas-banner-btn" onClick={() => setFrameDialog(null)}>
              Cancel
            </button>
            <button type="submit" className="canvas-banner-btn primary" disabled={!frameDialog.value.trim()}>
              {frameDialog.kind === 'rename' ? 'Rename' : 'Set width'}
            </button>
          </div>
        </form>
      )}

      {toastError && (
        <div className="canvas-toast" role="alert">
          <span>{toastError}</span>
          <button type="button" className="canvas-banner-btn" onClick={clearToastError}>
            Dismiss
          </button>
        </div>
      )}

      {pending && (
        <form
          className="canvas-annotation-popover"
          role="dialog"
          aria-label={popoverTab === 'text' ? 'Edit text' : popoverTab === 'colour' ? 'Edit colour' : 'Add annotation'}
          onSubmit={(event) => {
            if (popoverTab === 'colour') {
              event.preventDefault()
              return
            }
            void (popoverTab === 'text' ? submitTextEdit(event) : submitAnnotation(event))
          }}
        >
          <div className="canvas-annotation-meta">
            <span className="canvas-annotation-kind">{pending.target.kind}</span>
            <span className="canvas-annotation-target" title={pending.target.selector}>{pending.target.selector}</span>
          </div>
          {pending.target.kind === 'element' && (
            <div className="canvas-popover-tabs-row">
              <div className="canvas-popover-tabs" role="tablist" aria-label="Element action">
                <button
                  type="button"
                  role="tab"
                  aria-selected={popoverTab === 'comment'}
                  className={`canvas-popover-tab${popoverTab === 'comment' ? ' active' : ''}`}
                  onClick={() => setPopoverTab('comment')}
                >
                  Comment
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={popoverTab === 'text'}
                  className={`canvas-popover-tab${popoverTab === 'text' ? ' active' : ''}`}
                  onClick={() => setPopoverTab('text')}
                >
                  Text
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={popoverTab === 'colour'}
                  className={`canvas-popover-tab${popoverTab === 'colour' ? ' active' : ''}`}
                  onClick={() => setPopoverTab('colour')}
                >
                  Colour
                </button>
              </div>
              <button
                type="button"
                className="canvas-banner-btn danger"
                aria-label="Delete element"
                disabled={submitting}
                onClick={() => void handleDeleteElement()}
              >
                Delete
              </button>
            </div>
          )}
          {popoverTab === 'colour' && pending.target.kind === 'element' ? (
            <>
              {(['color', 'background-color'] as const).map((property) => {
                const label = property === 'color' ? 'Text colour' : 'Background colour'
                const draftValue = property === 'color' ? colorDraft : bgDraft
                const setDraftValue = property === 'color' ? setColorDraft : setBgDraft
                return (
                  <div key={property} className="canvas-colour-group">
                    <span className="canvas-colour-label">{label}</span>
                    {pending.frame.hasTokensCss ? (
                      designTokens.length > 0 ? (
                        <div className="canvas-token-swatches" role="group" aria-label={`${label} tokens`}>
                          {designTokens.map((token) => (
                            <button
                              key={token.name}
                              type="button"
                              className="canvas-token-swatch"
                              style={{ backgroundColor: token.value }}
                              title={`${token.name}: ${token.value}`}
                              aria-label={`Set ${label} to ${token.name}`}
                              disabled={submitting}
                              onClick={() => void handleStyleChange(property, `var(${token.name})`)}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="canvas-colour-empty">No colour tokens found in tokens.css.</p>
                      )
                    ) : (
                      <div className="canvas-colour-picker-row">
                        <input
                          type="color"
                          className="canvas-colour-picker"
                          aria-label={label}
                          value={draftValue}
                          disabled={submitting}
                          onChange={(event) => setDraftValue(event.target.value)}
                        />
                        <span className="canvas-colour-hex">{draftValue}</span>
                        <button
                          type="button"
                          className="canvas-banner-btn primary"
                          disabled={submitting}
                          onClick={() => void handleStyleChange(property, draftValue)}
                        >
                          Apply {property === 'color' ? 'text' : 'bg'}
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
              <div className="canvas-annotation-actions">
                <button type="button" className="canvas-banner-btn" onClick={dismissPending}>
                  Close
                </button>
              </div>
            </>
          ) : popoverTab === 'text' && pending.target.kind === 'element' ? (
            <>
              <input
                className="canvas-annotation-input"
                type="text"
                aria-label="Element text"
                placeholder="Element text…"
                value={textDraft}
                autoFocus
                onChange={(event) => setTextDraft(event.target.value)}
              />
              <div className="canvas-annotation-actions">
                <button type="button" className="canvas-banner-btn" onClick={dismissPending}>
                  Cancel
                </button>
                <button type="submit" className="canvas-banner-btn primary" disabled={submitting}>
                  Save text
                </button>
              </div>
            </>
          ) : (
            <>
              <input
                className="canvas-annotation-input"
                type="text"
                aria-label="Annotation comment"
                placeholder="Describe what to change…"
                value={comment}
                autoFocus
                onChange={(event) => setComment(event.target.value)}
              />
              <div className="canvas-annotation-actions">
                <button type="button" className="canvas-banner-btn" onClick={dismissPending}>
                  Cancel
                </button>
                <button type="submit" className="canvas-banner-btn primary" disabled={!comment.trim() || submitting}>
                  Add annotation
                </button>
              </div>
            </>
          )}
        </form>
      )}

      <div className="canvas-mode-switch" role="group" aria-label="Canvas mode">
        <button
          type="button"
          className={`canvas-mode-btn${canvasMode === 'interact' ? ' active' : ''}`}
          aria-pressed={canvasMode === 'interact'}
          onClick={() => setCanvasMode('interact')}
        >
          Interact
        </button>
        <button
          type="button"
          className={`canvas-mode-btn${canvasMode === 'select' ? ' active' : ''}`}
          aria-pressed={canvasMode === 'select'}
          onClick={() => setCanvasMode('select')}
        >
          Select
        </button>
      </div>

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
