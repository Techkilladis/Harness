import { ChevronDown, Globe, Link2, MessageSquarePlus, PanelLeft, PanelRight, Paperclip, Play, RotateCw, Square, Terminal, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { resolveAnnotationTarget, type OverlayPin } from '../../shared/annotations'
import type { RunCommand } from '../../shared/run-commands'
import type { StageUrlEntry } from '../../shared/stage-urls'
import { AGENT_NAMES } from '../agents'
import { panelOptionLabel, useHarness } from '../store'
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
  const minimizedPanelIds = useHarness((s) => s.dock.minimizedPanelIds)
  const toggleDockHidden = useHarness((s) => s.toggleDockHidden)
  const panels = useHarness((s) => s.panels)
  const focusedPanelId = useHarness((s) => s.focusedPanelId)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions)
  const annotations = useHarness((s) => s.annotations)
  const annotationTargetPanelId = useHarness((s) => s.annotationTargetPanelId)
  const addAnnotation = useHarness((s) => s.addAnnotation)
  const setDetachedPins = useHarness((s) => s.setDetachedPins)
  const setAnnotationTarget = useHarness((s) => s.setAnnotationTarget)
  const runCommands = useHarness((s) => s.runCommands)
  const runCommandSuggestions = useHarness((s) => s.runCommandSuggestions)
  const runCommandStates = useHarness((s) => s.runCommandStates)
  const consoleOpen = useHarness((s) => s.consoleOpen)
  const consoleHasError = useHarness((s) => s.consoleHasError)
  const toggleConsole = useHarness((s) => s.toggleConsole)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [runMenuOpen, setRunMenuOpen] = useState(false)
  const menuOpenRef = useRef(false)
  const runMenuOpenRef = useRef(false)
  /** A still of the Target App, shown while a dropdown hides the native view. */
  const [still, setStill] = useState<string | null>(null)
  const [annotating, setAnnotating] = useState(false)

  const pins: OverlayPin[] = annotations.map(({ id, kind, status, selector, rect, url, comment }) => ({
    id,
    kind,
    status: status ?? 'unsent',
    selector,
    rect,
    url,
    comment,
  }))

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
    if (runMenuOpen) closeRunMenu()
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

  async function openRunMenu() {
    if (menuOpen) closeMenu()
    runMenuOpenRef.current = true
    setRunMenuOpen(true)
    const image = await window.harness.stage.pause()
    if (!runMenuOpenRef.current) {
      window.harness.stage.resume()
      return
    }
    setStill(image)
  }

  function closeRunMenu() {
    runMenuOpenRef.current = false
    setRunMenuOpen(false)
    setStill(null)
    window.harness.stage.resume()
  }

  async function toggleAnnotate() {
    if (annotating) {
      setAnnotating(false)
      window.harness.stage.stopAnnotate()
      return
    }
    if (menuOpen) closeMenu()
    if (runMenuOpen) closeRunMenu()
    const ok = await window.harness.stage.startAnnotate(pins)
    if (ok) setAnnotating(true)
  }

  useEffect(() => {
    return window.harness.stage.onAnnotateEvent((event) => {
      if (event.type === 'exit') {
        setAnnotating(false)
        return
      }
      if (event.type === 'detached') {
        setDetachedPins(event.url, event.ids)
        return
      }
      addAnnotation(event.annotation)
    })
  }, [addAnnotation, setDetachedPins])

  useEffect(() => {
    if (!annotating) return
    window.harness.stage.setAnnotatePins(pins)
  }, [annotating, annotations])

  useEffect(() => {
    if (!annotating) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAnnotating(false)
      window.harness.stage.stopAnnotate()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [annotating])

  useEffect(() => {
    return () => {
      window.harness.stage.stopAnnotate()
    }
  }, [])

  async function pick(entry: StageUrlEntry) {
    closeMenu()
    setError(null)
    await loadStageUrl(entry.url)
  }

  const hasNew = stageUrls.entries.some((entry) => entry.isNew)
  const hasSuggestions = !runCommands.confirmed && runCommandSuggestions.length > 0
  const activeTarget = runCommands.commands.find((c) => c.id === runCommands.activeTargetId)
  const activeTargetStatus = activeTarget ? runCommandStates[activeTarget.id]?.status : undefined
  const resolvedTarget =
    resolveAnnotationTarget(
      annotationTargetPanelId,
      focusedPanelId,
      panels.map((p) => p.id),
    ) ?? ''
  const labelState = { sessionNames, sessions }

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
        <div className="run-commands-anchor">
          <button
            type="button"
            className="run-switcher-button"
            aria-label={hasSuggestions ? 'Run Commands (review suggestions)' : 'Target App switcher'}
            aria-expanded={runMenuOpen}
            onClick={() => (runMenuOpen ? closeRunMenu() : void openRunMenu())}
          >
            {activeTargetStatus && <span className={`run-status-dot ${activeTargetStatus}`} aria-hidden="true" />}
            <span>{hasSuggestions ? 'Confirm Run Commands' : (activeTarget?.name ?? 'Target App')}</span>
            {hasSuggestions && <span className="new-dot" aria-label="suggestions" />}
            <ChevronDown aria-hidden="true" />
          </button>
          {runMenuOpen && (
            <RunCommandsMenu
              suggestions={hasSuggestions ? runCommandSuggestions : null}
              currentUrl={url || stageUrls.current || ''}
              onClose={closeRunMenu}
            />
          )}
        </div>
        {error && <span className="stage-error">{error}</span>}
        <button
          type="button"
          className={`icon-button annotate-toggle${annotating ? ' active' : ''}`}
          aria-label="Annotate"
          aria-pressed={annotating}
          disabled={!stageUrls.current}
          title={annotating ? 'Done annotating (Esc)' : 'Annotate an element'}
          onClick={() => void toggleAnnotate()}
        >
          <MessageSquarePlus aria-hidden="true" />
        </button>
        {panels.length > 0 && (
          <select
            className="annotation-target-picker"
            aria-label="Annotation target"
            title="Send new annotations to"
            value={resolvedTarget}
            onChange={(event) => setAnnotationTarget(event.target.value || null)}
          >
            {panels.map((panel) => (
              <option key={panel.id} value={panel.id}>
                {panelOptionLabel(labelState, panel, dockHidden || minimizedPanelIds.includes(panel.id))}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className={`icon-button console-toggle${consoleOpen ? ' active' : ''}`}
          aria-label={consoleHasError ? 'Console (errors)' : 'Console'}
          aria-pressed={consoleOpen}
          title={consoleOpen ? 'Hide Console' : 'Show Console'}
          onClick={toggleConsole}
        >
          <Terminal aria-hidden="true" />
          {consoleHasError && <span className="error-dot" aria-label="error" />}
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
      {consoleOpen && <ConsoleDrawer targetPanelId={resolvedTarget || null} />}
    </section>
  )
}

function ConsoleDrawer({ targetPanelId }: { targetPanelId: string | null }) {
  const logs = useHarness((s) => s.consoleLogs)
  const clearConsole = useHarness((s) => s.clearConsole)
  const toggleConsole = useHarness((s) => s.toggleConsole)
  const attachConsoleLogs = useHarness((s) => s.attachConsoleLogs)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [logs.length])

  return (
    <section className="console-drawer" aria-label="Console drawer">
      <header className="console-drawer-header">
        <span className="console-drawer-title">Console</span>
        <span className="console-drawer-count">{logs.length}</span>
        <div className="console-drawer-actions">
          <button
            type="button"
            className="console-action"
            aria-label="Attach logs"
            disabled={logs.length === 0 || !targetPanelId}
            onClick={() => attachConsoleLogs(targetPanelId)}
          >
            <Paperclip aria-hidden="true" />
            <span>Attach logs</span>
          </button>
          <button
            type="button"
            className="icon-button console-icon-action"
            aria-label="Clear console"
            title="Clear console"
            disabled={logs.length === 0}
            onClick={clearConsole}
          >
            <Trash2 aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button console-icon-action"
            aria-label="Close console"
            title="Close console"
            onClick={toggleConsole}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      </header>
      <div ref={bodyRef} className="console-drawer-body" role="log" aria-live="polite">
        {logs.length === 0 ? (
          <p className="console-empty">No logs yet. Run Command output and browser console messages appear here.</p>
        ) : (
          logs.map((entry) => (
            <div key={entry.id} className={`console-line ${entry.level}`}>
              <span className="console-source">{entry.source}</span>
              <span className="console-text">{entry.text}</span>
            </div>
          ))
        )}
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

function RunCommandsMenu(props: {
  suggestions: RunCommand[] | null
  currentUrl: string
  onClose(): void
}) {
  const runCommands = useHarness((s) => s.runCommands)
  const runCommandStates = useHarness((s) => s.runCommandStates)
  const confirmRunCommands = useHarness((s) => s.confirmRunCommands)
  const dismissRunCommandSuggestions = useHarness((s) => s.dismissRunCommandSuggestions)
  const startRunCommand = useHarness((s) => s.startRunCommand)
  const stopRunCommand = useHarness((s) => s.stopRunCommand)
  const attachRunCommand = useHarness((s) => s.attachRunCommand)
  const selectTargetApp = useHarness((s) => s.selectTargetApp)
  const menu = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<string[]>(() => (props.suggestions ?? []).map((s) => s.id))
  const [attachUrl, setAttachUrl] = useState(props.currentUrl)
  const { onClose } = props

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (!menu.current?.contains(target) && !target.closest('.run-switcher-button')) onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  if (props.suggestions) {
    const toggle = (id: string) =>
      setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    return (
      <div ref={menu} className="url-menu run-menu" role="dialog" aria-label="Suggested Run Commands">
        <p className="run-menu-title">Suggested from package.json</p>
        <ul>
          {props.suggestions.map((cmd) => (
            <li key={cmd.id}>
              <label className="run-suggestion-row">
                <input type="checkbox" checked={selected.includes(cmd.id)} onChange={() => toggle(cmd.id)} />
                <span className="run-row-main">
                  <span className="run-row-name">{cmd.name}</span>
                  <span className="run-row-cmd">{cmd.command}</span>
                </span>
                <span className="run-kind-tag">{cmd.kind === 'service' ? 'Service' : 'Web'}</span>
              </label>
            </li>
          ))}
        </ul>
        <div className="run-menu-actions">
          <button
            type="button"
            className="run-action-button"
            onClick={() => {
              dismissRunCommandSuggestions()
              onClose()
            }}
          >
            Dismiss
          </button>
          <button
            type="button"
            className="run-action-button primary"
            disabled={selected.length === 0}
            onClick={() => {
              confirmRunCommands(selected)
            }}
          >
            Confirm ({selected.length})
          </button>
        </div>
      </div>
    )
  }

  return (
    <div ref={menu} className="url-menu run-menu" role="dialog" aria-label="Target App switcher">
      <ul>
        {runCommands.commands.map((cmd) => {
          const state = runCommandStates[cmd.id]
          const status = state?.status ?? 'stopped'
          const isActive = runCommands.activeTargetId === cmd.id
          const isLive = status === 'running' || status === 'attached'
          return (
            <li key={cmd.id} className={`run-entry${isActive ? ' current' : ''}`}>
              <button
                type="button"
                className="run-entry-select"
                onClick={() => {
                  void selectTargetApp(cmd.id)
                  onClose()
                }}
              >
                <span className={`run-status-dot ${status}`} aria-label={status} />
                <span className="run-row-main">
                  <span className="run-row-name">{cmd.name}</span>
                  <span className="run-row-cmd">
                    {state?.url ?? cmd.command}
                    {status === 'attached' ? ' · Attached' : status === 'failed' ? ' · Failed' : ''}
                  </span>
                </span>
                <span className="run-kind-tag">{cmd.kind === 'service' ? 'Service' : 'Web'}</span>
              </button>
              <div className="run-entry-controls">
                {isLive ? (
                  <button
                    type="button"
                    className="run-action-button"
                    aria-label={`Stop ${cmd.name}`}
                    onClick={() => void stopRunCommand(cmd.id)}
                  >
                    <Square aria-hidden="true" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    className="run-action-button"
                    aria-label={`Run ${cmd.name}`}
                    onClick={() => void startRunCommand(cmd.id)}
                  >
                    <Play aria-hidden="true" />
                    Run
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <div className="run-attach-row">
        <input
          className="run-attach-input"
          aria-label="Attach URL"
          placeholder="http://localhost:5173"
          value={attachUrl}
          onChange={(event) => setAttachUrl(event.target.value)}
        />
        <button
          type="button"
          className="run-action-button"
          disabled={!attachUrl.trim()}
          onClick={() => {
            const targetId = runCommands.activeTargetId ?? runCommands.commands[0]?.id ?? 'attached'
            void attachRunCommand(targetId, attachUrl)
            onClose()
          }}
        >
          <Link2 aria-hidden="true" />
          Attach
        </button>
      </div>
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
