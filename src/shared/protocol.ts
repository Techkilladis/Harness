// The typed contract on the MessagePort between a renderer and the Agent host (ADR 0002),
// plus the small API the preload exposes to the renderer. Main only brokers the port.
import type { UpdateAction, UpdateBusySource, UpdateCheckResult, UpdateCorner, UpdateView } from './update'
import type {
  AgentEvent,
  AgentId,
  AgentSettings,
  ImageAttachment,
  ModelOption,
  PermissionDecision,
  PermissionMode,
  SessionSummary,
  SlashCommand,
} from './agent'
import type { AgentStatus, SetupAction } from './agent-setup'
import type {
  AndroidDeviceInfo,
  AndroidInputEvent,
  AndroidStageEvent,
  ScrcpyVideoPacket,
} from './android-stage'
import type { Annotation, AnnotationRecord, LiveAnnotateEvent, OverlayPin, StageFreezeResult } from './annotations'
import type { SavedDrafts } from './drafts'
import type {
  CanvasFrame,
  CanvasOpenResult,
  CanvasStyleProperty,
  DesignToken,
  FrameDeletePatchResult,
  FrameFilePatchResult,
  FrameOpResult,
  FramePosition,
  FrameRestorePatchResult,
  FrameStylePatchResult,
  FrameTextPatchResult,
  StageMode,
} from './canvas'
import type { CheckBatchResult, CheckDefinition, CheckEvent, SavedChecks } from './checks'
import type { ConsoleLogLevel } from './console'
import type { DockLayout } from './dock-layout'
import type { LoggedEvent, TurnDiffEvent } from './event-log'
import type { CapturedRecordingInputEvent, ContextPack, RecordingEvent, StillFrameInput } from './recording'
import type { RunCommand, RunCommandEvent, RunCommandState, SavedRunCommands } from './run-commands'
import type { AndroidElementHit } from './android-uia'
import type { StageUrlEntry } from './stage-urls'
import type { WindowsElementHit } from './uia'
import type { WindowsStageEvent, WindowsWindowInfo } from './windows-stage'

export type RendererToHost =
  | {
      type: 'open-panel'
      panelId: string
      agent: AgentId
      cwd: string
      sessionId?: string
      model?: string
      effort?: string
      permissionMode?: PermissionMode
    }
  | { type: 'list-sessions'; requestId: string; agent: AgentId; cwd: string }
  | { type: 'list-models'; panelId: string }
  | { type: 'list-commands'; panelId: string }
  | { type: 'set-model'; panelId: string; model: string }
  | { type: 'set-effort'; panelId: string; effort: string }
  | { type: 'set-permission-mode'; panelId: string; mode: PermissionMode }
  | {
      type: 'start-turn'
      panelId: string
      prompt: string
      images?: readonly ImageAttachment[]
      annotations?: readonly AnnotationRecord[]
      recordings?: readonly ContextPack[]
    }
  /** Stop or Esc: the Agent stops the open turn natively. */
  | { type: 'interrupt-turn'; panelId: string }
  | { type: 'respond-permission'; panelId: string; requestId: string; decision: PermissionDecision }
  | { type: 'close-panel'; panelId: string }
  /** Set up your Agents: whether the first-run cards were finished. */
  | { type: 'load-setup' }
  | { type: 'finish-setup' }
  /** Checks, installs, signs in, logs out or switches account; output streams back, then agent-setup-done. */
  | { type: 'agent-setup'; agent: AgentId; action: SetupAction }
  /** Overrides the Agent's binary (null clears it), then re-checks. */
  | { type: 'set-agent-binary'; agent: AgentId; path: string | null }

