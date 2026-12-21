import { ChevronDown, Globe, MessageSquarePlus, PanelLeft, PanelRight, RotateCw } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { resolveTarget, type StageFreezeResult, type TreeNode } from '../../shared/annotations'
import type { StageUrlEntry } from '../../shared/stage-urls'
import { AGENT_NAMES } from '../agents'
import { useHarness } from '../store'
import { Tray } from './Tray'

/** How often an open dropdown re-checks which servers still answer. */
const SERVING_POLL_MS = 3000

/** The Stage: a URL bar over the native WebContentsView, which main positions on the viewport div. */
export function Stage() {
  const viewport = useRef<HTMLDivElement>(null)
  const stageUrls = useHarness((s) => s.stageUrls)
  const loadStageUrl = useHarness((s) => s.loadStageUrl)
  const dockHidden = useHarness((s) => s.dock.hidden)
  const dockSide = useHarness((s) => s.dock.side)
  const toggleDockHidden = useHarness((s) => s.toggleDockHidden)
  const annotations = useHarness((s) => s.annotations)
  const addAnnotation = useHarness((s) => s.addAnnotation)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuOpenRef = useRef(false)
  /** A still of the Target App, shown while the dropdown hides the native view. */
  const [still, setStill] = useState<string | null>(null)
  const [frozen, setFrozen] = useState<StageFreezeResult | null>(null)
  const [hovered, setHovered] = useState<TreeNode | null>(null)
  const [selected, setSelected] = useState<TreeNode | null>(null)
  const [comment, setComment] = useState('')
  const commentInput = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const report = () => {
      const { x, y, width, height } = element.getBoundingClientRect()
      window.harness.stage.setBounds({ x, y, width, height })
    }
    const observer = new ResizeObserver(report)
    observer.observe(element)
    window.addEventListener('resize', report)
    report()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    }
  }, [])

  // An auto-loaded URL shows in the pill too.
  useEffect(() => {
    if (stageUrls.current) setUrl(stageUrls.current)
  }, [stageUrls.current])

  async function load(event: FormEvent) {
    event.preventDefault()
    if (!url.trim()) return
    try {
      await loadStageUrl(url)
      setError(null)
    } catch {
      setError(`Not a URL: ${url}`)
    }
  }

  async function openMenu() {
    menuOpenRef.current = true
    setMenuOpen(true)
    const image = await window.harness.stage.pause()
    if (!menuOpenRef.current) {
      window.harness.stage.resume()
      return
    }
    setStill(image)
  }

  function closeMenu() {
    menuOpenRef.current = false
    setMenuOpen(false)
    setStill(null)
    useHarness.getState().markStageUrlsSeen()
    if (!frozen) window.harness.stage.resume()
  }

  async function toggleAnnotate() {
    if (frozen) {
      setFrozen(null)
      setHovered(null)
      setSelected(null)
      setComment('')
      window.harness.stage.resume()
      return
    }
    if (menuOpen) {
      menuOpenRef.current = false
      setMenuOpen(false)
      setStill(null)
    }
    const result = await window.harness.stage.freeze()
    if (!result) return
    setFrozen(result)
    setHovered(null)
    setSelected(null)
    setComment('')
  }

  function pointInViewport(event: MouseEvent<HTMLDivElement>): { x: number; y: number } {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function onOverlayMove(event: MouseEvent<HTMLDivElement>) {
    if (!frozen || selected) return
    setHovered(resolveTarget(frozen.tree, pointInViewport(event)))
  }

  function onOverlayClick(event: MouseEvent<HTMLDivElement>) {
    if (!frozen || selected) return
    const target = resolveTarget(frozen.tree, pointInViewport(event))
    if (!target) return
    setSelected(target)
    setHovered(target)
    setComment('')
    requestAnimationFrame(() => commentInput.current?.focus())
  }

  function submitAnnotation(event: FormEvent) {
    event.preventDefault()
    if (!frozen || !selected) return
    const text = comment.trim()
    if (!text) return
    addAnnotation({
      kind: 'element',
      selector: selected.selector,
      outerHtml: selected.outerHtml,
      rect: selected.rect,
      url: frozen.tree.url,
      viewport: frozen.tree.viewport,
      comment: text,
      snapshot: frozen.image,
    })
    setSelected(null)
    setComment('')
  }

  useEffect(() => {
    if (!frozen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (selected) {
        setSelected(null)
        setComment('')
      } else {
        setFrozen(null)
        setHovered(null)
        window.harness.stage.resume()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [frozen, selected])

  async function pick(entry: StageUrlEntry) {
    closeMenu()
    setError(null)
    await loadStageUrl(entry.url)
  }

  const hasNew = stageUrls.entries.some((entry) => entry.isNew)

  return (
    <section className="stage" aria-label="Stage">
      <form className="stage-toolbar" onSubmit={load}>
        <div className="url-field">
          <Globe className="url-globe" aria-hidden="true" />
          <input
            className="url-pill"
            aria-label="Stage URL"
            placeholder="Type a URL, e.g. localhost:5173"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          {stageUrls.entries.length > 0 && (
            <button
              type="button"
              className="url-menu-button"
              aria-label={hasNew ? 'Detected URLs (new)' : 'Detected URLs'}
              aria-expanded={menuOpen}
              onClick={() => (menuOpen ? closeMenu() : void openMenu())}
            >
              <ChevronDown aria-hidden="true" />
              {hasNew && <span className="new-dot" />}
            </button>
          )}
          {menuOpen && <DetectedUrls entries={stageUrls.entries} current={stageUrls.current} onPick={pick} onClose={closeMenu} />}
        </div>
        <button
          type="button"
          className="icon-button stage-reload"
          aria-label="Reload Stage"
          disabled={!stageUrls.current}
          title="Reload"
          onClick={() => window.harness.stage.reload()}
        >
          <RotateCw aria-hidden="true" />
        </button>
        {error && <span className="stage-error">{error}</span>}
        <button
          type="button"
          className={`icon-button annotate-toggle${frozen ? ' active' : ''}`}
          aria-label="Annotate"
          aria-pressed={Boolean(frozen)}
          disabled={!stageUrls.current}
          title={frozen ? 'Done annotating (Esc)' : 'Annotate an element'}
          onClick={() => void toggleAnnotate()}
        >
          <MessageSquarePlus aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-button dock-toggle"
          aria-label={dockHidden ? 'Show Dock' : 'Hide Dock'}
          aria-pressed={!dockHidden}
          title={dockHidden ? 'Show Dock (Ctrl+B)' : 'Hide Dock (Ctrl+B)'}
          onClick={toggleDockHidden}
        >
          {dockSide === 'left' ? <PanelLeft aria-hidden="true" /> : <PanelRight aria-hidden="true" />}
        </button>
      </form>
      <div ref={viewport} className="stage-viewport">
        {(frozen?.image ?? still) && <img className="stage-still" src={frozen?.image ?? still!} alt="" />}
        {frozen && (
          <div
            className="annotate-overlay"
            aria-label="Annotate overlay"
            onMouseMove={onOverlayMove}
            onMouseLeave={() => !selected && setHovered(null)}
            onClick={onOverlayClick}
          >
            {(selected ?? hovered) && (
              <div
                className="annotate-highlight"
                data-selected={Boolean(selected)}
                style={{
                  left: (selected ?? hovered)!.rect.x,
                  top: (selected ?? hovered)!.rect.y,
                  width: (selected ?? hovered)!.rect.width,
                  height: (selected ?? hovered)!.rect.height,
                }}
              />
            )}
            {annotations
              .filter((annotation) => annotation.url === frozen.tree.url)
              .map((annotation) => (
                <span
                  key={annotation.id}
                  className="annotate-pin"
                  style={{ left: annotation.rect.x, top: annotation.rect.y }}
                  title={annotation.comment}
                >
                  {annotation.id}
                </span>
              ))}
            {selected && (
              <form
                className="annotate-popover"
                role="dialog"
                aria-label="Add annotation"
                style={{
                  left: Math.min(Math.max(8, selected.rect.x), Math.max(8, frozen.tree.viewport.width - 280)),
                  top:
                    selected.rect.y + selected.rect.height + 120 < frozen.tree.viewport.height
                      ? selected.rect.y + selected.rect.height + 8
                      : Math.max(8, selected.rect.y - 108),
                }}
                onClick={(event) => event.stopPropagation()}
                onSubmit={submitAnnotation}
              >
                <div className="annotate-target" title={selected.selector}>
                  {selected.selector}
                </div>
                <input
                  ref={commentInput}
                  aria-label="Annotation comment"
                  placeholder="Describe what should change…"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                />
                <div className="annotate-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setSelected(null)
                      setComment('')
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="pill primary" disabled={!comment.trim()}>
                    Add
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
        {!stageUrls.current && (
          <p>
            Start your dev server and type its URL above,
            <br />
            or ask an Agent to start it: the first localhost URL it prints loads here.
          </p>
        )}
        <Tray />
      </div>
    </section>
  )
}

function DetectedUrls(props: {
  entries: StageUrlEntry[]
  current: string | null
  onPick(entry: StageUrlEntry): void
  onClose(): void
}) {
  const serving = useHarness((s) => s.serving)
  const checkServing = useHarness((s) => s.checkStageUrlsServing)
  const menu = useRef<HTMLDivElement>(null)
  const { onClose } = props

  useEffect(() => {
    void checkServing()
    const timer = setInterval(() => void checkServing(), SERVING_POLL_MS)
    return () => clearInterval(timer)
  }, [checkServing])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (!menu.current?.contains(target) && !target.closest('.url-menu-button')) onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  return (
    <div ref={menu} className="url-menu" role="dialog" aria-label="Detected URLs">
      <ul>
        {props.entries.map((entry) => {
          const stopped = serving[entry.url] === false
          return (
            <li key={entry.url}>
              <button
                type="button"
                className={`url-entry${stopped ? ' stopped' : ''}${entry.url === props.current ? ' current' : ''}`}
                onClick={() => props.onPick(entry)}
              >
                <span className="url-entry-url">
                  {entry.isNew && <span className="new-dot" aria-label="new" />}
                  {entry.url}
                </span>
                <span className="url-entry-meta">
                  <span className={`agent-dot ${entry.agent}`} />
                  {AGENT_NAMES[entry.agent]}
                  {entry.sessionId && <> · Session {entry.sessionId.slice(0, 8)}</>} · {formatTime(entry.detectedAt)}
                  {stopped && <> · Stopped</>}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function formatTime(at: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`
}
