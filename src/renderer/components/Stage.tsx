import { ChevronDown, Circle, Globe, Link2, ListChecks, MessageSquarePlus, Mic, MicOff, Monitor, PanelLeft, PanelRight, Paperclip, Pause, Pencil, Play, Plus, RotateCw, Smartphone, Square, Terminal, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import {
  androidTargetUrl,
  findRestartableAndroidCommand,
  type AndroidDeviceInfo,
} from '../../shared/android-stage'
import { resolveAnnotationTarget, type OverlayPin } from '../../shared/annotations'
import { formatCheckSummary, type CheckDefinition } from '../../shared/checks'
import {
  computeRecordingElapsedMs,
  encodePcmWav,
  EVENT_KEYFRAME_OFFSET_SEC,
  formatRecordingTimer,
  getRecordingLimitState,
  KEYFRAME_MAX_WIDTH,
  RECORDING_MAX_SEC,
  resolveRecordingTargetPanel,
  type ClickRing,
  type ContextPack,
  type RecordingEvent,
  type StillFrameInput,
} from '../../shared/recording'
import type { RunCommand, RunCommandKind } from '../../shared/run-commands'
import type { StageUrlEntry } from '../../shared/stage-urls'
import {
  findRestartableWindowsCommand,
  windowsTargetUrl,
  type WindowsWindowInfo,
} from '../../shared/windows-stage'
import { AGENT_NAMES } from '../agents'
import { panelOptionLabel, useHarness, useStageAnnotations } from '../store'
import { AndroidStageViewport } from './AndroidStageViewport'
import { Canvas } from './Canvas'
import { RecordingChip } from './RecordingChip'
import { Tray } from './Tray'
import { WindowsMirrorAnnotate } from './WindowsMirrorAnnotate'

const RUN_KIND_LABEL: Record<RunCommandKind, string> = {
  web: 'Web',
  service: 'Service',
  windows: 'Windows',
  android: 'Android',
}

/** How often an open dropdown re-checks which servers still answer. */
const SERVING_POLL_MS = 3000

interface RecordSession {
  captureId: string
  url?: string
  hooksFailed: boolean
  physicalTouchesNotCaptured: boolean
  startedAt: number
  paused: boolean
  pausedAt: number | null
  totalPausedMs: number
  autoStopping: boolean
  stillFrames: StillFrameInput[]
  events: RecordingEvent[]
  eventTimers: number[]
  recorder: MediaRecorder | null
  chunks: Blob[]
  stream: MediaStream | null
  canvasStream: MediaStream | null
  audioStream: MediaStream | null
  audioContext: AudioContext | null
  audioProcessor: ScriptProcessorNode | null
  audioChunks: Float32Array[]
  audioSampleRate: number
  drawTimer: number | null
  stillTimer: number | null
  videoEl: HTMLVideoElement | null
}

function teardownAudio(
  audioStream: MediaStream | null,
  audioContext: AudioContext | null,
  audioProcessor: ScriptProcessorNode | null,
): void {
  audioProcessor?.disconnect()
  audioStream?.getTracks().forEach((t) => t.stop())
  if (audioContext && audioContext.state !== 'closed') {
    void audioContext.close().catch(() => undefined)
  }
}

function teardownRecordSession(session: RecordSession): void {
  if (session.drawTimer !== null) window.clearInterval(session.drawTimer)
  if (session.stillTimer !== null) window.clearInterval(session.stillTimer)
  for (const timer of session.eventTimers) window.clearTimeout(timer)
  session.eventTimers.length = 0
  session.canvasStream?.getTracks().forEach((t) => t.stop())
  session.stream?.getTracks().forEach((t) => t.stop())
  teardownAudio(session.audioStream, session.audioContext, session.audioProcessor)
  session.videoEl?.pause()
}

/** The Stage: a URL bar over the native WebContentsView, which main positions on the viewport div. */
export function Stage() {
  const viewport = useRef<HTMLDivElement>(null)
  const stageUrls = useHarness((s) => s.stageUrls)
  const stageMode = useHarness((s) => s.stageMode)
  const setStageMode = useHarness((s) => s.setStageMode)
  const loadStageUrl = useHarness((s) => s.loadStageUrl)
  const dockHidden = useHarness((s) => s.dock.hidden)
  const dockSide = useHarness((s) => s.dock.side)
  const minimizedPanelIds = useHarness((s) => s.dock.minimizedPanelIds)
  const toggleDockHidden = useHarness((s) => s.toggleDockHidden)
  const panels = useHarness((s) => s.panels)
  const focusedPanelId = useHarness((s) => s.focusedPanelId)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions)
  const windowsTarget = useHarness((s) => s.windowsTarget)
  const windowsStageStatus = useHarness((s) => s.windowsStageStatus)
  const windowsMirrorUrl = useHarness((s) => s.windowsMirrorUrl)
  const windowsStageReason = useHarness((s) => s.windowsStageReason)
  const windowsRestartNeeded = useHarness((s) => s.windowsRestartNeeded)
  const attachWindowsWindow = useHarness((s) => s.attachWindowsWindow)
  const detachWindowsWindow = useHarness((s) => s.detachWindowsWindow)
  const restartWindowsTarget = useHarness((s) => s.restartWindowsTarget)
  const [winPickerOpen, setWinPickerOpen] = useState(false)
  const [winList, setWinList] = useState<WindowsWindowInfo[]>([])
  const [winFrozenMirror, setWinFrozenMirror] = useState<string | null>(null)
  const winPopoverOpenRef = useRef(false)
  const androidDevice = useHarness((s) => s.androidDevice)
  const androidStageStatus = useHarness((s) => s.androidStageStatus)
  const androidStageReason = useHarness((s) => s.androidStageReason)
  const androidVideoSize = useHarness((s) => s.androidVideoSize)
  const androidRestartNeeded = useHarness((s) => s.androidRestartNeeded)
  const attachAndroidDevice = useHarness((s) => s.attachAndroidDevice)
  const detachAndroidDevice = useHarness((s) => s.detachAndroidDevice)
  const restartAndroidTarget = useHarness((s) => s.restartAndroidTarget)
  const [androidPickerOpen, setAndroidPickerOpen] = useState(false)
  const [androidList, setAndroidList] = useState<AndroidDeviceInfo[]>([])
  const [androidFrozenFrame, setAndroidFrozenFrame] = useState<string | null>(null)
  const androidCanvasRef = useRef<HTMLCanvasElement>(null)
  const annotations = useStageAnnotations()
  const annotationTargetPanelId = useHarness((s) => s.annotationTargetPanelId)
  const addAnnotation = useHarness((s) => s.addAnnotation)
  const setDetachedPins = useHarness((s) => s.setDetachedPins)
  const setAnnotationTarget = useHarness((s) => s.setAnnotationTarget)
  const runCommands = useHarness((s) => s.runCommands)
  const runCommandSuggestions = useHarness((s) => s.runCommandSuggestions)
  const runCommandStates = useHarness((s) => s.runCommandStates)
  const checks = useHarness((s) => s.checks)
  const checkSuggestions = useHarness((s) => s.checkSuggestions)
  const consoleOpen = useHarness((s) => s.consoleOpen)
  const consoleHasError = useHarness((s) => s.consoleHasError)
  const toggleConsole = useHarness((s) => s.toggleConsole)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [runMenuOpen, setRunMenuOpen] = useState(false)
  const [checksMenuOpen, setChecksMenuOpen] = useState(false)
  const menuOpenRef = useRef(false)
  const runMenuOpenRef = useRef(false)
  const checksMenuOpenRef = useRef(false)
  /** A still of the Target App, shown while a dropdown hides the native view. */
  const project = useHarness((s) => s.project)
  const addRecording = useHarness((s) => s.addRecording)
  const replaceRecording = useHarness((s) => s.replaceRecording)
  const discardRecording = useHarness((s) => s.discardRecording)
  const addUnassignedRecording = useHarness((s) => s.addUnassignedRecording)
  const replaceUnassignedRecording = useHarness((s) => s.replaceUnassignedRecording)
  const unassignedRecordings = useHarness((s) => s.unassignedRecordings)
  const discardUnassignedRecording = useHarness((s) => s.discardUnassignedRecording)
  const [still, setStill] = useState<string | null>(null)
  const [annotating, setAnnotating] = useState(false)
  const [recording, setRecording] = useState(false)
  const [recordingPaused, setRecordingPaused] = useState(false)
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0)
  const [recordingBusy, setRecordingBusy] = useState(false)
  useEffect(() => {
    window.harness.update.setBusy('recording', recording || recordingBusy)
    return () => window.harness.update.setBusy('recording', false)
  }, [recording, recordingBusy])
  const [micMuted, setMicMuted] = useState(false)
  const [micDeviceId, setMicDeviceId] = useState<string | null>(null)
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([])
  const micMutedRef = useRef(false)
  const recordSessionRef = useRef<RecordSession | null>(null)
  const recordingStartingRef = useRef(false)
  const mountedRef = useRef(true)
  const popoverOpenRef = useRef(false)
  const toggleRecordingRef = useRef<() => void>(() => undefined)
  const discardRecordingRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    micMutedRef.current = micMuted
    const session = recordSessionRef.current
    if (session?.audioStream) {
      const enabled = !micMuted && !session.paused
      for (const track of session.audioStream.getAudioTracks()) track.enabled = enabled
    }
  }, [micMuted])

  useEffect(() => {
    void window.harness.recording.getMicDevice().then((saved) => {
      if (saved) setMicDeviceId(saved)
    }).catch(() => undefined)
    if (!navigator.mediaDevices?.enumerateDevices) return
    const refresh = () => {
      void navigator.mediaDevices.enumerateDevices()
        .then((list) => setAudioDevices(list.filter((d) => d.kind === 'audioinput')))
        .catch(() => undefined)
    }
    refresh()
    navigator.mediaDevices.addEventListener?.('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener?.('devicechange', refresh)
  }, [])

  function selectMicDevice(nextId: string) {
    const normalized = nextId || null
    setMicDeviceId(normalized)
    void window.harness.recording.setMicDevice(normalized).catch(() => undefined)
  }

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
    if (stageMode === 'canvas') {
      window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      window.harness.windowsStage.sync({ x: 0, y: 0, width: 0, height: 0 }, false)
      return
    }
    const element = viewport.current
    if (!element) return
    const report = () => {
      const { x, y, width, height } = element.getBoundingClientRect()
      if (windowsTarget) {
        window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
        window.harness.windowsStage.sync({ x, y, width, height }, !annotating && !winPickerOpen && !androidPickerOpen && !runMenuOpen && !checksMenuOpen && !menuOpen)
      } else if (androidDevice) {
        window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      } else {
        window.harness.stage.setBounds({ x, y, width, height })
      }
    }
    const observer = new ResizeObserver(report)
    observer.observe(element)
    window.addEventListener('resize', report)
    report()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
      window.harness.windowsStage.sync({ x: 0, y: 0, width: 0, height: 0 }, false)
    }
  }, [stageMode, windowsTarget, androidDevice, annotating, winPickerOpen, androidPickerOpen, runMenuOpen, checksMenuOpen, menuOpen])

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
    if (checksMenuOpen) closeChecksMenu()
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
    if (checksMenuOpen) closeChecksMenu()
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

  async function openChecksMenu() {
    if (menuOpen) closeMenu()
    if (runMenuOpen) closeRunMenu()
    checksMenuOpenRef.current = true
    setChecksMenuOpen(true)
    const image = await window.harness.stage.pause()
    if (!checksMenuOpenRef.current) {
      window.harness.stage.resume()
      return
    }
    setStill(image)
  }

  function closeChecksMenu() {
    checksMenuOpenRef.current = false
    setChecksMenuOpen(false)
    setStill(null)
    window.harness.stage.resume()
  }

  function exitAnnotate() {
    setAnnotating(false)
    setWinFrozenMirror(null)
    setAndroidFrozenFrame(null)
    if (!windowsTarget && !androidDevice) window.harness.stage.stopAnnotate()
  }

  async function toggleAnnotate() {
    if (annotating) {
      exitAnnotate()
      return
    }
    if (menuOpen) closeMenu()
    if (runMenuOpen) closeRunMenu()
    if (checksMenuOpen) closeChecksMenu()
    if (windowsTarget) {
      const frozen = await window.harness.windowsStage.freeze().catch(() => null)
      setWinFrozenMirror(frozen)
      setAnnotating(true)
      return
    }
    if (androidDevice) {
      let frozen: string | null = null
      try {
        frozen = androidCanvasRef.current?.toDataURL('image/png') ?? null
      } catch {
        frozen = null
      }
      setAndroidFrozenFrame(frozen)
      void window.harness.androidStage.freeze().catch(() => undefined)
      setAnnotating(true)
      return
    }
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
    if (!annotating || windowsTarget || androidDevice) return
    window.harness.stage.setAnnotatePins(pins)
  }, [annotating, annotations, windowsTarget, androidDevice])

  useEffect(() => {
    if (!annotating) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || winPopoverOpenRef.current) return
      exitAnnotate()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [annotating, windowsTarget, androidDevice])

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => {
      const session = recordSessionRef.current
      if (!session) return
      const elapsed = computeRecordingElapsedMs({
        startedAt: session.startedAt,
        now: Date.now(),
        pausedAt: session.pausedAt,
        totalPausedMs: session.totalPausedMs,
      })
      setRecordingElapsedMs(elapsed)
      if (!session.paused && !session.autoStopping && getRecordingLimitState(elapsed) === 'max') {
        session.autoStopping = true
        toggleRecordingRef.current()
      }
    }, 250)
    return () => window.clearInterval(timer)
  }, [recording])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyR') {
        event.preventDefault()
        toggleRecordingRef.current()
        return
      }
      if (event.key === 'Escape' && recordSessionRef.current && !popoverOpenRef.current) {
        event.preventDefault()
        discardRecordingRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    return window.harness.recording.onInputEvent((inputEvent) => {
      const session = recordSessionRef.current
      if (!session || session.paused || session.hooksFailed) return
      const { timestampMs, ...eventFields } = inputEvent
      const timeSec =
        computeRecordingElapsedMs({
          startedAt: session.startedAt,
          now: timestampMs ?? Date.now(),
          pausedAt: session.pausedAt,
          totalPausedMs: session.totalPausedMs,
        }) / 1000
      session.events.push({ timeSec, ...eventFields })
      const clickRing: ClickRing | undefined =
        inputEvent.kind === 'click' && typeof inputEvent.x === 'number' && typeof inputEvent.y === 'number'
          ? {
              x: inputEvent.x,
              y: inputEvent.y,
              ...(typeof inputEvent.viewportWidth === 'number' ? { viewportWidth: inputEvent.viewportWidth } : {}),
              ...(typeof inputEvent.viewportHeight === 'number' ? { viewportHeight: inputEvent.viewportHeight } : {}),
            }
          : undefined
      const captureEventStill = (atTimeSec: number) => {
        void captureActiveStill()
          .then((dataUrl) => {
            if (!dataUrl || recordSessionRef.current?.captureId !== session.captureId) return
            session.stillFrames.push({
              timeSec: atTimeSec,
              dataUrl,
              reason: 'event',
              ...(clickRing ? { clickRing } : {}),
            })
          })
          .catch(() => undefined)
      }
      captureEventStill(Math.max(0, timeSec - EVENT_KEYFRAME_OFFSET_SEC))
      const afterTimer = window.setTimeout(() => {
        captureEventStill(timeSec + EVENT_KEYFRAME_OFFSET_SEC)
      }, Math.round(EVENT_KEYFRAME_OFFSET_SEC * 1000))
      session.eventTimers.push(afterTimer)
    })
  }, [])

  function togglePauseRecording() {
    const session = recordSessionRef.current
    if (!session) return
    const now = Date.now()
    if (!session.paused) {
      session.paused = true
      session.pausedAt = now
      if (session.recorder?.state === 'recording') session.recorder.pause()
      if (session.audioStream) {
        for (const track of session.audioStream.getAudioTracks()) track.enabled = false
      }
      setRecordingPaused(true)
      setRecordingElapsedMs(
        computeRecordingElapsedMs({
          startedAt: session.startedAt,
          now,
          pausedAt: session.pausedAt,
          totalPausedMs: session.totalPausedMs,
        }),
      )
      void window.harness.recording.setPaused(true).catch(() => undefined)
      return
    }
    if (session.pausedAt !== null) {
      session.totalPausedMs += Math.max(0, now - session.pausedAt)
    }
    session.paused = false
    session.pausedAt = null
    if (session.recorder?.state === 'paused') session.recorder.resume()
    if (session.audioStream) {
      for (const track of session.audioStream.getAudioTracks()) track.enabled = !micMutedRef.current
    }
    setRecordingPaused(false)
    void window.harness.recording.setPaused(false).catch(() => undefined)
  }

  function captureActiveStill(): Promise<string | null> {
    if (useHarness.getState().androidDevice && androidCanvasRef.current) {
      try {
        return Promise.resolve(androidCanvasRef.current.toDataURL('image/png'))
      } catch {
        return Promise.resolve(null)
      }
    }
    return window.harness.recording.captureStill().catch(() => null)
  }

  function discardActiveRecording() {
    const session = recordSessionRef.current
    if (!session) return
    recordSessionRef.current = null
    setRecording(false)
    setRecordingPaused(false)
    setRecordingElapsedMs(0)
    if (session.recorder && session.recorder.state !== 'inactive') {
      session.recorder.stop()
    }
    teardownRecordSession(session)
    const activeProject = useHarness.getState().project
    if (activeProject) {
      void window.harness.recording.discard(activeProject, session.captureId).catch(() => undefined)
    }
  }

  async function toggleRecording() {
    if (recordingBusy) return
    const state = useHarness.getState()
    const activeProject = state.project
    const activeUrl = state.stageUrls.current
    const session = recordSessionRef.current
    if (session) {
      if (!activeProject) return
      recordSessionRef.current = null
      setRecording(false)
      setRecordingPaused(false)
      setRecordingBusy(true)
      try {
        const durationSec = Math.max(
          0.1,
          computeRecordingElapsedMs({
            startedAt: session.startedAt,
            now: Date.now(),
            pausedAt: session.pausedAt,
            totalPausedMs: session.totalPausedMs,
          }) / 1000,
        )
        const lastStill = await captureActiveStill()
        if (lastStill) session.stillFrames.push({ timeSec: durationSec, dataUrl: lastStill })

        let videoBytes: Uint8Array | undefined
        if (session.recorder && session.recorder.state !== 'inactive') {
          await new Promise<void>((resolve) => {
            session.recorder!.addEventListener('stop', () => resolve(), { once: true })
            session.recorder!.stop()
          })
        }
        if (session.chunks.length > 0) {
          const blob = new Blob(session.chunks, { type: 'video/webm' })
          videoBytes = new Uint8Array(await blob.arrayBuffer())
        }
        const wavBytes =
          session.audioChunks.length > 0
            ? encodePcmWav(session.audioChunks, session.audioSampleRate)
            : undefined
        teardownRecordSession(session)

        // Attach a Processing… chip immediately so Send can queue until the pack is ready.
        const target = resolveRecordingTargetPanel(
          state.focusedPanelId,
          state.lastFocusedPanelId,
          state.panels.map((p) => p.id),
        )
        const attach = {
          add: (p: ContextPack) => (target ? addRecording(target, p) : addUnassignedRecording(p)),
          replace: (p: ContextPack) =>
            target ? replaceRecording(target, session.captureId, p) : replaceUnassignedRecording(session.captureId, p),
          discard: () =>
            target ? void discardRecording(target, session.captureId) : void discardUnassignedRecording(session.captureId),
        }
        attach.add({
          id: session.captureId,
          dir: '',
          durationSec,
          ...(session.url ? { url: session.url } : {}),
          keyframes: [],
          transcript: [],
          events: [],
          contextMd: '',
          contextMdPath: '',
          createdAt: Date.now(),
          status: 'processing',
        })

        try {
          const pack = await window.harness.recording.stop({
            folder: activeProject,
            captureId: session.captureId,
            durationSec,
            ...(session.url ? { url: session.url } : {}),
            ...(videoBytes ? { videoBytes } : {}),
            ...(wavBytes ? { wavBytes } : {}),
            stillFrames: session.stillFrames,
            ...(session.events.length > 0 ? { events: session.events } : {}),
            ...(session.hooksFailed ? { hooksFailed: true } : {}),
            ...(session.physicalTouchesNotCaptured ? { physicalTouchesNotCaptured: true } : {}),
          })
          attach.replace(pack)
        } catch (err) {
          attach.discard()
          throw err
        }
      } finally {
        setRecordingBusy(false)
        setRecordingElapsedMs(0)
      }
      return
    }

    if (recordingStartingRef.current) return
    const effectiveUrl = state.windowsTarget
      ? windowsTargetUrl(state.windowsTarget)
      : state.androidDevice
        ? androidTargetUrl(state.androidDevice)
        : activeUrl
    if (!activeProject || !effectiveUrl) return
    if (menuOpen) closeMenu()
    if (runMenuOpen) closeRunMenu()
    if (checksMenuOpen) closeChecksMenu()
    if (annotating) exitAnnotate()

    recordingStartingRef.current = true
    let started: Awaited<ReturnType<typeof window.harness.recording.start>>
    try {
      started = await window.harness.recording.start(activeProject)
    } finally {
      recordingStartingRef.current = false
    }
    if (!mountedRef.current) {
      void window.harness.recording.discard(activeProject, started.captureId).catch(() => undefined)
      return
    }

    const startedAt = Date.now()
    const newSession: RecordSession = {
      captureId: started.captureId,
      url: effectiveUrl,
      hooksFailed: Boolean(started.hooksFailed),
      physicalTouchesNotCaptured: Boolean(started.physicalTouchesNotCaptured),
      startedAt,
      paused: false,
      pausedAt: null,
      totalPausedMs: 0,
      autoStopping: false,
      stillFrames: [],
      events: [],
      eventTimers: [],
      recorder: null,
      chunks: [],
      stream: null,
      canvasStream: null,
      audioStream: null,
      audioContext: null,
      audioProcessor: null,
      audioChunks: [],
      audioSampleRate: 16000,
      drawTimer: null,
      stillTimer: null,
      videoEl: null,
    }
    recordSessionRef.current = newSession
    setRecordingPaused(false)
    setRecordingElapsedMs(0)
    setRecording(true)

    const isCancelled = () => !mountedRef.current || recordSessionRef.current?.captureId !== newSession.captureId

    try {
      const firstStill = await captureActiveStill()
      if (isCancelled()) return
      if (firstStill) newSession.stillFrames.push({ timeSec: 0, dataUrl: firstStill })

      // Mic is on by default; gracefully degrades when no mic is available (e.g., headless E2E).
      try {
        newSession.audioStream = await navigator.mediaDevices.getUserMedia({
          audio: micDeviceId ? { deviceId: { ideal: micDeviceId } } : true,
          video: false,
        })
        if (isCancelled()) {
          teardownRecordSession(newSession)
          return
        }
        for (const track of newSession.audioStream.getAudioTracks()) track.enabled = !micMutedRef.current
        newSession.audioContext = new AudioContext({ sampleRate: 16000 })
        newSession.audioSampleRate = newSession.audioContext.sampleRate
        const source = newSession.audioContext.createMediaStreamSource(newSession.audioStream)
        newSession.audioProcessor = newSession.audioContext.createScriptProcessor(4096, 1, 1)
        newSession.audioProcessor.onaudioprocess = (event) => {
          if (recordSessionRef.current?.captureId !== newSession.captureId || recordSessionRef.current.paused) return
          const input = event.inputBuffer.getChannelData(0)
          // Push silence while muted so transcript timestamps stay aligned with the video clock.
          newSession.audioChunks.push(micMutedRef.current ? new Float32Array(input.length) : new Float32Array(input))
        }
        source.connect(newSession.audioProcessor)
        newSession.audioProcessor.connect(newSession.audioContext.destination)
      } catch {
        teardownAudio(newSession.audioStream, newSession.audioContext, newSession.audioProcessor)
        newSession.audioStream = null
        newSession.audioContext = null
        newSession.audioProcessor = null
      }
      if (isCancelled()) {
        teardownRecordSession(newSession)
        return
      }

      if (started.sourceId) {
        try {
          newSession.stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: started.sourceId,
              },
            } as unknown as MediaTrackConstraints,
          })
          if (isCancelled()) {
            teardownRecordSession(newSession)
            return
          }
          const crop = started.cropBounds
          if (crop.width > 0 && crop.height > 0) {
            const videoEl = document.createElement('video')
            videoEl.srcObject = newSession.stream
            videoEl.muted = true
            newSession.videoEl = videoEl
            await videoEl.play()
            if (isCancelled()) {
              teardownRecordSession(newSession)
              return
            }
            const srcW = started.fullSource ? videoEl.videoWidth || crop.width : crop.width
            const srcH = started.fullSource ? videoEl.videoHeight || crop.height : crop.height
            const scale = Math.min(1, KEYFRAME_MAX_WIDTH / Math.max(1, srcW))
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(2, Math.round(srcW * scale))
            canvas.height = Math.max(2, Math.round(srcH * scale))
            const ctx = canvas.getContext('2d')
            const dpr = window.devicePixelRatio || 1
            newSession.drawTimer = window.setInterval(() => {
              if (!ctx || !videoEl || videoEl.readyState < 2 || recordSessionRef.current?.paused) return
              if (started.fullSource) {
                ctx.drawImage(
                  videoEl,
                  0,
                  0,
                  videoEl.videoWidth || srcW,
                  videoEl.videoHeight || srcH,
                  0,
                  0,
                  canvas.width,
                  canvas.height,
                )
              } else {
                ctx.drawImage(videoEl, crop.x * dpr, crop.y * dpr, crop.width * dpr, crop.height * dpr, 0, 0, canvas.width, canvas.height)
              }
            }, 100)
            newSession.canvasStream = canvas.captureStream(10)
            const recorder = new MediaRecorder(newSession.canvasStream, { mimeType: 'video/webm' })
            recorder.ondataavailable = (event) => {
              if (event.data.size > 0) newSession.chunks.push(event.data)
            }
            recorder.start(250)
            newSession.recorder = recorder
          }
        } catch {
          // Headless/E2E or denied desktop capture falls back to periodic Stage still keyframes.
        }
      }
      if (isCancelled()) {
        teardownRecordSession(newSession)
        return
      }

      newSession.stillTimer = window.setInterval(() => {
        const current = recordSessionRef.current
        if (!current || current.paused || current.captureId !== newSession.captureId) return
        void captureActiveStill().then((dataUrl) => {
          const live = recordSessionRef.current
          if (dataUrl && live?.captureId === newSession.captureId && !live.paused) {
            live.stillFrames.push({
              timeSec:
                computeRecordingElapsedMs({
                  startedAt: live.startedAt,
                  now: Date.now(),
                  pausedAt: live.pausedAt,
                  totalPausedMs: live.totalPausedMs,
                }) / 1000,
              dataUrl,
            })
          }
        }).catch(() => undefined)
      }, 1500)
    } catch {
      if (recordSessionRef.current?.captureId === newSession.captureId) {
        discardActiveRecording()
      } else {
        teardownRecordSession(newSession)
        void window.harness.recording.discard(activeProject, newSession.captureId).catch(() => undefined)
      }
    }
  }

  toggleRecordingRef.current = () => {
    void toggleRecording()
  }
  discardRecordingRef.current = discardActiveRecording

  async function handleRecordingPopoverChange(open: boolean) {
    if (popoverOpenRef.current === open) return
    popoverOpenRef.current = open
    if (open) {
      const image = await window.harness.stage.pause()
      if (!popoverOpenRef.current) {
        window.harness.stage.resume()
        return
      }
      setStill(image)
    } else {
      setStill(null)
      window.harness.stage.resume()
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      window.harness.stage.stopAnnotate()
      if (recordSessionRef.current) teardownRecordSession(recordSessionRef.current)
    }
  }, [])

  async function pick(entry: StageUrlEntry) {
    closeMenu()
    setError(null)
    await loadStageUrl(entry.url)
  }

  const hasNew = stageUrls.entries.some((entry) => entry.isNew)
  const hasSuggestions = !runCommands.confirmed && runCommandSuggestions.length > 0
  const hasCheckSuggestions = !checks.confirmed && checkSuggestions.length > 0
  const activeTarget = runCommands.commands.find((c) => c.id === runCommands.activeTargetId)
  const activeTargetStatus = activeTarget ? runCommandStates[activeTarget.id]?.status : undefined
  const hasWindowsRestart =
    findRestartableWindowsCommand(runCommands.commands, runCommandStates, runCommands.activeTargetId) !== null
  const hasAndroidRestart =
    findRestartableAndroidCommand(runCommands.commands, runCommandStates, runCommands.activeTargetId) !== null
  const showAndroidRestart = hasAndroidRestart && (Boolean(androidDevice) || !hasWindowsRestart)
  const showWindowsRestart = hasWindowsRestart && !showAndroidRestart
  const showRestart = showWindowsRestart || showAndroidRestart
  const restartNeeded = showWindowsRestart ? windowsRestartNeeded : showAndroidRestart && androidRestartNeeded
  const currentWindowsUrl = windowsTarget ? windowsTargetUrl(windowsTarget) : ''
  const windowsPins = currentWindowsUrl ? annotations.filter((a) => a.url === currentWindowsUrl) : []
  const currentAndroidUrl = androidDevice ? androidTargetUrl(androidDevice) : ''
  const androidPins = currentAndroidUrl ? annotations.filter((a) => a.url === currentAndroidUrl) : []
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
        <div className="stage-mode-switch" role="group" aria-label="Stage mode">
          <button
            type="button"
            className={`stage-mode-option${stageMode === 'app' ? ' active' : ''}`}
            aria-pressed={stageMode === 'app'}
            onClick={() => setStageMode('app')}
          >
            Target App
          </button>
          <button
            type="button"
            className={`stage-mode-option${stageMode === 'canvas' ? ' active' : ''}`}
            aria-pressed={stageMode === 'canvas'}
            onClick={() => setStageMode('canvas')}
          >
            Canvas
          </button>
        </div>
        {stageMode === 'app' && (
          <>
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
          className={`icon-button stage-reload${showRestart && restartNeeded ? ' restart-needed' : ''}`}
          aria-label={showRestart ? 'Restart Stage' : 'Reload Stage'}
          disabled={showRestart ? false : !stageUrls.current}
          title={
            showRestart
              ? restartNeeded
                ? 'Changed files: restart to see them'
                : 'Restart Target App'
              : 'Reload'
          }
          onClick={() =>
            showWindowsRestart
              ? void restartWindowsTarget()
              : showAndroidRestart
                ? void restartAndroidTarget()
                : window.harness.stage.reload()
          }
        >
          <RotateCw aria-hidden="true" />
          {showRestart && restartNeeded && <span className="restart-dot" aria-hidden="true" />}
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
        <div className="checks-anchor">
          <button
            type="button"
            className="run-switcher-button checks-button"
            aria-label="Checks"
            aria-expanded={checksMenuOpen}
            onClick={() => (checksMenuOpen ? closeChecksMenu() : void openChecksMenu())}
          >
            <ListChecks aria-hidden="true" />
            <span>Checks</span>
            {hasCheckSuggestions && <span className="new-dot" aria-label="suggestions" />}
            <ChevronDown aria-hidden="true" />
          </button>
          {checksMenuOpen && <ChecksMenu onClose={closeChecksMenu} />}
        </div>
        <div className="windows-picker-anchor">
          <button
            type="button"
            className={`icon-button windows-picker-toggle${windowsTarget ? ' active' : ''}`}
            aria-label="Windows window picker"
            aria-expanded={winPickerOpen}
            title={windowsTarget ? `Attached: ${windowsTarget.title}` : 'Attach a Windows window'}
            onClick={async () => {
              if (winPickerOpen) {
                setWinPickerOpen(false)
                return
              }
              const list = await window.harness.windowsStage.listWindows()
              setWinList(list)
              setWinPickerOpen(true)
            }}
          >
            <Monitor aria-hidden="true" />
          </button>
          {winPickerOpen && (
            <div className="windows-picker-menu" role="menu" aria-label="Open windows">
              {windowsTarget && (
                <button
                  type="button"
                  role="menuitem"
                  className="windows-picker-item detach"
                  onClick={() => {
                    detachWindowsWindow()
                    setWinPickerOpen(false)
                  }}
                >
                  Detach “{windowsTarget.title}”
                </button>
              )}
              {winList.length === 0 ? (
                <div className="windows-picker-empty">No attachable windows found</div>
              ) : (
                winList.map((win) => (
                  <button
                    key={win.hwnd}
                    type="button"
                    role="menuitem"
                    className="windows-picker-item"
                    onClick={() => {
                      attachWindowsWindow(win)
                      setWinPickerOpen(false)
                    }}
                  >
                    <span className="windows-picker-title">{win.title}</span>
                    <span className="windows-picker-meta">
                      {win.processName} · PID {win.pid}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <div className="android-picker-anchor">
          <button
            type="button"
            className={`icon-button android-picker-toggle${androidDevice ? ' active' : ''}`}
            aria-label="Android device picker"
            aria-expanded={androidPickerOpen}
            title={androidDevice ? `Android: ${androidDevice.label}` : 'Attach an Android device or AVD'}
            onClick={async () => {
              if (androidPickerOpen) {
                setAndroidPickerOpen(false)
                return
              }
              setWinPickerOpen(false)
              const list = await window.harness.androidStage.listDevices()
              setAndroidList(list)
              setAndroidPickerOpen(true)
            }}
          >
            <Smartphone aria-hidden="true" />
          </button>
          {androidPickerOpen && (
            <div className="windows-picker-menu android-picker-menu" role="menu" aria-label="Android devices">
              {androidDevice && (
                <button
                  type="button"
                  role="menuitem"
                  className="windows-picker-item detach"
                  onClick={() => {
                    detachAndroidDevice()
                    setAndroidPickerOpen(false)
                  }}
                >
                  Detach “{androidDevice.label}”
                </button>
              )}
              {androidList.length === 0 ? (
                <div className="windows-picker-empty">No adb devices or AVDs found</div>
              ) : (
                androidList.map((dev) => (
                  <button
                    key={dev.id}
                    type="button"
                    role="menuitem"
                    className="windows-picker-item"
                    onClick={() => {
                      attachAndroidDevice(dev)
                      setAndroidPickerOpen(false)
                    }}
                  >
                    <span className="windows-picker-title">{dev.label}</span>
                    <span className="windows-picker-meta">
                      {dev.kind === 'avd' ? 'AVD · headless' : `${dev.id} · ${dev.state}`}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        {error && <span className="stage-error">{error}</span>}
        <button
          type="button"
          className={`icon-button annotate-toggle${annotating ? ' active' : ''}`}
          aria-label="Annotate"
          aria-pressed={annotating}
          disabled={(!stageUrls.current && !windowsTarget && !androidDevice) || recording}
          title={
            annotating
              ? 'Done annotating (Esc)'
              : windowsTarget || androidDevice
                ? 'Annotate a region'
                : 'Annotate an element'
          }
          onClick={() => void toggleAnnotate()}
        >
          <MessageSquarePlus aria-hidden="true" />
        </button>
        {recording ? (
          <div className="record-pill-group">
            <button
              type="button"
              className={`icon-button record-pause-btn${recordingPaused ? ' paused' : ''}`}
              aria-label={recordingPaused ? 'Resume recording' : 'Pause recording'}
              aria-pressed={recordingPaused}
              title={recordingPaused ? 'Resume recording' : 'Pause recording'}
              onClick={togglePauseRecording}
            >
              {recordingPaused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            </button>
            <button
              type="button"
              className={`icon-button record-mute-btn${micMuted ? ' muted' : ''}`}
              aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              aria-pressed={micMuted}
              title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              onClick={() => setMicMuted((prev) => !prev)}
            >
              {micMuted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
            </button>
            {audioDevices.length > 0 && (
              <select
                className="mic-select"
                aria-label="Microphone"
                value={micDeviceId ?? ''}
                onChange={(event) => selectMicDevice(event.target.value)}
              >
                <option value="">Default mic</option>
                {audioDevices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || 'Microphone'}
                  </option>
                ))}
              </select>
            )}
            {getRecordingLimitState(recordingElapsedMs) === 'warning' && (
              <span className="record-warning-badge" role="status">
                {formatRecordingTimer(Math.max(0, RECORDING_MAX_SEC * 1000 - recordingElapsedMs))} left
              </span>
            )}
            <button
              type="button"
              className={`record-pill${recordingPaused ? ' paused' : ''}${getRecordingLimitState(recordingElapsedMs) === 'warning' ? ' warning' : ''}`}
              aria-label="Stop recording"
              aria-pressed="true"
              title="Stop recording (Ctrl+Shift+R) · Esc discards"
              onClick={() => void toggleRecording()}
            >
              <span className="record-dot" aria-hidden="true" />
              <span className="record-timer">{formatRecordingTimer(recordingElapsedMs)}</span>
              <Square className="record-stop-icon" aria-hidden="true" />
            </button>
          </div>
        ) : (
            <button
              type="button"
              className="icon-button record-toggle"
              aria-label="Record"
              aria-pressed="false"
              disabled={(!stageUrls.current && !windowsTarget && !androidDevice) || recordingBusy}
              title={recordingBusy ? 'Building Context Pack…' : 'Record Stage (Ctrl+Shift+R)'}
              onClick={() => void toggleRecording()}
            >
              <Circle aria-hidden="true" />
            </button>
          )}
          </>
        )}
        {unassignedRecordings.length > 0 && (
          <span className="stage-waiting-recordings" role="status" aria-label="Waiting recordings">
            {unassignedRecordings.map((pack) => (
              <RecordingChip
                key={pack.id}
                pack={pack}
                removeLabel={`Discard waiting recording ${pack.id}`}
                onPopoverChange={(open) => void handleRecordingPopoverChange(open)}
                onRemove={() => void discardUnassignedRecording(pack.id)}
              />
            ))}
          </span>
        )}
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
        {stageMode === 'canvas' ? (
          <Canvas folder={project} />
        ) : windowsTarget ? (
          <div className="windows-stage-host" data-status={windowsStageStatus}>
            {annotating ? (
              <WindowsMirrorAnnotate
                snapshot={winFrozenMirror}
                title={windowsTarget.title}
                targetUrl={currentWindowsUrl}
                pins={windowsPins}
                onElementAt={(nx, ny) => window.harness.windowsStage.elementAt(nx, ny)}
                onAdd={(input) => addAnnotation(input)}
                onPopoverChange={(open) => {
                  winPopoverOpenRef.current = open
                }}
              />
            ) : windowsStageStatus === 'too-small' || windowsStageStatus === 'mirror-fallback' ? (
              <>
                <div className="windows-stage-notice" role="status">
                  {windowsStageStatus === 'too-small'
                    ? 'Stage too small — showing view-only mirror'
                    : `View-only mirror${windowsStageReason ? ` (${windowsStageReason})` : ''}`}
                </div>
                {windowsMirrorUrl && <img className="stage-still" src={windowsMirrorUrl} alt={windowsTarget.title} />}
              </>
            ) : (
              <p className="windows-stage-placeholder">
                Tracking <strong>{windowsTarget.title}</strong> ({windowsTarget.processName} · PID {windowsTarget.pid})
              </p>
            )}
          </div>
        ) : androidDevice ? (
          <>
            <AndroidStageViewport
              device={androidDevice}
              status={androidStageStatus}
              reason={androidStageReason}
              videoSize={androidVideoSize}
              canvasRef={androidCanvasRef}
              hidden={annotating}
            />
            {annotating && (
              <div className="android-stage-host" data-status={androidStageStatus}>
                <WindowsMirrorAnnotate
                  label="Android region annotation overlay"
                  emptyMessage="Frozen Android Snapshot unavailable — drag to annotate a region"
                  snapshot={androidFrozenFrame}
                  title={androidDevice.label}
                  targetUrl={currentAndroidUrl}
                  pins={androidPins}
                  onElementAt={(nx, ny) => window.harness.androidStage.elementAt(nx, ny)}
                  onAdd={(input) => addAnnotation(input)}
                  onPopoverChange={(open) => {
                    winPopoverOpenRef.current = open
                  }}
                />
              </div>
            )}
          </>
        ) : (
          <>
            {still && <img className="stage-still" src={still} alt="" />}
            {!stageUrls.current && (
              <p>
                Start your dev server and type its URL above,
                <br />
                or ask an Agent to start it: the first localhost URL it prints loads here.
              </p>
            )}
          </>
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
  const setAutoRestart = useHarness((s) => s.setAutoRestart)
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
        <p className="run-menu-title">Suggested from package.json / *.csproj / build.gradle</p>
        <ul>
          {props.suggestions.map((cmd) => (
            <li key={cmd.id}>
              <label className="run-suggestion-row">
                <input type="checkbox" checked={selected.includes(cmd.id)} onChange={() => toggle(cmd.id)} />
                <span className="run-row-main">
                  <span className="run-row-name">{cmd.name}</span>
                  <span className="run-row-cmd">{cmd.command}</span>
                </span>
                <span className="run-kind-tag">{RUN_KIND_LABEL[cmd.kind]}</span>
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
                <span className="run-kind-tag">{RUN_KIND_LABEL[cmd.kind]}</span>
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
      {runCommands.commands.some((cmd) => cmd.kind === 'windows') && (
        <label className="run-suggestion-row run-auto-restart">
          <input
            type="checkbox"
            checked={Boolean(runCommands.autoRestart)}
            onChange={(event) => setAutoRestart(event.target.checked)}
          />
          <span className="run-row-name">Auto-restart after Agent turns</span>
        </label>
      )}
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

function ChecksMenu(props: { onClose(): void }) {
  const checks = useHarness((s) => s.checks)
  const checkSuggestions = useHarness((s) => s.checkSuggestions)
  const confirmChecks = useHarness((s) => s.confirmChecks)
  const dismissCheckSuggestions = useHarness((s) => s.dismissCheckSuggestions)
  const addCheck = useHarness((s) => s.addCheck)
  const editCheck = useHarness((s) => s.editCheck)
  const removeCheck = useHarness((s) => s.removeCheck)
  const checkRunStates = useHarness((s) => s.checkRunStates)
  const checkResults = useHarness((s) => s.checkResults)
  const checkBatchActive = useHarness((s) => s.checkBatchActive)
  const runCheck = useHarness((s) => s.runCheck)
  const runAllChecks = useHarness((s) => s.runAllChecks)
  const stopChecks = useHarness((s) => s.stopChecks)
  const menu = useRef<HTMLDivElement>(null)
  const { onClose } = props
  const showSuggestions = !checks.confirmed && checkSuggestions.length > 0
  const [selected, setSelected] = useState<string[]>(() => checkSuggestions.map((check) => check.id))
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (!menu.current?.contains(target) && !target.closest('.checks-anchor')) onClose()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onPointer)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onPointer)
    }
  }, [onClose])

  if (showSuggestions) {
    const toggle = (id: string) =>
      setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
    return (
      <div ref={menu} className="url-menu run-menu checks-menu" role="dialog" aria-label="Checks">
        <p className="run-menu-title">Suggested from package.json</p>
        <ul>
          {checkSuggestions.map((check) => (
            <li key={check.id}>
              <label className="run-suggestion-row">
                <input type="checkbox" checked={selected.includes(check.id)} onChange={() => toggle(check.id)} />
                <span className="run-row-main">
                  <span className="run-row-name">{check.name}</span>
                  <span className="run-row-cmd">{check.command}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="run-menu-actions">
          <button type="button" className="run-action-button" onClick={() => dismissCheckSuggestions()}>
            Dismiss
          </button>
          <button
            type="button"
            className="run-action-button primary"
            disabled={selected.length === 0}
            onClick={() => confirmChecks(selected)}
          >
            Confirm ({selected.length})
          </button>
        </div>
      </div>
    )
  }

  const resetForm = () => {
    setAdding(false)
    setEditingId(null)
    setName('')
    setCommand('')
  }
  const startAdd = () => {
    setEditingId(null)
    setName('')
    setCommand('')
    setAdding(true)
  }
  const startEdit = (check: CheckDefinition) => {
    setAdding(false)
    setEditingId(check.id)
    setName(check.name)
    setCommand(check.command)
  }
  const canSave = name.trim().length > 0 && command.trim().length > 0
  const save = () => {
    if (!canSave) return
    if (editingId) editCheck(editingId, name, command)
    else if (adding) addCheck(name, command)
    resetForm()
  }
  const onFormKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    }
  }
  const form = (
    <div className="checks-form">
      <input
        className="run-attach-input"
        aria-label="Check name"
        placeholder="Name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onFormKeyDown}
        autoFocus
      />
      <input
        className="run-attach-input"
        aria-label="Check command"
        placeholder="Command"
        value={command}
        onChange={(event) => setCommand(event.target.value)}
        onKeyDown={onFormKeyDown}
      />
      <div className="run-menu-actions">
        <button type="button" className="run-action-button" onClick={resetForm}>
          Cancel
        </button>
        <button type="button" className="run-action-button primary" disabled={!canSave} onClick={save}>
          Save check
        </button>
      </div>
    </div>
  )

  return (
    <div ref={menu} className="url-menu run-menu checks-menu" role="dialog" aria-label="Checks">
      {checks.checks.length === 0 && !adding ? (
        <p className="run-menu-empty">No Checks yet. Add one for tests, lint or build.</p>
      ) : (
        <ul>
          {checks.checks.map((check) => {
            if (editingId === check.id) return <li key={check.id}>{form}</li>
            const status = checkRunStates[check.id] ?? 'idle'
            const result = checkResults[check.id]
            return (
              <li key={check.id} data-check-id={check.id} className="run-entry checks-entry">
                <span className={`run-status-dot ${status}`} aria-label={status} />
                <span className="run-row-main">
                  <span className="run-row-name">{check.name}</span>
                  <span className="run-row-cmd">{check.command}</span>
                  <span className="check-status">{status}</span>
                  {result && <span className="check-summary">{formatCheckSummary(check.name, result)}</span>}
                </span>
                <div className="checks-entry-controls">
                  {status === 'running' ? (
                    <button
                      type="button"
                      className="run-action-button"
                      aria-label={`Stop ${check.name}`}
                      onClick={() => void stopChecks()}
                    >
                      <Square aria-hidden="true" />
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="run-action-button"
                      aria-label={`Run ${check.name}`}
                      disabled={checkBatchActive}
                      onClick={() => void runCheck(check.id)}
                    >
                      <Play aria-hidden="true" />
                      Run
                    </button>
                  )}
                  <button
                    type="button"
                    className="run-action-button"
                    aria-label={`Edit ${check.name}`}
                    disabled={checkBatchActive}
                    onClick={() => startEdit(check)}
                  >
                    <Pencil aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    className="run-action-button"
                    aria-label={`Remove ${check.name}`}
                    disabled={checkBatchActive}
                    onClick={() => removeCheck(check.id)}
                  >
                    <Trash2 aria-hidden="true" />
                    Remove
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {adding && form}
      {!adding && editingId === null && (
        <div className="run-menu-actions">
          {checks.checks.length > 0 && (
            <button
              type="button"
              className="run-action-button"
              disabled={checkBatchActive}
              onClick={() => void runAllChecks()}
            >
              <Play aria-hidden="true" />
              Run all
            </button>
          )}
          <button type="button" className="run-action-button primary" onClick={startAdd}>
            <Plus aria-hidden="true" />
            Add check
          </button>
        </div>
      )}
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