export type HostToRenderer =
  | { type: 'agent-event'; panelId: string; event: AgentEvent }
  | { type: 'turn-diff'; panelId: string; diff: TurnDiffEvent }
  /** A turn ended and its diff (if any) went out: the next queued prompt can go. */
  | { type: 'turn-settled'; panelId: string }
  | { type: 'session-replay'; panelId: string; events: LoggedEvent[] }
  | { type: 'sessions-listed'; requestId: string; sessions: SessionSummary[]; error?: string }
  | { type: 'models-listed'; panelId: string; models: ModelOption[]; error?: string }
  | { type: 'commands-listed'; panelId: string; commands: SlashCommand[]; error?: string }
  | { type: 'setup-loaded'; firstRunDone: boolean }
  | { type: 'agent-setup-output'; agent: AgentId; text: string }
  | { type: 'agent-setup-done'; agent: AgentId; action: SetupAction; ok: boolean; status: AgentStatus; error?: string }
  /** A sign-in page for the user's browser (Codex's authUrl). */
  | { type: 'open-url'; url: string }

/** Posted to the renderer's main world with the Agent host port attached. */
export const AGENT_PORT_MESSAGE = 'harness:agent-port'

/** ipcMain / ipcRenderer channels behind HarnessApi. */
export const IPC = {
  pickProject: 'project:pick',
  loadRecentProjects: 'project:load-recent',
  addRecentProject: 'project:add-recent',
  stageLoad: 'stage:load',
  stageBounds: 'stage:bounds',
  stageIsServing: 'stage:is-serving',
  stagePause: 'stage:pause',
  stageFreeze: 'stage:freeze',
  stageResume: 'stage:resume',
  stageReload: 'stage:reload',
  stageWatch: 'stage:watch',
  stageAnnotateStart: 'stage:annotate-start',
  stageAnnotateStop: 'stage:annotate-stop',
  stageAnnotatePins: 'stage:annotate-pins',
  stageAnnotateEvent: 'stage:annotate-event',
  stageConsoleEvent: 'stage:console-event',
  loadStageUrls: 'project:load-stage-urls',
  saveStageUrls: 'project:save-stage-urls',
  loadStageMode: 'project:load-stage-mode',
  saveStageMode: 'project:save-stage-mode',
  canvasOpen: 'canvas:open',
  canvasClose: 'canvas:close',
  canvasAddPointers: 'canvas:add-pointers',
  canvasSavePositions: 'canvas:save-positions',
  canvasCaptureFrame: 'canvas:capture-frame',
  canvasPatchDataId: 'canvas:patch-data-id',
  canvasPatchText: 'canvas:patch-text',
  canvasPatchStyle: 'canvas:patch-style',
  canvasDeleteElement: 'canvas:delete-element',
  canvasRestoreElement: 'canvas:restore-element',
  canvasDuplicateFrame: 'canvas:duplicate-frame',
  canvasRenameFrame: 'canvas:rename-frame',
  canvasDeleteFrame: 'canvas:delete-frame',
  canvasSetFrameWidth: 'canvas:set-frame-width',
  canvasChanged: 'canvas:changed',
  loadSessionNames: 'project:load-session-names',
  saveSessionNames: 'project:save-session-names',
  loadAgentSettings: 'project:load-agent-settings',
  saveAgentSettings: 'project:save-agent-settings',
  loadDockLayout: 'project:load-dock-layout',
  saveDockLayout: 'project:save-dock-layout',
  loadAnnotations: 'project:load-annotations',
  saveAnnotations: 'project:save-annotations',
  loadDrafts: 'project:load-drafts',
  saveDrafts: 'project:save-drafts',
  loadRunCommands: 'project:load-run-commands',
  saveRunCommands: 'project:save-run-commands',
  loadChecks: 'project:load-checks',
  saveChecks: 'project:save-checks',
  checksSuggest: 'checks:suggest',
  checksRun: 'checks:run',
  checksStop: 'checks:stop',
  checksEvent: 'checks:event',
  runCommandsSuggest: 'run-commands:suggest',
  runCommandsStart: 'run-commands:start',
  runCommandsStop: 'run-commands:stop',
  runCommandsAttach: 'run-commands:attach',
  runCommandsStopAll: 'run-commands:stop-all',
  runCommandsListStates: 'run-commands:list-states',
  runCommandsEvent: 'run-commands:event',
  windowsStageList: 'windows-stage:list',
  windowsStageAttach: 'windows-stage:attach',
  windowsStageAttachPid: 'windows-stage:attach-pid',
  windowsStageDetach: 'windows-stage:detach',
  windowsStageSync: 'windows-stage:sync',
  windowsStageFreeze: 'windows-stage:freeze',
  windowsStageElementAt: 'windows-stage:element-at',
  windowsStageEvent: 'windows-stage:event',
  androidStageList: 'android-stage:list',
  androidStageAttach: 'android-stage:attach',
  androidStageDetach: 'android-stage:detach',
  androidStageInput: 'android-stage:input',
  androidStageVideo: 'android-stage:video',
  androidStageEvent: 'android-stage:event',
  androidStageFreeze: 'android-stage:freeze',
  androidStageElementAt: 'android-stage:element-at',
  recordingStart: 'recording:start',
  recordingCaptureStill: 'recording:capture-still',
  recordingSetPaused: 'recording:set-paused',
  recordingStop: 'recording:stop',
  recordingDiscard: 'recording:discard',
  recordingPrepareAgy: 'recording:prepare-agy',
  recordingSetKept: 'recording:set-kept',
  recordingGetMicDevice: 'recording:get-mic-device',
  recordingSetMicDevice: 'recording:set-mic-device',
  recordingInputEvent: 'recording:input-event',
  storageGetStats: 'storage:get-stats',
  storageClearRawVideo: 'storage:clear-raw-video',
  listProjectFiles: 'project:list-files',
  updateView: 'update:view',
  updateAction: 'update:action',
  updateCheck: 'update:check',
  updateBusy: 'update:busy',
  updateCorner: 'update:corner',
  updateCardHeight: 'update:card-height',
  appVersion: 'app:version',
} as const

