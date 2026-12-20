import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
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
  const toggleDockHidden = useHarness((s) => s.toggleDockHidden)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuOpenRef = useRef(false)
  /** A still of the Target App, shown while the dropdown hides the native view. */
  const [still, setStill] = useState<string | null>(null)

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
    window.harness.stage.resume()
  }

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
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path
                  d="M3 4.5 6 7.5 9 4.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {hasNew && <span className="new-dot" />}
            </button>
          )}
          {menuOpen && <DetectedUrls entries={stageUrls.entries} current={stageUrls.current} onPick={pick} onClose={closeMenu} />}
        </div>
        {error && <span className="stage-error">{error}</span>}
        <button
          type="button"
          className="quiet dock-toggle"
          aria-label={dockHidden ? 'Show Dock' : 'Hide Dock'}
          title={dockHidden ? 'Show Dock (Ctrl+B)' : 'Hide Dock (Ctrl+B)'}
          onClick={toggleDockHidden}
        >
          {dockHidden ? 'Show Dock' : 'Hide Dock'}
        </button>
      </form>
      <div ref={viewport} className="stage-viewport">
        {still && <img className="stage-still" src={still} alt="" />}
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
