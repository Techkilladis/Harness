import { useMemo } from 'react'
import { create } from 'zustand'
import type {
  AgentEvent,
  AgentId,
  AgentSettings,
  ImageAttachment,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  SessionSummary,
} from '../shared/agent'
import {
  addPanelToLayout,
  clampDockWidth,
  clampSplitRatio,
  createDefaultDockLayout,
  createEmptyDockLayout,
  minimizePanel as minimizePanelInLayout,
  movePanelToArea,
  removePanelFromLayout,
  replacePanelInLayout,
  restorePanel as restorePanelInLayout,
  setActivePanel,
  updatePanelSession,
  type DockLayout,
  type DockSide,
} from '../shared/dock-layout'
import {
  parkChat,
  stageAnnotations,
  updateDraft,
  type ComposerDraft,
  type ParkedChat,
  type SavedDrafts,
} from '../shared/drafts'
import { cancelQueued, editQueued, enqueue, takeNext } from '../shared/prompt-queue'
import type { ManualCanvasEdit, StageMode } from '../shared/canvas'
import {
  decideAndroidRestartAction,
  findRestartableAndroidCommand,
  type AndroidDeviceInfo,
  type AndroidStageStatus,
} from '../shared/android-stage'
import { findLocalUrls, markAllSeen, recordDetectedUrl, selectStageUrl, shouldAutoSwitch, type StageUrls } from '../shared/stage-urls'
import {
  decideWindowsRestartAction,
  findRestartableWindowsCommand,
  pickReattachWindow,
  type WindowsStageStatus,
  type WindowsWindowInfo,
} from '../shared/windows-stage'
import {
  emptySavedRunCommands,
  toggleAutoStartId,
  type RunCommand,
  type RunCommandState,
  type SavedRunCommands,
} from '../shared/run-commands'
import {
  addCheck as addCheckToList,
  editCheck as editCheckInList,
  emptySavedChecks,
  normalizeCheckFields,
  removeCheck as removeCheckFromList,
  type CheckDefinition,
  type CheckResult,
  type CheckStatus,
  type SavedChecks,
} from '../shared/checks'
import {
  markAnnotationsSent,
  nextAnnotationIdFor,
  resolveAllAnnotations as filterResolveAllAnnotations,
  resolveAnnotation as filterResolveAnnotation,
  resolveAnnotationTarget,
  type Annotation,
  type AnnotationRecord,
  type LiveAnnotateSubmission,
} from '../shared/annotations'
import { onHostMessage, sendToHost } from './agent-port'
import { AGENT_NAMES } from './agents'
import {
  appendConsoleEntries,
  CRASH_LOG_LINES,
  DEFAULT_ATTACH_LOG_LINES,
  makeAttachedLogChip,
  makeCrashLogChip,
  resolveCrashTargetPanelId,
  splitLogChunk,
  type AttachedLogChip,
  type ConsoleLogEntry,
  type ConsoleLogLevel,
  type CrashReport,
} from '../shared/console'
import { findOverlaps, relativePath, type Overlap } from '../shared/edge-signals'
import type { ContextPack } from '../shared/recording'
import { applyAgentEvent, applyLoggedEvent, markDiffReviewed, newPanel, replaySession, type PanelState } from './chat'

interface ClosedSession {
  agent: AgentId
  sessionId: string
}

interface HarnessState {
  project: string | null
  recentProjects: string[]
  panels: PanelState[]
  dock: DockLayout
  focusedPanelId: string | null
  /** Preserved across minimize/hide so Recordings still target the last-focused panel (P3.4). */
  lastFocusedPanelId: string | null
  closedSession: ClosedSession | null
  /** Custom Harness display names for Sessions in the current project, keyed by sessionId. */
  sessionNames: Record<string, string>
  /** Last listed Sessions per Agent for the current project. */
  sessions: Record<AgentId, SessionSummary[]>
  sessionsLoading: boolean
  sessionsError: string | null
  /** Remembered model, effort and permission-mode defaults per Agent for the current project. */
  agentSettings: Record<AgentId, AgentSettings>
  modelsLoading: boolean
  /** Project-relative file paths respecting `.gitignore` for the `@file` picker. */
  projectFiles: string[]
  stageUrls: StageUrls
  stageMode: StageMode
  /** Whether a server still answers at each detected URL; unknown until probed. */
  serving: Record<string, boolean>
  /** Unsent and unresolved sent Annotations, persisted per project. */
  annotations: Annotation[]
  /** Unsent composer text and images per panel id, persisted per project. */
  drafts: Record<string, ComposerDraft>
  /** Chats no panel shows right now, each keeping its panel id for when it is opened again. */
  parkedChats: ParkedChat[]
  /** Live Detached status per Annotation id for the current Stage URL. */
  detachedPinIds: Record<number, boolean>
  /** Explicit Stage-toolbar target override; null follows the last-focused Agent Panel. */
  annotationTargetPanelId: string | null
  runCommands: SavedRunCommands
  runCommandSuggestions: RunCommand[]
  runCommandStates: Record<string, RunCommandState>
  checks: SavedChecks
  checkSuggestions: CheckDefinition[]
  checkRunStates: Record<string, CheckStatus>
  checkResults: Record<string, CheckResult>
  checkBatchActive: boolean
  windowsTarget: WindowsWindowInfo | null
  windowsStageStatus: WindowsStageStatus
  windowsMirrorUrl: string | null
  windowsStageReason: string | null
  windowsRestartNeeded: boolean
  androidDevice: AndroidDeviceInfo | null
  androidStageStatus: AndroidStageStatus
  androidStageReason: string | null
  androidVideoSize: { width: number; height: number } | null
  androidRestartNeeded: boolean
  consoleLogs: ConsoleLogEntry[]
  consoleOpen: boolean
  consoleHasError: boolean
  /** The Agent Panel whose turn most recently changed files. */
  lastChangedPanelId: string | null
  /** Pending "App crashed: attach?" offers keyed by panelId. */
  crashOffers: Record<string, CrashReport>
  /** Log / crash chips attached to each panel's composer, sent only with a prompt. */
  attachedLogs: Record<string, AttachedLogChip[]>
  /** Recording Context Pack chips attached to each panel's composer, sent only with a prompt. */
  attachedRecordings: Record<string, ContextPack[]>
  /** Recording Context Packs waiting on the Stage toolbar while no Agent Panel is open. */
  unassignedRecordings: ContextPack[]
  /** Manual Canvas edits grouped by Frame filename (e.g. `mobile-login.html`). */
  manualCanvasEdits: Record<string, ManualCanvasEdit[]>
  /** Per-panel count of edits already sent for each Frame, so panels reset independently. */
  manualEditCursor: Record<string, Record<string, number>>
  /** Frame filenames whose manual-edits chip is explicitly attached to each panel's composer. */
  attachedManualEdits: Record<string, string[]>
  /** Frame paths (e.g. `design/home.html`) attached via "Send to Agent…". */
  attachedFrames: Record<string, string[]>
  loadRecentProjects(): Promise<void>
  openProject(folder: string, agent: AgentId): void
  addPanel(agent: AgentId, areaId?: string): void
  focusPanel(panelId: string): void
  minimizePanel(panelId: string): void
  restorePanel(panelId: string): void
  closePanel(panelId: string): void
  setDockSide(side: DockSide): void
  toggleDockSide(): void
  setDockWidth(width: number): void
  setDockHidden(hidden: boolean): void
  toggleDockHidden(): void
  setSplitRatio(ratio: number): void
  selectTab(areaId: string, panelId: string): void
  movePanel(panelId: string, targetAreaId: string | 'new-bottom'): void
  reopenSession(): void
  newSession(panelId: string): void
  /** Resumes a Session in `panelId`, or focuses its panel if it is already open. */
  resumeSession(panelId: string, sessionId: string): void
  /** Opens an unsent chat the panel (or another one) left, with everything that was in its composer. */
  openDraft(panelId: string, draftPanelId: string): void
  updateDraft(panelId: string, update: (draft: ComposerDraft) => ComposerDraft): void
  listSessions(agent: AgentId): void
  renameSession(sessionId: string, name: string): void
  listModels(panelId: string): void
  listCommands(panelId: string): void
  loadProjectFiles(): Promise<void>
  setModel(panelId: string, model: string): void
  setEffort(panelId: string, effort: string): void
  setPermissionMode(panelId: string, mode: PermissionMode): void
  /** Sends a prompt (with any attached images and sent annotation batch), or queues it as pending while the panel's turn is running. */
  sendPrompt(
    panelId: string,
    prompt: string,
    images?: readonly ImageAttachment[],
    annotations?: readonly AnnotationRecord[],
    recordings?: readonly ContextPack[],
  ): void
  /** Stop / Esc: the Agent interrupts the open turn natively. */
  interruptTurn(panelId: string): void
  editQueuedPrompt(panelId: string, queuedId: string, text: string): void
  cancelQueuedPrompt(panelId: string, queuedId: string): void
  respondToPermission(panelId: string, requestId: string, decision: PermissionDecision): void
  /** The user opened a turn's diff: its files stop counting toward overlap badges. */
  reviewDiff(panelId: string, diffId: string): void
  /** Hides the panel's usage-limit Tray card until its usage level changes. */
  dismissUsage(panelId: string): void
  /** Puts a typed or picked URL on the Stage; rejects text that isn't a URL. */
  loadStageUrl(url: string): Promise<void>
  setStageMode(mode: StageMode): void
  markStageUrlsSeen(): void
  checkStageUrlsServing(): Promise<void>
  addAnnotation(input: LiveAnnotateSubmission): Annotation | null
  removeAnnotation(id: number): void
  markAnnotationsSent(ids: readonly number[]): void
  resolveAnnotation(id: number): void
  /** Resolves every pin sent from one panel's chat. */
  resolveAllAnnotations(panelId: string): void
  setDetachedPins(url: string, ids: readonly number[]): void
  setFrameDetachedPins(frame: string, ids: readonly number[]): void
  updateAnnotationRect(id: number, x: number, y: number): void
  clearPanelAnnotations(panelId: string): void
  setAnnotationTarget(panelId: string | null): void
  moveAnnotation(id: number, targetPanelId: string): void
  moveAllAnnotations(fromPanelId: string, targetPanelId: string): void
  sendAnnotationsToNewSession(fromPanelId: string, agent: AgentId): void
  confirmChecks(selectedIds: readonly string[]): void
  dismissCheckSuggestions(): void
  addCheck(name: string, command: string): void
  editCheck(id: string, name: string, command: string): void
  removeCheck(id: string): void
  runCheck(id: string): Promise<boolean>
  runAllChecks(): Promise<boolean>
  stopChecks(): Promise<void>
  confirmRunCommands(selectedIds: readonly string[]): void
  dismissRunCommandSuggestions(): void
  startRunCommand(id: string): Promise<void>
  stopRunCommand(id: string): Promise<void>
  attachRunCommand(id: string, url: string): Promise<void>
  selectTargetApp(id: string): Promise<void>
  setAutoRestart(enabled: boolean): void
  restartWindowsTarget(): Promise<void>
  restartAndroidTarget(): Promise<void>
  toggleConsole(): void
  clearConsole(): void
  appendConsoleLog(source: string, level: ConsoleLogLevel, text: string): void
  reportCrash(source: string, error: string): void
  attachConsoleLogs(panelId?: string | null, count?: number): void
  attachCrashOffer(panelId: string): void
  dismissCrashOffer(panelId: string): void
  removeAttachedLog(panelId: string, chipId: string): void
  addRecording(panelId: string, pack: ContextPack): void
  replaceRecording(panelId: string, captureId: string, pack: ContextPack): void
  addUnassignedRecording(pack: ContextPack): void
  replaceUnassignedRecording(captureId: string, pack: ContextPack): void
  discardRecording(panelId: string, captureId: string): Promise<void>
  discardUnassignedRecording(captureId: string): Promise<void>
  setRecordingKept(captureId: string, kept: boolean): Promise<void>
  clearAttachedRecordings(panelId: string): void
  clearAttachedLogs(panelId: string): void
  recordManualCanvasEdit(edit: ManualCanvasEdit): void
  attachManualEdits(panelId: string, frame: string): void
  detachManualEdits(panelId: string, frame: string): void
  resetManualCanvasEdits(panelId: string, frames: readonly string[]): void
  attachFrame(panelId: string, frameFile: string): void
  detachFrame(panelId: string, frameFile: string): void
  clearAttachedFrames(panelId: string): void
  renameAttachedFrame(oldFile: string, newFile: string): void
  removeAttachedFrame(frameFile: string): void
  attachWindowsWindow(win: WindowsWindowInfo): void
  detachWindowsWindow(): void
  attachAndroidDevice(device: AndroidDeviceInfo): void
  detachAndroidDevice(): void
}