export interface StageBounds {
  x: number
  y: number
  width: number
  height: number
}

export type StageConsoleEvent =
  | { type: 'log'; level: ConsoleLogLevel; text: string }
  | { type: 'crash'; error: string }

export interface RecordingStartResult {
  captureId: string
  sourceId: string | null
  cropBounds: StageBounds
  capturesDir: string
  fullSource?: boolean
  hooksFailed?: boolean
  physicalTouchesNotCaptured?: boolean
}

export interface RecordingStopPayload {
  folder: string
  captureId: string
  durationSec: number
  url?: string
  videoBytes?: Uint8Array
  wavBytes?: Uint8Array
  stillFrames?: StillFrameInput[]
  events?: RecordingEvent[]
  hooksFailed?: boolean
  physicalTouchesNotCaptured?: boolean
}

export interface StorageStats {
  totalBytes: number
  rawMediaBytes: number
  packCount: number
  keptCount: number
}

export interface ClearRawVideoResult {
  deletedRawBytes: number
  deletedRawFiles: number
}

/** Exposed on `window.harness` by the preload. */
export interface HarnessApi {
  /** Shows the folder dialog; null when cancelled. */
  pickProjectFolder(): Promise<string | null>
  stage: {
    /** Loads a Target App URL into the Stage; returns the URL actually loaded. */
    load(url: string): Promise<string>
    setBounds(bounds: StageBounds): void
    /** For each URL, whether a server still answers there. */
    isServing(urls: string[]): Promise<boolean[]>
    /**
     * Hides the native Stage view so HTML (a dropdown) can show where it was; returns a still of the page
     * to show in its place, or null while the Stage is empty.
     */
    pause(): Promise<string | null>
    /** Freezes the Stage for Annotate mode: captures a still and a snapshot of the visible DOM tree. */
    freeze(): Promise<StageFreezeResult | null>
    resume(): void
    /** Enables live Shadow DOM Annotate mode directly inside the Stage WebContentsView. */
    startAnnotate(pins: OverlayPin[]): Promise<boolean>
    /** Exits live Annotate mode and removes the injected overlay from the Stage. */
    stopAnnotate(): void
    /** Syncs unsent annotation pins into the active live Annotate overlay. */
    setAnnotatePins(pins: OverlayPin[]): void
    /** Subscribes to annotation submissions and Esc exits from the live Stage overlay. */
    onAnnotateEvent(listener: (event: LiveAnnotateEvent) => void): () => void
    /** Subscribes to browser console messages and uncaught page errors from the Stage. */
    onConsoleEvent(listener: (event: StageConsoleEvent) => void): () => void
    /** Reloads the loaded Stage Target App (bypassing cache); deferred only while paused or typing an annotation. */
    reload(): void
    /** Watches the project folder for non-ignored file changes and auto-reloads the Stage. */
    watch(folder: string | null): void
  }
  project: {
    /** Recently opened project folders, most recent first. */
    loadRecent(): Promise<string[]>
    addRecent(folder: string): Promise<string[]>
    /** The detected Stage URLs this project folder remembers. */
    loadStageUrls(folder: string): Promise<StageUrlEntry[]>
    saveStageUrls(folder: string, urls: StageUrlEntry[]): Promise<void>
    /** Remembered Stage mode (Target App | Canvas) for this project folder. */
    loadStageMode(folder: string): Promise<StageMode>
    saveStageMode(folder: string, mode: StageMode): Promise<void>
    /** Custom Harness display names for Sessions in this project folder. */
    loadSessionNames(folder: string): Promise<Record<string, string>>
    saveSessionNames(folder: string, names: Record<string, string>): Promise<void>
    /** Remembered model, effort and permission-mode defaults per Agent for this project folder. */
    loadAgentSettings(folder: string): Promise<Partial<Record<AgentId, AgentSettings>>>
    saveAgentSettings(folder: string, settings: Partial<Record<AgentId, AgentSettings>>): Promise<void>
    /** Saved Dock layout (side, width, hidden, tabs, stacked areas, Sessions) for this project folder. */
    loadDockLayout(folder: string): Promise<DockLayout | null>
    saveDockLayout(folder: string, layout: DockLayout): Promise<void>
    /** Unsent and unresolved Annotations and their pins for this project folder. */
    loadAnnotations(folder: string): Promise<Annotation[]>
    saveAnnotations(folder: string, annotations: Annotation[]): Promise<void>
    /** Unsent composer drafts and the chats they belong to, for this project folder. */
    loadDrafts(folder: string): Promise<SavedDrafts>
    saveDrafts(folder: string, drafts: SavedDrafts): Promise<void>
    /** Confirmed Run Commands, auto-start ids and active Target App for this project folder. */
    loadRunCommands(folder: string): Promise<SavedRunCommands>
    saveRunCommands(folder: string, runCommands: SavedRunCommands): Promise<void>
    /** Confirmed Checks and auto-run opt-in for this project folder. */
    loadChecks(folder: string): Promise<SavedChecks>
    saveChecks(folder: string, checks: SavedChecks): Promise<void>
    /** Project-relative file paths respecting `.gitignore`. */
    listFiles(folder: string): Promise<string[]>
  }
  checks: {
    /** Suggests Checks from the project's package.json scripts. */
    suggest(folder: string): Promise<CheckDefinition[]>
    /** Runs one Check or a batch in order; resolves null when a batch is already active. */
    run(folder: string, checks: CheckDefinition[]): Promise<CheckBatchResult | null>
    /** Stops the active Check and cancels the rest of its batch. */
    stop(folder: string): Promise<void>
    onEvent(listener: (event: CheckEvent) => void): () => void
  }
  runCommands: {
    suggest(folder: string): Promise<RunCommand[]>
    start(folder: string, command: RunCommand): Promise<RunCommandState>
    stop(folder: string, commandId: string): Promise<void>
    attach(folder: string, commandId: string, url: string): Promise<RunCommandState>
    stopAll(folder: string): Promise<void>
    listStates(folder: string): Promise<RunCommandState[]>
    onEvent(listener: (event: RunCommandEvent) => void): () => void
  }
  windowsStage: {
    listWindows(): Promise<WindowsWindowInfo[]>
    attach(window: WindowsWindowInfo): void
    attachByPid(pid: number): Promise<WindowsWindowInfo | null>
    detach(): void
    sync(bounds: StageBounds, visible: boolean): void
    freeze(): Promise<string | null>
    elementAt(nx: number, ny: number): Promise<WindowsElementHit | null>
    onEvent(listener: (event: WindowsStageEvent) => void): () => void
  }
  androidStage: {
    listDevices(): Promise<AndroidDeviceInfo[]>
    attach(device: AndroidDeviceInfo, options?: { folder?: string | null; packageName?: string | null }): void
    detach(): void
    sendInput(event: AndroidInputEvent): void
    freeze(): Promise<void>
    elementAt(nx: number, ny: number): Promise<AndroidElementHit | null>
    onVideoPacket(listener: (packet: ScrcpyVideoPacket) => void): () => void
    onEvent(listener: (event: AndroidStageEvent) => void): () => void
  }
  recording: {
    start(folder: string): Promise<RecordingStartResult>
    captureStill(): Promise<string | null>
    setPaused(paused: boolean): Promise<void>
    stop(payload: RecordingStopPayload): Promise<ContextPack>
    discard(folder: string, captureId: string): Promise<void>
    prepareAgy(folder: string, captureId: string): Promise<string>
    setKept(folder: string, captureId: string, kept: boolean): Promise<void>
    getMicDevice(): Promise<string | null>
    setMicDevice(deviceId: string | null): Promise<void>
    /** Subscribes to DOM click and key input events captured from the Stage while recording. */
    onInputEvent(listener: (event: CapturedRecordingInputEvent) => void): () => void
  }
  canvas: {
    open(folder: string): Promise<CanvasOpenResult>
    close(): void
    addPointers(folder: string, files: string[]): Promise<string[]>
    savePositions(folder: string, positions: Record<string, FramePosition>): Promise<void>
    captureFrame(bounds: StageBounds): Promise<string | null>
    patchDataId(
      folder: string,
      frameFile: string,
      target: { selector: string; dataId?: string },
    ): Promise<FrameFilePatchResult>
    patchText(
      folder: string,
      frameFile: string,
      target: { selector: string; dataId?: string; text: string },
    ): Promise<FrameTextPatchResult>
    patchStyle(
      folder: string,
      frameFile: string,
      target: { selector: string; dataId?: string; property: CanvasStyleProperty; value: string | null },
    ): Promise<FrameStylePatchResult>
    deleteElement(
      folder: string,
      frameFile: string,
      target: { selector: string; dataId?: string },
    ): Promise<FrameDeletePatchResult>
    restoreElement(
      folder: string,
      frameFile: string,
      target: { offset: number; html: string; dataId?: string },
    ): Promise<FrameRestorePatchResult>
    duplicateFrame(folder: string, frameName: string): Promise<FrameOpResult>
    renameFrame(folder: string, frameName: string, newName: string): Promise<FrameOpResult>
    deleteFrame(folder: string, frameName: string): Promise<FrameOpResult>
    setFrameWidth(folder: string, frameName: string, width: number): Promise<FrameOpResult>
    onChanged(listener: (payload: { frames: CanvasFrame[]; tokens: DesignToken[] }) => void): () => void
  }
  storage: {
    getStats(): Promise<StorageStats>
    clearRawVideo(): Promise<ClearRawVideoResult>
  }
  update: {
    /** The installed Harness version. */
    version(): Promise<string>
    /** Asks GitHub Releases for a newer version; finding one shows the update card. */
    check(): Promise<UpdateCheckResult>
    /** Holds the restart card back while an Agent or a Recording is running. */
    setBusy(source: UpdateBusySource, busy: boolean): void
    /** The bottom corner the card sits in. */
    setCorner(corner: UpdateCorner): void
    /** For the card's own page: what to show, or null for nothing. */
    onView(listener: (view: UpdateView | null) => void): () => void
    act(action: UpdateAction): void
    setCardHeight(height: number): void
  }
}