const DEFAULT_AGENT_SETTINGS: Record<AgentId, AgentSettings> = {
  claude: { permissionMode: 'ask' },
  codex: { permissionMode: 'ask' },
  antigravity: { permissionMode: 'ask' },
}

let nextPanel = 1
let nextListRequest = 1
let nextQueuedId = 1
let nextLocalPrompt = 1
let nextAnnotationId = 1
let nextConsoleLogId = 1
let nextCrashId = 1
const pendingListRequests = new Map<string, AgentId>()
/** The project whose remembered Stage URLs have been read back; nothing is saved before then. */
let restoredProject: string | null = null
/** The project whose remembered Stage mode has been read back; nothing is saved before then. */
let restoredStageModeProject: string | null = null
/** The project whose saved Dock layout has been read back; nothing is saved before then. */
let restoredLayoutProject: string | null = null
/** The project whose saved Annotations have been read back; nothing is saved before then. */
let restoredAnnotationsProject: string | null = null
/** The project whose saved drafts have been read back; nothing is saved before then. */
let restoredDraftsProject: string | null = null
/** The project whose saved Run Commands have been read back; nothing is saved before then. */
let restoredRunCommandsProject: string | null = null
/** The project whose saved Checks have been read back; nothing is saved before then. */
let restoredChecksProject: string | null = null

function applyDetachedPins(
  annotations: readonly Annotation[],
  detachedPinIds: Record<number, boolean>,
  matches: (annotation: Annotation) => boolean,
  detachedSet: Set<number>,
): { detachedPinIds: Record<number, boolean> } | Record<string, never> {
  const next = { ...detachedPinIds }
  let changed = false
  for (const annotation of annotations) {
    if (!matches(annotation)) continue
    const isDetached = detachedSet.has(annotation.id)
    if (Boolean(next[annotation.id]) !== isDetached) {
      if (isDetached) next[annotation.id] = true
      else delete next[annotation.id]
      changed = true
    }
  }
  return changed ? { detachedPinIds: next } : {}
}

function updatePanel(panelId: string, update: (panel: PanelState) => PanelState): void {
  useHarness.setState(({ panels }) => ({ panels: panels.map((panel) => (panel.id === panelId ? update(panel) : panel)) }))
}

/** Shows the prompt in the Agent Panel and starts its turn; the panel counts as working from here. */
function startTurn(
  panelId: string,
  prompt: string,
  images: readonly ImageAttachment[] = [],
  annotations: readonly AnnotationRecord[] = [],
  recordings: readonly ContextPack[] = [],
): void {
  const attached = images.length > 0 ? { images } : {}
  const attachedAnnotations = annotations.length > 0 ? { annotations } : {}
  const attachedRecordings = recordings.length > 0 ? { recordings } : {}
  updatePanel(panelId, (panel) => ({
    ...panel,
    started: true,
    working: true,
    items: [
      ...panel.items,
      ...(recordings.length > 0
        ? [{ kind: 'recordings' as const, id: `recordings-local-${nextLocalPrompt}`, recordings: [...recordings] }]
        : []),
      { kind: 'user', id: `user-local-${nextLocalPrompt++}`, text: prompt, ...attached },
    ],
  }))
  // The first prompt makes the Session resumable, so the Dock remembers it from here.
  const sessionId = useHarness.getState().panels.find((p) => p.id === panelId)?.sessionId
  if (sessionId) useHarness.setState(({ dock }) => ({ dock: updatePanelSession(dock, panelId, sessionId) }))
  sendToHost({ type: 'start-turn', panelId, prompt, ...attached, ...attachedAnnotations, ...attachedRecordings })
}

/** Once a turn has settled, the oldest pending prompt goes out, unless that turn failed. */
function sendNextQueued(panelId: string): void {
  const panel = useHarness.getState().panels.find((p) => p.id === panelId)
  if (!panel || panel.working || panel.queueHeld) return
  const [next, rest] = takeNext(panel.queue)
  if (!next) return
  updatePanel(panelId, (p) => ({ ...p, queue: rest }))
  startTurn(panelId, next.text, next.images, next.annotations, next.recordings)
}

/** Puts away the chat `panelId` shows, keeping whatever is in its composer. */
function leaveChat(
  state: HarnessState,
  panelId: string,
): Pick<HarnessState, 'annotations' | 'parkedChats' | 'annotationTargetPanelId'> {
  const { annotations, annotationTargetPanelId, parkedChats } = state
  const panel = state.panels.find((p) => p.id === panelId)
  const target = annotationTargetPanelId === panelId ? null : annotationTargetPanelId
  if (!panel) return { annotations, parkedChats, annotationTargetPanelId: target }
  const hasContent =
    panelId in state.drafts ||
    panel.queue.length > 0 ||
    annotations.some((a) => a.panelId === panelId && a.status !== 'sent') ||
    [state.attachedLogs, state.attachedRecordings, state.attachedFrames, state.attachedManualEdits].some(
      (attached) => (attached[panelId]?.length ?? 0) > 0,
    )
  const chat = { panelId, agent: panel.agent, sessionId: panel.started ? panel.sessionId : null, queue: panel.queue }
  const parked = parkChat(parkedChats, chat, hasContent)
  return {
    // A chat that isn't kept can't be opened again, so nothing could resolve the pins it sent.
    annotations: parked.includes(chat) ? annotations : annotations.filter((a) => a.panelId !== panelId),
    parkedChats: parked,
    annotationTargetPanelId: target,
  }
}

/** A panel for a parked chat, a Session, or (with neither) a new chat. */
function panelFor(agent: AgentId, sessionId: string | null, parked: ParkedChat | undefined): PanelState {
  return {
    ...newPanel(parked?.panelId ?? `panel-${nextPanel++}`, agent),
    sessionId,
    started: sessionId !== null,
    queue: parked?.queue ?? [],
    queueHeld: Boolean(parked?.queue.length),
  }
}

/** Swaps the chat in a panel's place in the Dock for another one. */
function switchChat(panelId: string, sessionId: string | null, parked?: ParkedChat): void {
  const { project, panels, agentSettings } = useHarness.getState()
  const current = panels.find((p) => p.id === panelId)
  if (!project || !current) return
  sendToHost({ type: 'close-panel', panelId })
  const next = panelFor(current.agent, sessionId, parked)
  useHarness.setState((state) => {
    const { annotations, parkedChats, annotationTargetPanelId } = leaveChat(state, panelId)
    return {
      panels: state.panels.map((p) => (p.id === panelId ? next : p)),
      dock: replacePanelInLayout(state.dock, panelId, { id: next.id, agent: next.agent, sessionId }),
      focusedPanelId: next.id,
      lastFocusedPanelId: next.id,
      annotations,
      parkedChats: parkedChats.filter((chat) => chat.panelId !== next.id),
      annotationTargetPanelId,
    }
  })
  sendToHost({
    type: 'open-panel',
    panelId: next.id,
    agent: next.agent,
    cwd: project,
    ...(sessionId ? { sessionId } : {}),
    ...agentSettings[next.agent],
  })
}

const findParked = (agent: AgentId, sessionId: string) =>
  useHarness.getState().parkedChats.find((chat) => chat.agent === agent && chat.sessionId === sessionId)

function syncNextPanelId(panelIds: string[]): void {
  for (const id of panelIds) {
    const match = /^panel-(\d+)$/.exec(id)
    if (match) nextPanel = Math.max(nextPanel, Number(match[1]) + 1)
  }
}

export const useHarness = create<HarnessState>((set, get) => ({
  project: null,
  recentProjects: [],
  panels: [],
  dock: createEmptyDockLayout(),
  focusedPanelId: null,
  lastFocusedPanelId: null,
  closedSession: null,
  sessionNames: {},
  sessions: { claude: [], codex: [], antigravity: [] },
  sessionsLoading: false,
  sessionsError: null,
  agentSettings: { ...DEFAULT_AGENT_SETTINGS },
  modelsLoading: false,
  projectFiles: [],
  stageUrls: { current: null, entries: [] },
  stageMode: 'app',
  serving: {},
  annotations: [],
  drafts: {},
  parkedChats: [],
  detachedPinIds: {},
  annotationTargetPanelId: null,
  runCommands: emptySavedRunCommands(),
  runCommandSuggestions: [],
  runCommandStates: {},
  checks: emptySavedChecks(),
  checkSuggestions: [],
  checkRunStates: {},
  checkResults: {},
  checkBatchActive: false,
  windowsTarget: null,
  windowsStageStatus: 'idle',
  windowsMirrorUrl: null,
  windowsStageReason: null,
  windowsRestartNeeded: false,
  androidDevice: null,
  androidStageStatus: 'idle',
  androidStageReason: null,
  androidVideoSize: null,
  androidRestartNeeded: false,
  consoleLogs: [],
  consoleOpen: false,
  consoleHasError: false,
  lastChangedPanelId: null,
  crashOffers: {},
  attachedLogs: {},
  attachedRecordings: {},
  unassignedRecordings: [],
  manualCanvasEdits: {},
  manualEditCursor: {},
  attachedManualEdits: {},
  attachedFrames: {},

  async loadRecentProjects() {
    const recentProjects = await window.harness.project.loadRecent()
    set({ recentProjects })
  },

  openProject(folder, agent) {
    const previousProject = get().project
    if (previousProject && previousProject !== folder) {
      void window.harness.runCommands.stopAll(previousProject)
      void window.harness.checks.stop(previousProject)
    }
    flushDrafts()
    for (const panel of get().panels) sendToHost({ type: 'close-panel', panelId: panel.id })
    restoredProject = null
    restoredStageModeProject = null
    restoredLayoutProject = null
    restoredAnnotationsProject = null
    restoredDraftsProject = null
    restoredRunCommandsProject = null
    restoredChecksProject = null
    nextAnnotationId = 1
    set({
      project: folder,
      panels: [],
      dock: createEmptyDockLayout(),
      focusedPanelId: null,
      lastFocusedPanelId: null,
      closedSession: null,
      sessionNames: {},
      sessions: { claude: [], codex: [], antigravity: [] },
      sessionsError: null,
      agentSettings: { ...DEFAULT_AGENT_SETTINGS },
      projectFiles: [],
      stageUrls: { current: get().stageUrls.current, entries: [] },
      stageMode: 'app',
      serving: {},
      annotations: [],
      drafts: {},
      parkedChats: [],
      detachedPinIds: {},
      annotationTargetPanelId: null,
      runCommands: emptySavedRunCommands(),
      runCommandSuggestions: [],
      runCommandStates: {},
      checks: emptySavedChecks(),
      checkSuggestions: [],
      checkRunStates: {},
      checkResults: {},
      checkBatchActive: false,
      windowsRestartNeeded: false,
      androidRestartNeeded: false,
      consoleLogs: [],
      consoleOpen: false,
      consoleHasError: false,
      lastChangedPanelId: null,
      crashOffers: {},
      attachedLogs: {},
  attachedRecordings: {},
  unassignedRecordings: [],
      manualCanvasEdits: {},
      manualEditCursor: {},
      attachedManualEdits: {},
      attachedFrames: {},
    })
    void window.harness.project.addRecent(folder).then((recentProjects) => set({ recentProjects }))
    window.harness.stage.watch(folder)
    void window.harness.project.loadSessionNames(folder).then((sessionNames) => {
      if (get().project === folder) set({ sessionNames })
    })
    void window.harness.project.listFiles(folder).then((projectFiles) => {
      if (get().project === folder) set({ projectFiles })
    })
    const annotationsLoaded = window.harness.project.loadAnnotations(folder)
    void Promise.all([
      window.harness.project.loadAgentSettings(folder),
      window.harness.project.loadDockLayout(folder),
      window.harness.project.loadDrafts(folder),
      annotationsLoaded,
    ]).then(([loaded, savedLayout, savedDrafts, savedAnnotations]) => {
      if (get().project !== folder) return
      const merged: Record<AgentId, AgentSettings> = {
        claude: { ...DEFAULT_AGENT_SETTINGS.claude, ...loaded.claude },
        codex: { ...DEFAULT_AGENT_SETTINGS.codex, ...loaded.codex },
        antigravity: { ...DEFAULT_AGENT_SETTINGS.antigravity, ...loaded.antigravity },
      }
      // Unsent logs, Frames and Recordings don't outlive Harness, so a chat that had only those is gone.
      const parkedChats = savedDrafts.parked.filter(
        ({ panelId, sessionId, queue }) =>
          sessionId !== null ||
          queue.length > 0 ||
          panelId in savedDrafts.drafts ||
          savedAnnotations.some((a) => a.panelId === panelId && a.status !== 'sent'),
      )
      // A new panel must never take an id that a saved chat still uses, or it would show that chat's Annotations.
      syncNextPanelId([
        ...savedAnnotations.map((a) => a.panelId),
        ...savedDrafts.parked.map((chat) => chat.panelId),
        ...Object.keys(savedDrafts.drafts),
      ])
      const dock =
        savedLayout ??
        createDefaultDockLayout({ id: `panel-${nextPanel++}`, agent, sessionId: null })
      syncNextPanelId(dock.panels.map((p) => p.id))
      const panels = dock.panels.map((ref) => ({
        ...newPanel(ref.id, ref.agent),
        sessionId: ref.sessionId,
        started: ref.sessionId !== null,
      }))
      const focusedPanelId = dock.areas[0]?.activePanelId ?? panels[0]?.id ?? null
      restoredLayoutProject = folder
      restoredDraftsProject = folder
      set({
        agentSettings: merged,
        dock,
        panels,
        focusedPanelId,
        lastFocusedPanelId: focusedPanelId,
        drafts: savedDrafts.drafts,
        parkedChats,
      })
      for (const panel of panels) {
        sendToHost({
          type: 'open-panel',
          panelId: panel.id,
          agent: panel.agent,
          cwd: folder,
          ...(panel.sessionId ? { sessionId: panel.sessionId } : {}),
          ...merged[panel.agent],
        })
        sendToHost({ type: 'list-models', panelId: panel.id })
        sendToHost({ type: 'list-commands', panelId: panel.id })
      }
    })
    void window.harness.project.loadStageUrls(folder).then((remembered) => {
      if (get().project !== folder) return
      // Anything detected while this was loading is newer, so it stays on top.
      const { stageUrls } = get()
      const entries = [...stageUrls.entries, ...remembered.filter((r) => !stageUrls.entries.some((e) => e.url === r.url))]
      restoredProject = folder
      set({ stageUrls: { ...stageUrls, entries } })
    })
    void window.harness.project.loadStageMode(folder).then((stageMode) => {
      if (get().project !== folder) return
      restoredStageModeProject = folder
      set({ stageMode })
    })
    void annotationsLoaded.then((saved) => {
      if (get().project !== folder) return
      const existing = get().annotations
      let nextId = nextAnnotationIdFor(saved)
      const savedIds = new Set(saved.map((item) => item.id))
      const renumbered = existing.map((item) => (savedIds.has(item.id) ? { ...item, id: nextId++ } : item))
      const merged = [...saved, ...renumbered]
      nextAnnotationId = nextAnnotationIdFor(merged)
      restoredAnnotationsProject = folder
      set({ annotations: merged })
    })
    void window.harness.project.loadRunCommands(folder).then(async (saved) => {
      if (get().project !== folder) return
      restoredRunCommandsProject = folder
      set({ runCommands: saved })
      if (!saved.confirmed) {
        const suggestions = await window.harness.runCommands.suggest(folder)
        if (get().project === folder) set({ runCommandSuggestions: suggestions })
        return
      }
      const existingStates = await window.harness.runCommands.listStates(folder)
      if (get().project !== folder) return
      const stateMap: Record<string, RunCommandState> = {}
      for (const st of existingStates) stateMap[st.id] = st
      set({ runCommandStates: stateMap })
      // Auto-start commands that were running when the project last closed.
      for (const id of saved.autoStartIds) {
        const cmd = saved.commands.find((c) => c.id === id)
        if (!cmd || stateMap[id]?.status === 'running' || stateMap[id]?.status === 'attached') continue
        void window.harness.runCommands.start(folder, cmd)
      }
      if (saved.windowsTarget) {
        const windows = await window.harness.windowsStage.listWindows()
        if (get().project !== folder) return
        const match = pickReattachWindow(windows, saved.windowsTarget)
        if (match) get().attachWindowsWindow(match)
      }
      if (saved.androidTarget && saved.androidTarget.kind !== 'avd' && !get().windowsTarget) {
        const devices = await window.harness.androidStage.listDevices()
        if (get().project !== folder) return
        const match = devices.find((d) => d.kind !== 'avd' && d.id === saved.androidTarget?.deviceId)
        if (match) get().attachAndroidDevice(match)
      }
    })
    void window.harness.project.loadChecks(folder).then(async (saved) => {
      if (get().project !== folder) return
      set({ checks: saved })
      restoredChecksProject = folder
      if (saved.confirmed) return
      const suggestions = await window.harness.checks.suggest(folder)
      if (get().project === folder && !get().checks.confirmed) set({ checkSuggestions: suggestions })
    })
  },

  addPanel(agent, areaId) {
    const { project, agentSettings } = get()
    if (!project) return
    const panel = newPanel(`panel-${nextPanel++}`, agent)
    const ref = { id: panel.id, agent: panel.agent, sessionId: null }
    set(({ panels, dock, unassignedRecordings, attachedRecordings }) => ({
      panels: [...panels, panel],
      dock: { ...addPanelToLayout(dock, ref, areaId), hidden: false },
      focusedPanelId: panel.id,
      lastFocusedPanelId: panel.id,
      closedSession: null,
      ...(unassignedRecordings.length > 0
        ? {
            unassignedRecordings: [],
            attachedRecordings: {
              ...attachedRecordings,
              [panel.id]: [...(attachedRecordings[panel.id] ?? []), ...unassignedRecordings],
            },
          }
        : {}),
    }))
    sendToHost({ type: 'open-panel', panelId: panel.id, agent: panel.agent, cwd: project, ...agentSettings[agent] })
    sendToHost({ type: 'list-models', panelId: panel.id })
    sendToHost({ type: 'list-commands', panelId: panel.id })
  },

  focusPanel(panelId) {
    set(({ dock }) => {
      const area = dock.areas.find((a) => a.panelIds.includes(panelId))
      return {
        focusedPanelId: panelId,
        lastFocusedPanelId: panelId,
        dock: area && area.activePanelId !== panelId ? setActivePanel(dock, area.id, panelId) : dock,
      }
    })
  },

  minimizePanel(panelId) {
    set(({ dock, focusedPanelId, lastFocusedPanelId }) => {
      const nextDock = minimizePanelInLayout(dock, panelId)
      if (nextDock === dock) return {}
      const nextFocused = focusedPanelId === panelId ? (nextDock.areas[0]?.activePanelId ?? null) : focusedPanelId
      return { dock: nextDock, focusedPanelId: nextFocused, lastFocusedPanelId: focusedPanelId ?? lastFocusedPanelId }
    })
  },

  restorePanel(panelId) {
    set(({ dock }) => {
      const nextDock = restorePanelInLayout(dock, panelId)
      if (nextDock === dock) return {}
      return { dock: nextDock, focusedPanelId: panelId, lastFocusedPanelId: panelId }
    })
  },

  closePanel(panelId) {
    const target = get().panels.find((p) => p.id === panelId)
    if (!target) return
    sendToHost({ type: 'close-panel', panelId })
    set((state) => {
      const { panels, dock, closedSession, focusedPanelId, lastFocusedPanelId } = state
      const remaining = panels.filter((p) => p.id !== panelId)
      const nextDock = removePanelFromLayout(dock, panelId)
      const nextFocused =
        focusedPanelId === panelId ? (nextDock.areas[0]?.activePanelId ?? remaining[0]?.id ?? null) : focusedPanelId
      const nextLastFocused = lastFocusedPanelId === panelId ? nextFocused : lastFocusedPanelId
      return {
        panels: remaining,
        dock: nextDock,
        focusedPanelId: nextFocused,
        lastFocusedPanelId: nextLastFocused,
        ...leaveChat(state, panelId),
        closedSession: target.started && target.sessionId ? { agent: target.agent, sessionId: target.sessionId } : closedSession,
      }
    })
  },

  setDockSide(side) {
    set(({ dock }) => ({ dock: dock.side === side ? dock : { ...dock, side } }))
  },

  toggleDockSide() {
    set(({ dock }) => ({ dock: { ...dock, side: dock.side === 'left' ? 'right' : 'left' } }))
  },

  setDockWidth(width) {
    set(({ dock }) => {
      const clamped = clampDockWidth(width)
      return dock.width === clamped ? {} : { dock: { ...dock, width: clamped } }
    })
  },

  setDockHidden(hidden) {
    set(({ dock }) => (dock.hidden === hidden ? {} : { dock: { ...dock, hidden } }))
  },

  toggleDockHidden() {
    set(({ dock }) => ({ dock: { ...dock, hidden: !dock.hidden } }))
  },

  setSplitRatio(ratio) {
    set(({ dock }) => {
      const clamped = clampSplitRatio(ratio)
      return dock.splitRatio === clamped ? {} : { dock: { ...dock, splitRatio: clamped } }
    })
  },

  selectTab(areaId, panelId) {
    set(({ dock }) => ({
      dock: setActivePanel(dock, areaId, panelId),
      focusedPanelId: panelId,
      lastFocusedPanelId: panelId,
    }))
  },

  movePanel(panelId, targetAreaId) {
    set(({ dock }) => ({
      dock: movePanelToArea(dock, panelId, targetAreaId),
      focusedPanelId: panelId,
      lastFocusedPanelId: panelId,
    }))
  },

  reopenSession() {
    const { project, closedSession, agentSettings } = get()
    if (!project || !closedSession) return
    const { agent, sessionId } = closedSession
    const panel = panelFor(agent, sessionId, findParked(agent, sessionId))
    const settings = agentSettings[panel.agent]
    const ref = { id: panel.id, agent: panel.agent, sessionId: panel.sessionId }
    set(({ panels, dock, parkedChats }) => ({
      panels: [...panels, panel],
      dock: { ...addPanelToLayout(dock, ref), hidden: false },
      focusedPanelId: panel.id,
      lastFocusedPanelId: panel.id,
      closedSession: null,
      parkedChats: parkedChats.filter((chat) => chat.panelId !== panel.id),
    }))
    sendToHost({
      type: 'open-panel',
      panelId: panel.id,
      agent: panel.agent,
      cwd: project,
      sessionId: closedSession.sessionId,
      ...settings,
    })
  },

  newSession(panelId) {
    switchChat(panelId, null)
  },

  resumeSession(panelId, sessionId) {
    const { project, panels } = get()
    const current = panels.find((p) => p.id === panelId)
    if (!project || !current) return
    const existing = panels.find((p) => p.agent === current.agent && p.sessionId === sessionId)
    if (existing) {
      set(({ dock }) => ({
        focusedPanelId: existing.id,
        lastFocusedPanelId: existing.id,
        dock: restorePanelInLayout(dock, existing.id),
      }))
      return
    }
    switchChat(panelId, sessionId, findParked(current.agent, sessionId))
  },

  openDraft(panelId, draftPanelId) {
    const parked = get().parkedChats.find((chat) => chat.panelId === draftPanelId)
    if (parked) switchChat(panelId, parked.sessionId, parked)
  },

  updateDraft(panelId, update) {
    set(({ drafts }) => ({ drafts: updateDraft(drafts, panelId, update) }))
  },

  listSessions(agent) {
    const { project } = get()
    if (!project) return
    const requestId = `list-${nextListRequest++}`
    pendingListRequests.set(requestId, agent)
    set({ sessionsLoading: true, sessionsError: null })
    sendToHost({ type: 'list-sessions', requestId, agent, cwd: project })
  },

  renameSession(sessionId, name) {
    const { project, sessionNames } = get()
    if (!project) return
    const trimmed = name.trim()
    const next = { ...sessionNames }
    if (trimmed) next[sessionId] = trimmed
    else delete next[sessionId]
    set({ sessionNames: next })
    void window.harness.project.saveSessionNames(project, next)
  },

  listModels(panelId) {
    set({ modelsLoading: true })
    sendToHost({ type: 'list-models', panelId })
  },

  listCommands(panelId) {
    sendToHost({ type: 'list-commands', panelId })
  },

  async loadProjectFiles() {
    const { project } = get()
    if (!project) return
    const projectFiles = await window.harness.project.listFiles(project)
    if (get().project === project) set({ projectFiles })
  },

  setModel(panelId, model) {
    const { project, panels, agentSettings } = get()
    const panel = panels.find((p) => p.id === panelId)
    if (!panel) return
    const current = agentSettings[panel.agent]
    const option: ModelOption | undefined = panel.models.find((m) => m.id === model)
    const nextEffort =
      current.effort && (!option || option.efforts.includes(current.effort))
        ? current.effort
        : option?.defaultEffort ?? option?.efforts[0]
    const next: Record<AgentId, AgentSettings> = {
      ...agentSettings,
      [panel.agent]: { ...current, model, ...(nextEffort ? { effort: nextEffort } : {}) },
    }
    set({ agentSettings: next })
    sendToHost({ type: 'set-model', panelId, model })
    if (nextEffort && nextEffort !== current.effort) sendToHost({ type: 'set-effort', panelId, effort: nextEffort })
    if (project) void window.harness.project.saveAgentSettings(project, next)
  },

  setEffort(panelId, effort) {
    const { project, panels, agentSettings } = get()
    const panel = panels.find((p) => p.id === panelId)
    if (!panel) return
    const next: Record<AgentId, AgentSettings> = {
      ...agentSettings,
      [panel.agent]: { ...agentSettings[panel.agent], effort },
    }
    set({ agentSettings: next })
    sendToHost({ type: 'set-effort', panelId, effort })
    if (project) void window.harness.project.saveAgentSettings(project, next)
  },

  setPermissionMode(panelId, mode) {
    const { project, panels, agentSettings } = get()
    const panel = panels.find((p) => p.id === panelId)
    if (!panel) return
    const next: Record<AgentId, AgentSettings> = {
      ...agentSettings,
      [panel.agent]: { ...agentSettings[panel.agent], permissionMode: mode },
    }
    set({ agentSettings: next })
    sendToHost({ type: 'set-permission-mode', panelId, mode })
    if (project) void window.harness.project.saveAgentSettings(project, next)
  },

  sendPrompt(panelId, prompt, images = [], annotations = [], recordings = []) {
    const panel = get().panels.find((p) => p.id === panelId)
    if (!panel) return
    if (panel.working) {
      const queued = {
        id: `queued-${nextQueuedId++}`,
        text: prompt,
        ...(images.length > 0 ? { images } : {}),
        ...(annotations.length > 0 ? { annotations } : {}),
        ...(recordings.length > 0 ? { recordings } : {}),
      }
      updatePanel(panelId, (p) => ({ ...p, queue: enqueue(p.queue, queued) }))
      return
    }
    startTurn(panelId, prompt, images, annotations, recordings)
  },

  interruptTurn(panelId) {
    const panel = get().panels.find((p) => p.id === panelId)
    if (!panel?.working || panel.interrupting) return
    updatePanel(panelId, (p) => ({ ...p, interrupting: true }))
    sendToHost({ type: 'interrupt-turn', panelId })
  },

  editQueuedPrompt(panelId, queuedId, text) {
    updatePanel(panelId, (p) => ({ ...p, queue: editQueued(p.queue, queuedId, text) }))
  },

  cancelQueuedPrompt(panelId, queuedId) {
    updatePanel(panelId, (p) => ({ ...p, queue: cancelQueued(p.queue, queuedId) }))
  },

  respondToPermission(panelId, requestId, decision) {
    sendToHost({ type: 'respond-permission', panelId, requestId, decision })
  },

  reviewDiff(panelId, diffId) {
    updatePanel(panelId, (p) => markDiffReviewed(p, diffId))
  },

  dismissUsage(panelId) {
    updatePanel(panelId, (p) => ({ ...p, usageDismissed: true }))
  },

  async loadStageUrl(url) {
    const loaded = await window.harness.stage.load(url)
    set(({ stageUrls }) => ({ stageUrls: selectStageUrl(stageUrls, loaded) }))
  },

  setStageMode(stageMode) {
    set({ stageMode })
  },

  markStageUrlsSeen() {
    set(({ stageUrls }) => ({ stageUrls: markAllSeen(stageUrls) }))
  },

  async checkStageUrlsServing() {
    const urls = get().stageUrls.entries.map((entry) => entry.url)
    const answers = await window.harness.stage.isServing(urls)
    set(({ serving }) => ({ serving: { ...serving, ...Object.fromEntries(urls.map((url, i) => [url, answers[i] ?? false])) } }))
  },

  addAnnotation(input) {
    const { annotationTargetPanelId, focusedPanelId, panels } = get()
    const panelId = resolveAnnotationTarget(
      annotationTargetPanelId,
      focusedPanelId,
      panels.map((p) => p.id),
    )
    if (!panelId) return null
    const annotation: Annotation = { ...input, id: nextAnnotationId++, panelId, timestamp: Date.now(), status: 'unsent' }
    set(({ annotations }) => ({ annotations: [...annotations, annotation] }))
    return annotation
  },

  removeAnnotation(id) {
    set(({ annotations }) => ({ annotations: annotations.filter((a) => !(a.id === id && a.status !== 'sent')) }))
  },

  markAnnotationsSent(ids) {
    set(({ annotations }) => ({ annotations: markAnnotationsSent(annotations, ids) }))
  },

  resolveAnnotation(id) {
    set(({ annotations, detachedPinIds }) => {
      const nextDetached = { ...detachedPinIds }
      delete nextDetached[id]
      return { annotations: filterResolveAnnotation(annotations, id), detachedPinIds: nextDetached }
    })
  },

  resolveAllAnnotations(panelId) {
    set(({ annotations, detachedPinIds }) => {
      const remaining = filterResolveAllAnnotations(annotations, panelId)
      const remainingIds = new Set(remaining.map((a) => a.id))
      const nextDetached = Object.fromEntries(
        Object.entries(detachedPinIds).filter(([id]) => remainingIds.has(Number(id))),
      )
      return { annotations: remaining, detachedPinIds: nextDetached }
    })
  },

  setDetachedPins(url, ids) {
    const detachedSet = new Set(ids)
    set(({ annotations, detachedPinIds }) =>
      applyDetachedPins(annotations, detachedPinIds, (a) => a.url === url, detachedSet),
    )
  },

  setFrameDetachedPins(frame, ids) {
    const detachedSet = new Set(ids)
    set(({ annotations, detachedPinIds }) =>
      applyDetachedPins(annotations, detachedPinIds, (a) => a.frame === frame, detachedSet),
    )
  },

  updateAnnotationRect(id, x, y) {
    set(({ annotations }) => {
      let changed = false
      const next = annotations.map((a) => {
        if (a.id !== id) return a
        const rx = Math.round(x)
        const ry = Math.round(y)
        if (Math.round(a.rect.x) === rx && Math.round(a.rect.y) === ry) return a
        changed = true
        return { ...a, rect: { ...a.rect, x: rx, y: ry } }
      })
      return changed ? { annotations: next } : {}
    })
  },

  clearPanelAnnotations(panelId) {
    set(({ annotations }) => ({
      annotations: annotations.filter((a) => a.status === 'sent' || a.panelId !== panelId),
    }))
  },

  setAnnotationTarget(panelId) {
    set({ annotationTargetPanelId: panelId })
  },

  moveAnnotation(id, targetPanelId) {
    if (!get().panels.some((p) => p.id === targetPanelId)) return
    set(({ annotations }) => ({
      annotations: annotations.map((a) => (a.id === id ? { ...a, panelId: targetPanelId } : a)),
    }))
  },

  moveAllAnnotations(fromPanelId, targetPanelId) {
    if (fromPanelId === targetPanelId || !get().panels.some((p) => p.id === targetPanelId)) return
    set(({ annotations }) => ({
      annotations: annotations.map((a) =>
        a.panelId === fromPanelId && a.status !== 'sent' ? { ...a, panelId: targetPanelId } : a,
      ),
    }))
  },

  sendAnnotationsToNewSession(fromPanelId, agent) {
    const { project, agentSettings, annotations } = get()
    if (!project) return
    if (!annotations.some((a) => a.panelId === fromPanelId && a.status !== 'sent')) return
    const panel = newPanel(`panel-${nextPanel++}`, agent)
    const ref = { id: panel.id, agent: panel.agent, sessionId: null }
    set(({ panels, dock, annotations: current }) => ({
      panels: [...panels, panel],
      dock: { ...addPanelToLayout(dock, ref), hidden: false },
      focusedPanelId: panel.id,
      lastFocusedPanelId: panel.id,
      closedSession: null,
      annotations: current.map((a) =>
        a.panelId === fromPanelId && a.status !== 'sent' ? { ...a, panelId: panel.id } : a,
      ),
    }))
    sendToHost({ type: 'open-panel', panelId: panel.id, agent: panel.agent, cwd: project, ...agentSettings[agent] })
    sendToHost({ type: 'list-models', panelId: panel.id })
    sendToHost({ type: 'list-commands', panelId: panel.id })
  },

  confirmRunCommands(selectedIds) {
    const selected = get().runCommandSuggestions.filter((cmd) => selectedIds.includes(cmd.id))
    const activeTargetId = selected.find((cmd) => cmd.kind !== 'service')?.id ?? null
    set(({ runCommands: current }) => ({
      runCommands: {
        ...current,
        confirmed: true,
        commands: selected,
        autoStartIds: [],
        activeTargetId,
      },
      runCommandSuggestions: [],
    }))
  },

  dismissRunCommandSuggestions() {
    set(({ runCommands: current }) => ({
      runCommands: {
        ...current,
        confirmed: true,
        commands: [],
        autoStartIds: [],
        activeTargetId: null,
      },
      runCommandSuggestions: [],
    }))
  },

  confirmChecks(selectedIds) {
    const selected = get().checkSuggestions.filter((check) => selectedIds.includes(check.id))
    set(({ checks: current }) => ({
      checks: { ...current, confirmed: true, checks: selected },
      checkSuggestions: [],
    }))
  },

  dismissCheckSuggestions() {
    set(({ checks: current }) => ({
      checks: { ...current, confirmed: true, checks: [] },
      checkSuggestions: [],
    }))
  },

  addCheck(name, command) {
    const fields = normalizeCheckFields(name, command)
    if (!fields) return
    const id = `custom:${crypto.randomUUID()}`
    set(({ checks: current }) => ({
      checks: {
        ...current,
        confirmed: true,
        checks: addCheckToList(current.checks, { id, ...fields }),
      },
    }))
  },

  editCheck(id, name, command) {
    const fields = normalizeCheckFields(name, command)
    if (!fields) return
    set(({ checks: current }) => ({
      checks: { ...current, confirmed: true, checks: editCheckInList(current.checks, id, fields) },
    }))
  },

  removeCheck(id) {
    set(({ checks: current }) => ({
      checks: {
        ...current,
        confirmed: true,
        checks: removeCheckFromList(current.checks, id),
      },
    }))
  },

  async runCheck(id) {
    const { project, checks } = get()
    if (!project) return false
    const check = checks.checks.find((entry) => entry.id === id)
    if (!check) return false
    const result = await window.harness.checks.run(project, [check])
    return result !== null
  },

  async runAllChecks() {
    const { project, checks } = get()
    if (!project || checks.checks.length === 0) return false
    const result = await window.harness.checks.run(project, checks.checks)
    return result !== null
  },

  async stopChecks() {
    const { project } = get()
    if (!project) return
    await window.harness.checks.stop(project)
  },

  async startRunCommand(id) {
    const { project, runCommands } = get()
    if (!project) return
    const command = runCommands.commands.find((c) => c.id === id)
    if (!command) return
    set(({ runCommands: current, windowsRestartNeeded, androidRestartNeeded }) => ({
      runCommands: {
        ...current,
        autoStartIds: toggleAutoStartId(current.autoStartIds, id, true),
        activeTargetId: current.activeTargetId ?? (command.kind !== 'service' ? id : current.activeTargetId),
      },
      windowsRestartNeeded: command.kind === 'windows' ? false : windowsRestartNeeded,
      androidRestartNeeded: command.kind === 'android' ? false : androidRestartNeeded,
    }))
    await window.harness.runCommands.start(project, command)
  },

  async stopRunCommand(id) {
    const { project } = get()
    if (!project) return
    set(({ runCommands: current }) => ({
      runCommands: { ...current, autoStartIds: toggleAutoStartId(current.autoStartIds, id, false) },
    }))
    await window.harness.runCommands.stop(project, id)
  },

  async attachRunCommand(id, url) {
    const { project } = get()
    if (!project || !url.trim()) return
    const loaded = await window.harness.stage.load(url)
    set(({ runCommands: current, stageUrls }) => ({
      runCommands: {
        ...current,
        autoStartIds: toggleAutoStartId(current.autoStartIds, id, false),
        activeTargetId: id,
      },
      stageUrls: selectStageUrl(stageUrls, loaded),
    }))
    await window.harness.runCommands.attach(project, id, loaded)
  },

  async selectTargetApp(id) {
    const { runCommandStates } = get()
    set(({ runCommands: current }) => ({
      runCommands: { ...current, activeTargetId: id },
    }))
    const url = runCommandStates[id]?.url
    if (url) await get().loadStageUrl(url)
  },

  setAutoRestart(enabled) {
    set(({ runCommands: current }) => ({
      runCommands: { ...current, autoRestart: enabled },
    }))
  },

  async restartWindowsTarget() {
    const { project, runCommands, runCommandStates } = get()
    if (!project) return
    const winCmd = findRestartableWindowsCommand(
      runCommands.commands,
      runCommandStates,
      runCommands.activeTargetId,
    )
    set({ windowsRestartNeeded: false })
    if (!winCmd) return
    await window.harness.runCommands.stop(project, winCmd.id)
    await window.harness.runCommands.start(project, winCmd)
  },

  async restartAndroidTarget() {
    const { project, runCommands, runCommandStates } = get()
    if (!project) return
    const androidCmd = findRestartableAndroidCommand(
      runCommands.commands,
      runCommandStates,
      runCommands.activeTargetId,
    )
    set({ androidRestartNeeded: false })
    if (!androidCmd) return
    await window.harness.runCommands.stop(project, androidCmd.id)
    await window.harness.runCommands.start(project, androidCmd)
  },

  toggleConsole() {
    set((state) => ({ consoleOpen: !state.consoleOpen }))
  },

  clearConsole() {
    set({ consoleLogs: [], consoleHasError: false })
  },

  appendConsoleLog(source, level, text) {
    const lines = splitLogChunk(text)
    if (lines.length === 0) return
    const timestamp = Date.now()
    const incoming: ConsoleLogEntry[] = lines.map((line) => ({
      id: nextConsoleLogId++,
      source,
      level,
      text: line,
      timestamp,
    }))
    set((state) => ({
      consoleLogs: appendConsoleEntries(state.consoleLogs, incoming),
      consoleHasError: state.consoleHasError || level === 'error',
    }))
  },

  reportCrash(source, error) {
    const state = get()
    const targetPanelId = resolveCrashTargetPanelId(
      state.lastChangedPanelId,
      state.focusedPanelId,
      state.panels.map((p) => p.id),
    )
    const crash: CrashReport = {
      id: nextCrashId++,
      source,
      error,
      lines: state.consoleLogs.slice(-CRASH_LOG_LINES),
      timestamp: Date.now(),
    }
    set((current) => ({
      consoleHasError: true,
      ...(targetPanelId ? { crashOffers: { ...current.crashOffers, [targetPanelId]: crash } } : {}),
    }))
  },

  attachConsoleLogs(panelId, count = DEFAULT_ATTACH_LOG_LINES) {
    const state = get()
    const targetId =
      panelId && state.panels.some((p) => p.id === panelId)
        ? panelId
        : resolveCrashTargetPanelId(
            null,
            state.focusedPanelId,
            state.panels.map((p) => p.id),
          )
    if (!targetId || state.consoleLogs.length === 0) return
    const chip = makeAttachedLogChip(state.consoleLogs, count)
    set((current) => ({
      attachedLogs: { ...current.attachedLogs, [targetId]: [...(current.attachedLogs[targetId] ?? []), chip] },
    }))
  },

  attachCrashOffer(panelId) {
    const crash = get().crashOffers[panelId]
    if (!crash) return
    const chip = makeCrashLogChip(crash)
    set((current) => {
      const { [panelId]: _removed, ...restOffers } = current.crashOffers
      return {
        crashOffers: restOffers,
        attachedLogs: { ...current.attachedLogs, [panelId]: [...(current.attachedLogs[panelId] ?? []), chip] },
      }
    })
  },

  dismissCrashOffer(panelId) {
    set((current) => {
      if (!current.crashOffers[panelId]) return current
      const { [panelId]: _removed, ...restOffers } = current.crashOffers
      return { crashOffers: restOffers }
    })
  },

  removeAttachedLog(panelId, chipId) {
    set((current) => {
      const list = current.attachedLogs[panelId]
      if (!list) return current
      return {
        attachedLogs: { ...current.attachedLogs, [panelId]: list.filter((chip) => chip.id !== chipId) },
      }
    })
  },

  clearAttachedLogs(panelId) {
    set((current) => {
      if (!current.attachedLogs[panelId]) return current
      const { [panelId]: _removed, ...rest } = current.attachedLogs
      return { attachedLogs: rest }
    })
  },

  addRecording(panelId, pack) {
    set((current) => ({
      attachedRecordings: {
        ...current.attachedRecordings,
        [panelId]: [...(current.attachedRecordings[panelId] ?? []), pack],
      },
    }))
  },

  replaceRecording(panelId, captureId, pack) {
    set((current) => {
      const list = current.attachedRecordings[panelId]
      if (!list) return current
      return {
        attachedRecordings: {
          ...current.attachedRecordings,
          [panelId]: list.map((item) => (item.id === captureId ? { ...pack, status: 'ready' } : item)),
        },
      }
    })
  },

  addUnassignedRecording(pack) {
    set((current) => ({
      unassignedRecordings: [...current.unassignedRecordings, pack],
    }))
  },

  replaceUnassignedRecording(captureId, pack) {
    set((current) => ({
      unassignedRecordings: current.unassignedRecordings.map((item) =>
        item.id === captureId ? { ...pack, status: 'ready' } : item,
      ),
    }))
  },

  async discardRecording(panelId, captureId) {
    const project = get().project
    set((current) => {
      const list = current.attachedRecordings[panelId]
      if (!list) return current
      return {
        attachedRecordings: {
          ...current.attachedRecordings,
          [panelId]: list.filter((pack) => pack.id !== captureId),
        },
      }
    })
    if (project) await window.harness.recording.discard(project, captureId)
  },

  async discardUnassignedRecording(captureId) {
    const project = get().project
    set((current) => ({
      unassignedRecordings: current.unassignedRecordings.filter((pack) => pack.id !== captureId),
    }))
    if (project) await window.harness.recording.discard(project, captureId)
  },

  async setRecordingKept(captureId, kept) {
    const project = get().project
    if (project) await window.harness.recording.setKept(project, captureId, kept)
    set((current) => {
      const updatePack = (pack: ContextPack) => (pack.id === captureId ? { ...pack, kept } : pack)
      const attachedRecordings: Record<string, ContextPack[]> = {}
      for (const [panelId, list] of Object.entries(current.attachedRecordings)) {
        attachedRecordings[panelId] = list.map(updatePack)
      }
      const panels = current.panels.map((panel) => ({
        ...panel,
        items: panel.items.map((item) =>
          item.kind === 'recordings' ? { ...item, recordings: item.recordings.map(updatePack) } : item,
        ),
      }))
      return {
        attachedRecordings,
        unassignedRecordings: current.unassignedRecordings.map(updatePack),
        panels,
      }
    })
  },

  clearAttachedRecordings(panelId) {
    set((current) => {
      if (!current.attachedRecordings[panelId]) return current
      const { [panelId]: _removed, ...rest } = current.attachedRecordings
      return { attachedRecordings: rest }
    })
  },

  recordManualCanvasEdit(edit) {
    set((current) => ({
      manualCanvasEdits: {
        ...current.manualCanvasEdits,
        [edit.frame]: [...(current.manualCanvasEdits[edit.frame] ?? []), edit],
      },
    }))
  },

  attachManualEdits(panelId, frame) {
    set((current) => {
      const total = current.manualCanvasEdits[frame]?.length ?? 0
      const sent = current.manualEditCursor[panelId]?.[frame] ?? 0
      if (total <= sent) return current
      const existing = current.attachedManualEdits[panelId] ?? []
      if (existing.includes(frame)) return current
      return {
        attachedManualEdits: {
          ...current.attachedManualEdits,
          [panelId]: [...existing, frame],
        },
      }
    })
  },

  detachManualEdits(panelId, frame) {
    set((current) => {
      const existing = current.attachedManualEdits[panelId]
      if (!existing || !existing.includes(frame)) return current
      const next = existing.filter((f) => f !== frame)
      if (next.length === 0) {
        const { [panelId]: _removed, ...rest } = current.attachedManualEdits
        return { attachedManualEdits: rest }
      }
      return {
        attachedManualEdits: {
          ...current.attachedManualEdits,
          [panelId]: next,
        },
      }
    })
  },

  resetManualCanvasEdits(panelId, frames) {
    if (frames.length === 0) return
    const target = new Set(frames)
    set((current) => {
      const nextCursor = { ...current.manualEditCursor[panelId] }
      for (const frame of target) {
        nextCursor[frame] = current.manualCanvasEdits[frame]?.length ?? 0
      }
      const nextAttached = (current.attachedManualEdits[panelId] ?? []).filter((frame) => !target.has(frame))
      const attachedManualEdits = { ...current.attachedManualEdits }
      if (nextAttached.length > 0) attachedManualEdits[panelId] = nextAttached
      else delete attachedManualEdits[panelId]
      return {
        manualEditCursor: { ...current.manualEditCursor, [panelId]: nextCursor },
        attachedManualEdits,
      }
    })
  },

  attachFrame(panelId, frameFile) {
    set((current) => {
      const existing = current.attachedFrames[panelId] ?? []
      if (existing.includes(frameFile)) return current
      return {
        attachedFrames: {
          ...current.attachedFrames,
          [panelId]: [...existing, frameFile],
        },
      }
    })
  },

  detachFrame(panelId, frameFile) {
    set((current) => {
      const existing = current.attachedFrames[panelId]
      if (!existing || !existing.includes(frameFile)) return current
      const next = existing.filter((f) => f !== frameFile)
      if (next.length === 0) {
        const { [panelId]: _removed, ...rest } = current.attachedFrames
        return { attachedFrames: rest }
      }
      return {
        attachedFrames: {
          ...current.attachedFrames,
          [panelId]: next,
        },
      }
    })
  },

  clearAttachedFrames(panelId) {
    set((current) => {
      if (!(panelId in current.attachedFrames)) return current
      const { [panelId]: _removed, ...rest } = current.attachedFrames
      return { attachedFrames: rest }
    })
  },

  attachWindowsWindow(win) {
    if (get().androidDevice) get().detachAndroidDevice()
    set((state) => ({
      windowsTarget: win,
      windowsStageStatus: 'tracking',
      windowsMirrorUrl: null,
      windowsStageReason: null,
      runCommands: {
        ...state.runCommands,
        windowsTarget: { processName: win.processName, title: win.title },
      },
    }))
    window.harness.windowsStage.attach(win)
  },

  detachWindowsWindow() {
    set((state) => ({
      windowsTarget: null,
      windowsStageStatus: 'idle',
      windowsMirrorUrl: null,
      windowsStageReason: null,
      windowsRestartNeeded: false,
      androidRestartNeeded: false,
      runCommands: {
        ...state.runCommands,
        windowsTarget: null,
      },
    }))
    window.harness.windowsStage.detach()
  },

  attachAndroidDevice(device) {
    if (get().windowsTarget) get().detachWindowsWindow()
    const project = get().project
    const packageName = get().runCommands.androidTarget?.packageName
    const nextSavedTarget = {
      deviceId: device.id,
      kind: device.kind,
      ...(device.avdName ? { avdName: device.avdName } : {}),
      ...(packageName ? { packageName } : {}),
    }
    set((state) => {
      const runCommands = { ...state.runCommands, androidTarget: nextSavedTarget }
      if (project) void window.harness.project.saveRunCommands(project, runCommands)
      return {
        androidDevice: device,
        androidStageStatus: device.kind === 'avd' ? 'booting' : 'connecting',
        androidStageReason: null,
        androidVideoSize: null,
        runCommands,
      }
    })
    window.harness.androidStage.attach(device, { folder: project, packageName: packageName ?? null })
  },

  detachAndroidDevice() {
    // Keep runCommands.androidTarget so the last device remains remembered per project.
    set({
      androidDevice: null,
      androidStageStatus: 'idle',
      androidStageReason: null,
      androidVideoSize: null,
      androidRestartNeeded: false,
    })
    window.harness.androidStage.detach()
  },

  renameAttachedFrame(oldFile, newFile) {
    if (oldFile === newFile) return
    const oldName = oldFile.replace(/^design\//, '')
    const newName = newFile.replace(/^design\//, '')
    set((current) => {
      let changed = false
      const attachedFrames: Record<string, string[]> = {}
      for (const [panelId, files] of Object.entries(current.attachedFrames)) {
        if (files.includes(oldFile)) {
          changed = true
          attachedFrames[panelId] = [...new Set(files.map((f) => (f === oldFile ? newFile : f)))]
        } else {
          attachedFrames[panelId] = files
        }
      }
      const annotations = current.annotations.map((annotation) => {
        if (annotation.frame !== oldFile) return annotation
        changed = true
        return { ...annotation, frame: newFile }
      })
      const manualCanvasEdits = { ...current.manualCanvasEdits }
      if (oldName in manualCanvasEdits) {
        changed = true
        const moved = manualCanvasEdits[oldName]!.map((edit) => ({ ...edit, frame: newName, file: newFile }))
        manualCanvasEdits[newName] = [...(manualCanvasEdits[newName] ?? []), ...moved]
        delete manualCanvasEdits[oldName]
      }
      const manualEditCursor: Record<string, Record<string, number>> = {}
      for (const [panelId, cursors] of Object.entries(current.manualEditCursor)) {
        if (oldName in cursors) {
          changed = true
          const nextCursors = { ...cursors, [newName]: cursors[oldName]! }
          delete nextCursors[oldName]
          manualEditCursor[panelId] = nextCursors
        } else {
          manualEditCursor[panelId] = cursors
        }
      }
      const attachedManualEdits: Record<string, string[]> = {}
      for (const [panelId, frames] of Object.entries(current.attachedManualEdits)) {
        if (frames.includes(oldName)) {
          changed = true
          attachedManualEdits[panelId] = [...new Set(frames.map((f) => (f === oldName ? newName : f)))]
        } else {
          attachedManualEdits[panelId] = frames
        }
      }
      return changed
        ? { attachedFrames, annotations, manualCanvasEdits, manualEditCursor, attachedManualEdits }
        : current
    })
  },

  removeAttachedFrame(frameFile) {
    const frameName = frameFile.replace(/^design\//, '')
    set((current) => {
      let changed = false
      const attachedFrames: Record<string, string[]> = {}
      for (const [panelId, files] of Object.entries(current.attachedFrames)) {
        const filtered = files.filter((f) => f !== frameFile)
        if (filtered.length !== files.length) changed = true
        if (filtered.length > 0) attachedFrames[panelId] = filtered
      }
      const manualCanvasEdits = { ...current.manualCanvasEdits }
      if (frameName in manualCanvasEdits) {
        changed = true
        delete manualCanvasEdits[frameName]
      }
      const manualEditCursor: Record<string, Record<string, number>> = {}
      for (const [panelId, cursors] of Object.entries(current.manualEditCursor)) {
        if (frameName in cursors) {
          changed = true
          const nextCursors = { ...cursors }
          delete nextCursors[frameName]
          if (Object.keys(nextCursors).length > 0) manualEditCursor[panelId] = nextCursors
        } else {
          manualEditCursor[panelId] = cursors
        }
      }
      const attachedManualEdits: Record<string, string[]> = {}
      for (const [panelId, frames] of Object.entries(current.attachedManualEdits)) {
        const filtered = frames.filter((f) => f !== frameName)
        if (filtered.length !== frames.length) changed = true
        if (filtered.length > 0) attachedManualEdits[panelId] = filtered
      }
      return changed ? { attachedFrames, manualCanvasEdits, manualEditCursor, attachedManualEdits } : current
    })
  },
}))

/** The Annotations whose pins the Stage shows: those of chats that are open, not parked. */
export function useStageAnnotations(): Annotation[] {
  const annotations = useHarness((s) => s.annotations)
  const parkedChats = useHarness((s) => s.parkedChats)
  return useMemo(() => stageAnnotations(annotations, parkedChats), [annotations, parkedChats])
}

/** A panel's display name: its Session's custom or auto name, or "New session". */
export function panelLabel(state: Pick<HarnessState, 'sessionNames' | 'sessions'>, panel: PanelState): string {
  if (!panel.sessionId) return 'New session'
  const autoName = state.sessions[panel.agent].find((s) => s.sessionId === panel.sessionId)?.name
  return state.sessionNames[panel.sessionId] ?? autoName ?? 'New session'
}

/** Label for a panel option in annotation target/move pickers, marking minimized panels in the Tray. */
export function panelOptionLabel(
  state: Pick<HarnessState, 'sessionNames' | 'sessions'>,
  panel: PanelState,
  minimized: boolean,
): string {
  return `${AGENT_NAMES[panel.agent]} · ${panelLabel(state, panel)}${minimized ? ' (Tray)' : ''}`
}

/** Each panel's overlaps: other panels whose unreviewed changes share files with its own. */
export function panelOverlaps(panels: readonly PanelState[], project: string | null): Record<string, Overlap[]> {
  return findOverlaps(
    panels.map((panel) => ({
      id: panel.id,
      diffs: panel.items.flatMap((item) =>
        item.kind === 'diff' ? [{ files: item.files.map((file) => file.path), reviewed: item.reviewed }] : [],
      ),
    })),
    project ?? '',
  )
}

/**
 * What the panel's overlap badge says ("Codex · Fix login also changed src/app.ts"), one line per other panel,
 * or null with no overlap. A string, so a selector on it re-renders only when it changes.
 */
export function overlapSummary(
  state: Pick<HarnessState, 'project' | 'panels' | 'sessionNames' | 'sessions'>,
  panelId: string,
): string | null {
  const overlaps = panelOverlaps(state.panels, state.project)[panelId]
  if (!overlaps) return null
  return overlaps
    .map(({ panelId: otherId, files }) => {
      const other = state.panels.find((p) => p.id === otherId)!
      return `${AGENT_NAMES[other.agent]} · ${panelLabel(state, other)} also changed ${files.join(', ')}`
    })
    .join('\n')
}

/**
 * Which Agents have unreviewed turn diffs touching the given Canvas Frame file (e.g. `design/home.html`),
 * or null when none do. Last write wins when editing a Frame with an overlap badge.
 */
export function frameOverlapSummary(
  state: Pick<HarnessState, 'project' | 'panels' | 'sessionNames' | 'sessions'>,
  frameFile: string,
): string | null {
  const project = state.project ?? ''
  const target = relativePath(frameFile, project).toLowerCase()
  const lines: string[] = []
  for (const panel of state.panels) {
    const touched = panel.items.some(
      (item) =>
        item.kind === 'diff' &&
        !item.reviewed &&
        item.files.some((file) => relativePath(file.path, project).toLowerCase() === target),
    )
    if (touched) lines.push(`${AGENT_NAMES[panel.agent]} · ${panelLabel(state, panel)} touched ${frameFile}`)
  }
  return lines.length > 0 ? lines.join('\n') : null
}

/** The Agent output a localhost URL can turn up in: replies and tool results (a dev server's log). */
function agentOutput(event: AgentEvent): string {
  if (event.type === 'message-completed') return event.text
  if (event.type === 'tool-call-completed') return event.output
  return ''
}

onHostMessage((message) => {
  if (message.type === 'sessions-listed') {
    const agent = pendingListRequests.get(message.requestId)
    pendingListRequests.delete(message.requestId)
    if (!agent) return
    useHarness.setState(({ sessions }) => ({
      sessions: { ...sessions, [agent]: message.sessions },
      sessionsLoading: false,
      sessionsError: message.error ?? null,
    }))
    return
  }

  if (message.type === 'models-listed') {
    useHarness.setState(({ panels }) => ({
      modelsLoading: false,
      panels: panels.map((panel) => (panel.id === message.panelId ? { ...panel, models: message.models } : panel)),
    }))
    return
  }

  if (message.type === 'commands-listed') {
    useHarness.setState(({ panels }) => ({
      panels: panels.map((panel) => (panel.id === message.panelId ? { ...panel, commands: message.commands, commandsListed: true } : panel)),
    }))
    return
  }

  if (message.type === 'session-replay') {
    useHarness.setState(({ panels }) => ({
      panels: panels.map((panel) =>
        panel.id === message.panelId ? replaySession(panel, message.events) : panel,
      ),
    }))
    return
  }

  if (message.type === 'turn-diff') {
    useHarness.setState(({ panels, lastChangedPanelId }) => ({
      panels: panels.map((panel) =>
        panel.id === message.panelId ? applyLoggedEvent(panel, message.diff) : panel,
      ),
      lastChangedPanelId: message.diff.files.length > 0 ? message.panelId : lastChangedPanelId,
    }))
    if (message.diff.files.length > 0) {
      const state = useHarness.getState()
      if (state.stageUrls.current) {
        window.harness.stage.reload()
      }
      const windowsRestartAction = decideWindowsRestartAction(
        state.runCommands.commands,
        state.runCommandStates,
        state.runCommands.activeTargetId,
        state.runCommands.autoRestart,
      )
      const androidRestartAction = decideAndroidRestartAction(
        state.runCommands.commands,
        state.runCommandStates,
        state.runCommands.activeTargetId,
        state.runCommands.autoRestart,
      )
      // Match Stage toolbar precedence so only the active/shown Target App restarts or lights up.
      const useAndroidRestart =
        androidRestartAction !== 'none' && (Boolean(state.androidDevice) || windowsRestartAction === 'none')
      if (useAndroidRestart) {
        if (androidRestartAction === 'restart') void state.restartAndroidTarget()
        else useHarness.setState({ androidRestartNeeded: true })
      } else if (windowsRestartAction === 'restart') {
        void state.restartWindowsTarget()
      } else if (windowsRestartAction === 'notify') {
        useHarness.setState({ windowsRestartNeeded: true })
      }
    }
    return
  }

  if (message.type === 'turn-settled') {
    sendNextQueued(message.panelId)
    return
  }

  if (message.type !== 'agent-event') return // Set up your Agents' messages go to setup.ts.

  useHarness.setState(({ panels, dock }) => {
    const nextPanels = panels.map((panel) => (panel.id === message.panelId ? applyAgentEvent(panel, message.event) : panel))
    const started = panels.find((panel) => panel.id === message.panelId)?.started
    const nextDock =
      message.event.type === 'session-started' && started ? updatePanelSession(dock, message.panelId, message.event.sessionId) : dock
    return nextDock === dock ? { panels: nextPanels } : { panels: nextPanels, dock: nextDock }
  })

  const panel = useHarness.getState().panels.find((p) => p.id === message.panelId)
  if (!panel) return
  for (const url of findLocalUrls(agentOutput(message.event))) {
    const previous = useHarness.getState().stageUrls
    const { urls, load } = recordDetectedUrl(previous, url, panel, Date.now())
    useHarness.setState({ stageUrls: urls })
    if (load) {
      void window.harness.stage.load(url)
    } else if (previous.current && previous.current !== url && !previous.pinned) {
      const current = previous.current
      void window.harness.stage.isServing([current, url]).then(([currentServing = false, nextServing = false]) => {
        const latest = useHarness.getState().stageUrls
        if (latest.current !== current || !shouldAutoSwitch(latest, currentServing, nextServing)) return
        useHarness.setState({ stageUrls: selectStageUrl(latest, url, false) })
        void window.harness.stage.load(url)
      })
    }
  }
})

// Drafts change on every keystroke and can hold images, so they are saved in batches.
const DRAFT_SAVE_DELAY_MS = 250
let unsavedDrafts: { project: string; data: SavedDrafts } | null = null
let draftSaveTimer: ReturnType<typeof setTimeout> | undefined

function flushDrafts(): void {
  clearTimeout(draftSaveTimer)
  if (!unsavedDrafts) return
  const { project, data } = unsavedDrafts
  unsavedDrafts = null
  void window.harness.project.saveDrafts(project, data)
}
window.addEventListener('pagehide', flushDrafts)

useHarness.subscribe((state, previous) => {
  if (!state.project || state.project !== restoredDraftsProject) return
  if (state.drafts === previous.drafts && state.parkedChats === previous.parkedChats) return
  unsavedDrafts = { project: state.project, data: { drafts: state.drafts, parked: state.parkedChats } }
  clearTimeout(draftSaveTimer)
  draftSaveTimer = setTimeout(flushDrafts, DRAFT_SAVE_DELAY_MS)
})

// Each project remembers its detected URLs, Dock layout, and unsent/unresolved Annotations.
useHarness.subscribe((state, previous) => {
  if (state.project && state.project === restoredProject && state.stageUrls.entries !== previous.stageUrls.entries) {
    void window.harness.project.saveStageUrls(state.project, state.stageUrls.entries)
  }
  if (state.project && state.project === restoredStageModeProject && state.stageMode !== previous.stageMode) {
    void window.harness.project.saveStageMode(state.project, state.stageMode)
  }
  if (state.project && state.project === restoredLayoutProject && state.dock !== previous.dock) {
    void window.harness.project.saveDockLayout(state.project, state.dock)
  }
  if (state.project && state.project === restoredAnnotationsProject && state.annotations !== previous.annotations) {
    void window.harness.project.saveAnnotations(state.project, state.annotations)
  }
  if (state.project && state.project === restoredRunCommandsProject && state.runCommands !== previous.runCommands) {
    void window.harness.project.saveRunCommands(state.project, state.runCommands)
  }
  if (state.project && state.project === restoredChecksProject && state.checks !== previous.checks) {
    void window.harness.project.saveChecks(state.project, state.checks)
  }
})

window.harness.runCommands.onEvent((event) => {
  const state = useHarness.getState()
  if (event.folder !== state.project) return
  if (event.type === 'log') {
    state.appendConsoleLog(event.commandName, event.stream === 'stderr' ? 'warn' : 'info', event.text)
    return
  }
  if (event.type === 'state') {
    const stopped = event.state.status === 'stopped' || event.state.status === 'failed'
    useHarness.setState(({ runCommandStates, runCommands }) => ({
      runCommandStates: { ...runCommandStates, [event.state.id]: event.state },
      ...(stopped && runCommands.autoStartIds.includes(event.state.id)
        ? {
            runCommands: {
              ...runCommands,
              autoStartIds: toggleAutoStartId(runCommands.autoStartIds, event.state.id, false),
            },
          }
        : {}),
    }))
    if (event.state.status === 'failed') {
      const failedCmd = state.runCommands.commands.find((c) => c.id === event.state.id)
      const source = failedCmd?.name ?? event.state.id
      const code = event.state.exitCode === null || event.state.exitCode === undefined ? 'unknown' : String(event.state.exitCode)
      const error = `Run Command "${source}" exited with code ${code}`
      useHarness.getState().appendConsoleLog(source, 'error', error)
      useHarness.getState().reportCrash(source, error)
      if (failedCmd?.kind === 'windows') useHarness.getState().detachWindowsWindow()
    } else if (event.state.status === 'running' && event.state.pid !== undefined) {
      const cmd = state.runCommands.commands.find((c) => c.id === event.state.id)
      if (cmd?.kind === 'windows') {
        void window.harness.windowsStage.attachByPid(event.state.pid).then((win) => {
          if (win && useHarness.getState().project === event.folder) {
            useHarness.getState().attachWindowsWindow(win)
          }
        })
      }
    } else if (event.state.status === 'stopped') {
      const cmd = state.runCommands.commands.find((c) => c.id === event.state.id)
      if (cmd?.kind === 'windows') useHarness.getState().detachWindowsWindow()
    }
    return
  }
  const cmd = state.runCommands.commands.find((c) => c.id === event.commandId)
  if (cmd?.kind === 'service') return
  const previous = state.stageUrls
  const isActive = state.runCommands.activeTargetId === event.commandId
  const shouldLoad = previous.current === null || isActive
  const nextUrls = shouldLoad ? selectStageUrl(previous, event.url, isActive) : previous
  useHarness.setState({ stageUrls: nextUrls })
  if (shouldLoad) void window.harness.stage.load(event.url)
})

window.harness.checks.onEvent((event) => {
  const state = useHarness.getState()
  if (event.folder !== state.project) return
  if (event.type === 'log') {
    state.appendConsoleLog(`Check: ${event.checkName}`, event.stream === 'stderr' ? 'warn' : 'info', event.text)
    return
  }
  if (event.type === 'batch') {
    useHarness.setState({ checkBatchActive: event.active })
    return
  }
  if (event.type === 'status') {
    useHarness.setState(({ checkRunStates, checkResults }) => {
      if (event.status === 'running') {
        const { [event.checkId]: _previous, ...rest } = checkResults
        return {
          checkRunStates: { ...checkRunStates, [event.checkId]: event.status },
          checkResults: rest,
        }
      }
      return { checkRunStates: { ...checkRunStates, [event.checkId]: event.status } }
    })
    return
  }
  useHarness.setState(({ checkRunStates, checkResults }) => ({
    checkRunStates: { ...checkRunStates, [event.result.checkId]: event.result.status },
    checkResults: { ...checkResults, [event.result.checkId]: event.result },
  }))
})

window.harness.stage.onConsoleEvent((event) => {
  const state = useHarness.getState()
  if (event.type === 'log') {
    state.appendConsoleLog('browser', event.level, event.text)
    return
  }
  state.reportCrash('browser', event.error)
})

window.harness.windowsStage.onEvent((event) => {
  if (event.type === 'closed') {
    const state = useHarness.getState()
    const error = `Windows Target App "${event.window.title}" closed unexpectedly`
    state.appendConsoleLog(event.window.processName || 'windows', 'error', error)
    if (event.unexpected) state.reportCrash(event.window.processName || 'windows', error)
    useHarness.setState({
      windowsTarget: null,
      windowsStageStatus: 'closed',
      windowsMirrorUrl: null,
      windowsStageReason: null,
    })
    return
  }
  useHarness.setState({
    windowsStageStatus: event.status,
    windowsMirrorUrl: event.mirrorDataUrl ?? null,
    windowsStageReason: event.reason ?? null,
    ...(event.window ? { windowsTarget: event.window } : {}),
  })
})

window.harness.androidStage.onEvent((event) => {
  const state = useHarness.getState()
  if (event.type === 'log') {
    const source = event.tag ? `logcat:${event.tag}` : 'logcat'
    state.appendConsoleLog(source, event.level, event.text)
    return
  }
  if (event.type === 'crash') {
    const source = event.packageName ? `logcat:${event.packageName}` : 'logcat'
    state.appendConsoleLog(source, 'error', event.error)
    state.reportCrash(source, event.error)
    return
  }
  useHarness.setState({
    androidStageStatus: event.status,
    androidStageReason: event.reason ?? null,
    ...(event.device ? { androidDevice: event.device } : {}),
    ...(event.videoWidth && event.videoHeight
      ? { androidVideoSize: { width: event.videoWidth, height: event.videoHeight } }
      : {}),
  })
})
