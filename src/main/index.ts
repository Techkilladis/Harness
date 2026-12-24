// Main owns windows and the Stage, and brokers MessagePorts between renderers and the Agent host.
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, MessageChannelMain, protocol, screen, shell, utilityProcess, WebContentsView } from 'electron'
import updaterPkg from 'electron-updater'
import { randomBytes, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentId, AgentSettings } from '../shared/agent'
import type { Annotation, FrozenTree, OverlayAnnotationPayload, OverlayPin, RawReactSource } from '../shared/annotations'
import type { CheckDefinition, SavedChecks } from '../shared/checks'
import type { SavedDrafts } from '../shared/drafts'
import { CANVAS_PROTOCOL, injectFrameBridge, type FramePosition, type StageMode } from '../shared/canvas'
import { browserConsoleLevel, isUncaughtPageError } from '../shared/console'
import type { DockLayout } from '../shared/dock-layout'
import { AGENT_PORT_MESSAGE, IPC, type RecordingStopPayload, type StageBounds } from '../shared/protocol'
import type { CapturedRecordingInputEvent, CaptureHostToMain, ContextPack, MainToCaptureHost } from '../shared/recording'
import type { AndroidDeviceInfo, AndroidInputEvent } from '../shared/android-stage'
import type { RunCommand, SavedRunCommands } from '../shared/run-commands'
import type { StageUrlEntry } from '../shared/stage-urls'
import { uiaElementToHit } from '../shared/uia'
import { findWindowsCaptureSource, findWindowsCaptureSourceId, windowBoundsToScreen, type WindowsWindowInfo } from '../shared/windows-stage'
import { createAndroidStageController } from './android-stage'
import { createRnDevtoolsHost } from './rn-devtools-host'
import { createUiaSidecar, toWindowsRecordingInputEvent } from './uia-sidecar'
import { createWindowsOverlayController } from './windows-overlay'
import {
  buildAnnotateOverlayScript,
  buildSetAnnotateVisibleScript,
  buildUpdateAnnotatePinsScript,
  REMOVE_ANNOTATE_OVERLAY_SCRIPT,
} from './annotate-overlay'
import {
  addCanvasPointerToInstructionFiles,
  createCanvasWatcher,
  deleteCanvasFrame,
  duplicateCanvasFrame,
  ensureCanvasReadme,
  findInstructionFilesMissingPointer,
  getCanvasMimeType,
  listCanvasFrames,
  readDesignTokens,
  renameCanvasFrame,
  resolveCanvasAsset,
  setCanvasFrameWidth,
  updateBoardPositions,
} from './canvas'
import {
  patchFrameFileDataId,
  patchFrameFileDelete,
  patchFrameFileRestore,
  patchFrameFileStyle,
  patchFrameFileText,
  type FramePatchTarget,
  type FrameRestoreTarget,
  type FrameStylePatchTarget,
  type FrameTextPatchTarget,
} from './frame-patch'
import { createCheckRunner } from './check-runner'
import { suggestChecksForFolder } from './checks'
import { createProjectStore, projectDir } from './project-store'
import { buildRecordingEventsScript, REMOVE_RECORDING_EVENTS_SCRIPT } from './recording-events'
import {
  clearRawVideoNow,
  getStorageStats,
  setRecordingKept,
  sweepRecordingRetention,
} from './recording-retention'
import { createRunCommandManager } from './run-commands'
import { listProjectFiles } from './project-files'
import { isServing } from './server-probe'
import { SNAPSHOT_TREE_SCRIPT } from './snapshot-tree'
import { createDebuggerSourceMapReader } from './source-location'
import { createStageWatcher } from './stage-watcher'
import { normalizeStageUrl } from './stage-url'
import type { UpdateAction, UpdateBusySource, UpdateCorner } from '../shared/update'
import { createUpdateCard } from './update-card'
import { createFakeUpdater, createPendingUpdateStore, createUpdateController } from './updater'

const { autoUpdater } = updaterPkg

// HARNESS_USER_DATA keeps end-to-end tests out of the real app data.
if (process.env.HARNESS_USER_DATA) app.setPath('userData', process.env.HARNESS_USER_DATA)

// HARNESS_TEST_BACKGROUND keeps end-to-end tests out of the way: the window opens off-screen and never takes focus.
const testBackground = process.env.HARNESS_TEST_BACKGROUND === '1'
// Without this, Chromium treats an off-screen window as covered and stops painting it.
if (testBackground) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// Must run before app.whenReady() so sandboxed Canvas iframes load local assets over harness-canvas://.
protocol.registerSchemesAsPrivileged([
  {
    scheme: CANVAS_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])

function startAgentHost(userData: string): Electron.UtilityProcess {
  return utilityProcess.fork(join(import.meta.dirname, 'agent-host.js'), [], {
    serviceName: 'Harness Agent host',
    env: { ...process.env, HARNESS_USER_DATA: userData },
  })
}

function startCaptureHost() {
  const proc = utilityProcess.fork(join(import.meta.dirname, 'capture-host.js'), [], {
    serviceName: 'Harness Capture host',
  })
  const { port1, port2 } = new MessageChannelMain()
  const pending = new Map<string, { resolve(pack: ContextPack): void; reject(error: Error): void }>()
  port2.on('message', ({ data }) => {
    const message = data as CaptureHostToMain
    const waiter = pending.get(message.requestId)
    if (!waiter) return
    pending.delete(message.requestId)
    if (message.type === 'pack-ready') waiter.resolve(message.pack)
    else waiter.reject(new Error(message.error))
  })
  port2.start()
  proc.postMessage(null, [port1])
  return {
    proc,
    buildPack(message: Omit<MainToCaptureHost, 'type' | 'requestId'>): Promise<ContextPack> {
      const requestId = randomUUID()
      return new Promise((resolve, reject) => {
        pending.set(requestId, { resolve, reject })
        port2.postMessage({ type: 'build-pack', requestId, ...message } satisfies MainToCaptureHost)
      })
    },
    kill() {
      for (const waiter of pending.values()) waiter.reject(new Error('Capture host stopped'))
      pending.clear()
      proc.kill()
    },
  }
}

function createWindow(agentHost: Electron.UtilityProcess): {
  window: BrowserWindow
  getStageViewport(): StageBounds
  captureStageStill(): Promise<string | null>
  setRecordingActive(active: boolean): void
} {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'Harness',
    backgroundColor: '#000000',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') },
    ...(testBackground ? { x: -10_000, y: 0, show: false, focusable: false, skipTaskbar: true } : {}),
  })
  if (testBackground) window.showInactive()

  // The Stage view stays hidden until it has loaded a Target App, so the renderer's empty state shows.
  const stage = new WebContentsView()
  window.contentView.addChildView(stage)
  const hidden = { x: 0, y: 0, width: 0, height: 0 }
  let viewport = hidden
  let stageLoaded = false
  let stagePaused = false
  let reloadPending = false
  let annotateActive = false
  let annotatePopoverOpen = false
  let annotatePins: OverlayPin[] = []
  let recordingActive = false
  const annotateToken = `__HARNESS_ANNOTATE_${randomBytes(8).toString('hex')}__:`
  const recordingToken = `__HARNESS_RECORD_${randomBytes(8).toString('hex')}__:`
  const sourceMapReader = createDebuggerSourceMapReader(stage.webContents)
  stage.setBounds(hidden)

  const reloadStage = (force = false) => {
    if (!stageLoaded) return
    if (stagePaused || (!force && annotateActive && annotatePopoverOpen)) {
      reloadPending = true
      return
    }
    reloadPending = false
    stage.webContents.reloadIgnoringCache()
  }

  const injectAnnotateOverlay = () => {
    if (!stageLoaded || !annotateActive) return
    void stage.webContents.executeJavaScript(buildAnnotateOverlayScript(annotateToken, annotatePins)).catch(() => undefined)
  }

  const injectRecordingEvents = () => {
    if (!stageLoaded || !recordingActive) return
    void stage.webContents.executeJavaScript(buildRecordingEventsScript(recordingToken)).catch(() => undefined)
  }

  const setRecordingActive = (active: boolean) => {
    recordingActive = active
    if (!stageLoaded) return
    if (active) injectRecordingEvents()
    else void stage.webContents.executeJavaScript(REMOVE_RECORDING_EVENTS_SCRIPT).catch(() => undefined)
  }

  const stopAnnotate = () => {
    annotateActive = false
    annotatePopoverOpen = false
    sourceMapReader.stop()
    if (stageLoaded) {
      void stage.webContents.executeJavaScript(REMOVE_ANNOTATE_OVERLAY_SCRIPT).catch(() => undefined)
    }
    if (reloadPending && !stagePaused) reloadStage(false)
  }

  stage.webContents.on('did-finish-load', () => {
    if (recordingActive) injectRecordingEvents()
    if (!annotateActive) return
    annotatePopoverOpen = false
    injectAnnotateOverlay()
  })

  stage.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || window.isDestroyed()) return
    const error = `Renderer crashed (${details.reason})`
    window.webContents.send(IPC.stageConsoleEvent, { type: 'log', level: 'error', text: error })
    window.webContents.send(IPC.stageConsoleEvent, { type: 'crash', error })
  })

  stage.webContents.on('console-message', (details) => {
    const message = details.message
    if (typeof message !== 'string') return
    if (message.startsWith(recordingToken)) {
      if (!recordingActive) return
      let inputEvent: CapturedRecordingInputEvent
      try {
        inputEvent = JSON.parse(message.slice(recordingToken.length)) as CapturedRecordingInputEvent
      } catch {
        return
      }
      if (inputEvent && (inputEvent.kind === 'click' || inputEvent.kind === 'key')) {
        if (!window.isDestroyed()) window.webContents.send(IPC.recordingInputEvent, inputEvent)
      }
      return
    }
    if (!message.startsWith(annotateToken)) {
      if (!window.isDestroyed()) {
        const level = browserConsoleLevel(details.level)
        window.webContents.send(IPC.stageConsoleEvent, { type: 'log', level, text: message })
        if (isUncaughtPageError(level, message)) {
          window.webContents.send(IPC.stageConsoleEvent, { type: 'crash', error: message })
        }
      }
      return
    }
    let payload: {
      type: string
      open?: boolean
      url?: string
      ids?: number[]
      annotation?: OverlayAnnotationPayload
      rawSource?: RawReactSource
    }
    try {
      payload = JSON.parse(message.slice(annotateToken.length))
    } catch {
      return
    }
    if (payload.type === 'popover') {
      annotatePopoverOpen = Boolean(payload.open)
      if (!annotatePopoverOpen && reloadPending && !stagePaused) reloadStage(false)
      return
    }
    if (payload.type === 'detached' && typeof payload.url === 'string' && Array.isArray(payload.ids)) {
      if (!window.isDestroyed()) {
        window.webContents.send(IPC.stageAnnotateEvent, { type: 'detached', url: payload.url, ids: payload.ids })
      }
      return
    }
    if (payload.type === 'exit') {
      stopAnnotate()
      if (!window.isDestroyed()) window.webContents.send(IPC.stageAnnotateEvent, { type: 'exit' })
      return
    }
    if (payload.type === 'submit' && payload.annotation) {
      const annotation = payload.annotation
      const rawSource = payload.rawSource
      void (async () => {
        try {
          const source =
            annotation.kind === 'element' && rawSource
              ? await sourceMapReader.resolve(rawSource, annotation.url).catch(() => null)
              : null
          await stage.webContents.executeJavaScript(buildSetAnnotateVisibleScript(false))
          await stage.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))')
          const still = await stage.webContents.capturePage()
          if (!window.isDestroyed()) {
            const enriched =
              annotation.kind === 'element' && source ? { ...annotation, source } : annotation
            window.webContents.send(IPC.stageAnnotateEvent, {
              type: 'add',
              annotation: { ...enriched, snapshot: still.toDataURL() },
            })
          }
        } finally {
          if (annotateActive) {
            await stage.webContents.executeJavaScript(buildSetAnnotateVisibleScript(true)).catch(() => undefined)
          }
        }
      })()
    }
  })

  const stageWatcher = createStageWatcher(() => reloadStage(false))
  window.on('closed', () => {
    sourceMapReader.stop()
    stageWatcher.close()
  })

  ipcMain.handle(IPC.stageLoad, async (_event, url: string) => {
    const target = normalizeStageUrl(url)
    stageLoaded = true
    reloadPending = false
    stage.setBounds(viewport)
    await stage.webContents.loadURL(target).catch(() => undefined) // a failed load still shows Chromium's error page
    return target
  })
  ipcMain.on(IPC.stageBounds, (_event, bounds: StageBounds) => {
    viewport = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    }
    if (stageLoaded) stage.setBounds(viewport)
  })
  // The view paints above the page, so a dropdown over the Stage swaps it for a still while it is open.
  ipcMain.handle(IPC.stagePause, async () => {
    if (!stageLoaded) return null
    stagePaused = true
    const still = await stage.webContents.capturePage()
    stage.setVisible(false)
    return still.toDataURL()
  })
  // Annotate mode freezes the Stage and snapshots the visible DOM tree for deepest-wins hit-testing.
  ipcMain.handle(IPC.stageFreeze, async () => {
    if (!stageLoaded) return null
    stagePaused = true
    const [still, tree] = await Promise.all([
      stage.webContents.capturePage(),
      stage.webContents.executeJavaScript(SNAPSHOT_TREE_SCRIPT) as Promise<FrozenTree>,
    ])
    stage.setVisible(false)
    return { image: still.toDataURL(), tree }
  })
  ipcMain.on(IPC.stageResume, () => {
    stagePaused = false
    stage.setVisible(true)
    if (reloadPending) reloadStage(false)
  })
  ipcMain.handle(IPC.stageAnnotateStart, (_event, pins: OverlayPin[]) => {
    if (!stageLoaded) return false
    annotatePins = Array.isArray(pins) ? pins : []
    annotateActive = true
    annotatePopoverOpen = false
    sourceMapReader.start()
    injectAnnotateOverlay()
    return true
  })
  ipcMain.on(IPC.stageAnnotateStop, () => stopAnnotate())
  ipcMain.on(IPC.stageAnnotatePins, (_event, pins: OverlayPin[]) => {
    annotatePins = Array.isArray(pins) ? pins : []
    if (stageLoaded && annotateActive) {
      void stage.webContents.executeJavaScript(buildUpdateAnnotatePinsScript(annotatePins)).catch(() => undefined)
    }
  })
  ipcMain.on(IPC.stageReload, () => reloadStage(true))
  ipcMain.on(IPC.stageWatch, (_event, folder: string | null) => stageWatcher.watch(folder))

  // Links in Agent replies open in the browser; the Harness window never navigates away.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    if (/^https?:/.test(url)) void shell.openExternal(url)
  })

  // Each (re)load of the renderer gets a fresh port straight to the Agent host.
  window.webContents.on('did-finish-load', () => {
    const { port1, port2 } = new MessageChannelMain()
    agentHost.postMessage(null, [port1])
    window.webContents.postMessage(AGENT_PORT_MESSAGE, null, [port2])
  })

  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return {
    window,
    getStageViewport: () => ({ ...viewport }),
    captureStageStill: async () => {
      if (!stageLoaded) return null
      const still = await stage.webContents.capturePage()
      return still.toDataURL()
    },
    setRecordingActive,
  }
}

ipcMain.handle(IPC.pickProject, async () => {
  const result = await dialog.showOpenDialog({ title: 'Open project folder', properties: ['openDirectory'] })
  return result.canceled ? null : (result.filePaths[0] ?? null)
})

ipcMain.handle(IPC.stageIsServing, (_event, urls: string[]) => Promise.all(urls.map((url) => isServing(url))))

void app.whenReady().then(() => {
  const userData = app.getPath('userData')
  // Sweep expired raw media (14+ days) and leftover unsent/never-sent packs before the renderer starts new drafts.
  sweepRecordingRetention(userData, { deleteUnsentPacks: true })
  const projects = createProjectStore(userData)
  ipcMain.handle(IPC.loadRecentProjects, () => projects.loadRecentProjects())
  ipcMain.handle(IPC.addRecentProject, (_event, folder: string) => projects.addRecentProject(folder))
  ipcMain.handle(IPC.loadStageUrls, (_event, folder: string) => projects.loadStageUrls(folder))
  ipcMain.handle(IPC.saveStageUrls, (_event, folder: string, urls: StageUrlEntry[]) => projects.saveStageUrls(folder, urls))
  ipcMain.handle(IPC.loadStageMode, (_event, folder: string) => projects.loadStageMode(folder))
  ipcMain.handle(IPC.saveStageMode, (_event, folder: string, mode: StageMode) => projects.saveStageMode(folder, mode))
  ipcMain.handle(IPC.loadSessionNames, (_event, folder: string) => projects.loadSessionNames(folder))
  ipcMain.handle(IPC.saveSessionNames, (_event, folder: string, names: Record<string, string>) => projects.saveSessionNames(folder, names))
  ipcMain.handle(IPC.loadAgentSettings, (_event, folder: string) => projects.loadAgentSettings(folder))
  ipcMain.handle(IPC.saveAgentSettings, (_event, folder: string, settings: Partial<Record<AgentId, AgentSettings>>) =>
    projects.saveAgentSettings(folder, settings),
  )
  ipcMain.handle(IPC.loadDockLayout, (_event, folder: string) => projects.loadDockLayout(folder))
  ipcMain.handle(IPC.saveDockLayout, (_event, folder: string, layout: DockLayout) => projects.saveDockLayout(folder, layout))
  ipcMain.handle(IPC.loadAnnotations, (_event, folder: string) => projects.loadAnnotations(folder))
  ipcMain.handle(IPC.saveAnnotations, (_event, folder: string, annotations: Annotation[]) =>
    projects.saveAnnotations(folder, annotations),
  )
  ipcMain.handle(IPC.loadDrafts, (_event, folder: string) => projects.loadDrafts(folder))
  ipcMain.handle(IPC.saveDrafts, (_event, folder: string, drafts: SavedDrafts) => projects.saveDrafts(folder, drafts))
  ipcMain.handle(IPC.loadRunCommands, (_event, folder: string) => projects.loadRunCommands(folder))
  ipcMain.handle(IPC.saveRunCommands, (_event, folder: string, runCommands: SavedRunCommands) =>
    projects.saveRunCommands(folder, runCommands),
  )
  ipcMain.handle(IPC.loadChecks, (_event, folder: string) => projects.loadChecks(folder))
  ipcMain.handle(IPC.saveChecks, (_event, folder: string, checks: SavedChecks) =>
    projects.saveChecks(folder, checks),
  )
  ipcMain.handle(IPC.checksSuggest, (_event, folder: string) => suggestChecksForFolder(folder))
  ipcMain.handle(IPC.listProjectFiles, (_event, folder: string) => listProjectFiles(folder))

  const agentHost = startAgentHost(userData)
  const captureHost = startCaptureHost()
  const { window, getStageViewport, captureStageStill, setRecordingActive } = createWindow(agentHost)
  let activeCanvasProject: string | null = null
  const canvasWatcher = createCanvasWatcher(() => {
    if (!activeCanvasProject || window.isDestroyed()) return
    window.webContents.send(IPC.canvasChanged, {
      frames: listCanvasFrames(activeCanvasProject),
      tokens: readDesignTokens(activeCanvasProject),
    })
  })
  protocol.handle(CANVAS_PROTOCOL, (request) => {
    if (!activeCanvasProject) return new Response('No active Canvas project', { status: 404 })
    const url = new URL(request.url)
    const asset = resolveCanvasAsset(activeCanvasProject, url.pathname)
    if (!asset) return new Response('Not found', { status: 404 })
    try {
      if (asset.isFrame && asset.frameName) {
        const html = injectFrameBridge(readFileSync(asset.path, 'utf8'), asset.frameName, SNAPSHOT_TREE_SCRIPT)
        return new Response(html, {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        })
      }
      return new Response(readFileSync(asset.path), {
        headers: { 'content-type': getCanvasMimeType(asset.path), 'cache-control': 'no-store' },
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  ipcMain.handle(IPC.canvasOpen, (_event, folder: string) => {
    activeCanvasProject = folder
    const readmeCreated = ensureCanvasReadme(folder)
    const hasTokensCss = existsSync(join(folder, 'design', 'tokens.css'))
    const tokens = readDesignTokens(folder)
    const instructionFiles = findInstructionFilesMissingPointer(folder)
    const frames = listCanvasFrames(folder)
    canvasWatcher.watch(folder)
    return { frames, readmeCreated, instructionFiles, hasTokensCss, tokens }
  })
  ipcMain.on(IPC.canvasClose, () => {
    activeCanvasProject = null
    canvasWatcher.close()
  })
  ipcMain.handle(IPC.canvasAddPointers, (_event, folder: string, files: string[]) =>
    addCanvasPointerToInstructionFiles(folder, files),
  )
  ipcMain.handle(IPC.canvasSavePositions, (_event, folder: string, positions: Record<string, FramePosition>) => {
    updateBoardPositions(folder, positions)
  })
  ipcMain.handle(IPC.canvasCaptureFrame, async (_event, bounds: StageBounds) => {
    if (window.isDestroyed()) return null
    const content = window.getContentBounds()
    const rawX = Math.round(bounds.x)
    const rawY = Math.round(bounds.y)
    const rawRight = rawX + Math.round(bounds.width)
    const rawBottom = rawY + Math.round(bounds.height)
    const x = Math.max(0, rawX)
    const y = Math.max(0, rawY)
    const width = Math.min(content.width, rawRight) - x
    const height = Math.min(content.height, rawBottom) - y
    if (width <= 0 || height <= 0) return null
    const image = await window.webContents.capturePage({ x, y, width, height })
    return image.isEmpty() ? null : image.toDataURL()
  })
  ipcMain.handle(IPC.canvasPatchDataId, (_event, folder: string, frameFile: string, target: FramePatchTarget) =>
    patchFrameFileDataId(folder, frameFile, target),
  )
  ipcMain.handle(IPC.canvasPatchText, (_event, folder: string, frameFile: string, target: FrameTextPatchTarget) =>
    patchFrameFileText(folder, frameFile, target),
  )
  ipcMain.handle(IPC.canvasPatchStyle, (_event, folder: string, frameFile: string, target: FrameStylePatchTarget) =>
    patchFrameFileStyle(folder, frameFile, target),
  )
  ipcMain.handle(IPC.canvasDeleteElement, (_event, folder: string, frameFile: string, target: FramePatchTarget) =>
    patchFrameFileDelete(folder, frameFile, target),
  )
  ipcMain.handle(IPC.canvasRestoreElement, (_event, folder: string, frameFile: string, target: FrameRestoreTarget) =>
    patchFrameFileRestore(folder, frameFile, target),
  )
  ipcMain.handle(IPC.canvasDuplicateFrame, (_event, folder: string, frameName: string) =>
    duplicateCanvasFrame(folder, frameName),
  )
  ipcMain.handle(IPC.canvasRenameFrame, (_event, folder: string, frameName: string, newName: string) =>
    renameCanvasFrame(folder, frameName, newName),
  )
  ipcMain.handle(IPC.canvasDeleteFrame, (_event, folder: string, frameName: string) =>
    deleteCanvasFrame(folder, frameName, (targetPath) => shell.trashItem(targetPath)),
  )
  ipcMain.handle(IPC.canvasSetFrameWidth, (_event, folder: string, frameName: string, width: number) =>
    setCanvasFrameWidth(folder, frameName, width),
  )
  window.on('closed', () => canvasWatcher.close())
  const capturesDirFor = (folder: string) => join(projectDir(userData, folder), 'captures')
  let activeCaptureId: string | null = null
  let activeRecordingMode: 'web' | 'windows' | 'android' | null = null
  let activeRecordingPaused = false
  let activeWindowsHooksFailed = false
  let windowsHooksActive = false
  let windowsHooksPending = false
  let windowsRecordingSeq = 0

  const stopWindowsHooks = async () => {
    if (!windowsHooksActive && !windowsHooksPending) return
    windowsHooksActive = false
    windowsHooksPending = false
    await uiaSidecar.stopHooks().catch(() => undefined)
  }

  const startWindowsHooksForTarget = async (
    activeWin: WindowsWindowInfo,
    captureId: string,
    seq: number,
  ): Promise<{ ok: boolean; aborted: boolean }> => {
    windowsHooksPending = true
    const hookStart = await uiaSidecar
      .startHooks({ pid: activeWin.pid, hwnd: activeWin.hwnd })
      .catch((err) => ({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    windowsHooksPending = false
    if (
      seq !== windowsRecordingSeq ||
      activeCaptureId !== captureId ||
      windowsOverlay.getActive()?.hwnd !== activeWin.hwnd
    ) {
      if (hookStart.ok) void uiaSidecar.stopHooks().catch(() => undefined)
      return { ok: false, aborted: true }
    }
    windowsHooksActive = hookStart.ok
    return { ok: hookStart.ok, aborted: false }
  }

  window.on('closed', () => {
    void stopWindowsHooks()
  })

  ipcMain.handle(IPC.recordingStart, async (_event, folder: string) => {
    const seq = ++windowsRecordingSeq
    const captureId = `cap-${Date.now()}-${randomBytes(3).toString('hex')}`
    activeCaptureId = captureId
    activeRecordingPaused = false
    activeWindowsHooksFailed = false
    const activeWin = windowsOverlay.getActive()
    if (activeWin) {
      activeRecordingMode = 'windows'
      setRecordingActive(false)
      await stopWindowsHooks()
      if (seq !== windowsRecordingSeq || activeCaptureId !== captureId || windowsOverlay.getActive()?.hwnd !== activeWin.hwnd) {
        return {
          captureId,
          sourceId: null,
          cropBounds: getStageViewport(),
          capturesDir: capturesDirFor(folder),
        }
      }
      let sourceId: string | null = null
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: 1, height: 1 },
        })
        sourceId = findWindowsCaptureSourceId(sources, activeWin)
      } catch {
        sourceId = null
      }
      if (seq !== windowsRecordingSeq || activeCaptureId !== captureId || windowsOverlay.getActive()?.hwnd !== activeWin.hwnd) {
        return {
          captureId,
          sourceId: null,
          cropBounds: getStageViewport(),
          capturesDir: capturesDirFor(folder),
        }
      }
      const fullSource = sourceId !== null
      const fallbackBounds =
        lastWindowsBounds.width > 0 && lastWindowsBounds.height > 0 ? { ...lastWindowsBounds } : getStageViewport()
      const cropBounds = fullSource
        ? { x: 0, y: 0, width: Math.max(1, activeWin.bounds.width), height: Math.max(1, activeWin.bounds.height) }
        : fallbackBounds

      const hookStart = await startWindowsHooksForTarget(activeWin, captureId, seq)
      if (hookStart.aborted) {
        return {
          captureId,
          sourceId: null,
          cropBounds,
          capturesDir: capturesDirFor(folder),
        }
      }
      activeWindowsHooksFailed = !hookStart.ok

      return {
        captureId,
        sourceId,
        cropBounds,
        capturesDir: capturesDirFor(folder),
        fullSource,
        ...(!hookStart.ok ? { hooksFailed: true } : {}),
      }
    }

    await stopWindowsHooks()
    const activeAndroid = androidStage.getActive()
    if (activeAndroid) {
      activeRecordingMode = 'android'
      setRecordingActive(false)
      return {
        captureId,
        sourceId: window.getMediaSourceId(),
        cropBounds: getStageViewport(),
        capturesDir: capturesDirFor(folder),
        ...(activeAndroid.kind === 'device' ? { physicalTouchesNotCaptured: true } : {}),
      }
    }
    activeRecordingMode = 'web'
    setRecordingActive(true)
    return {
      captureId,
      sourceId: window.getMediaSourceId(),
      cropBounds: getStageViewport(),
      capturesDir: capturesDirFor(folder),
    }
  })
  ipcMain.handle(IPC.recordingCaptureStill, () => {
    if (windowsOverlay.getActive()) return windowsOverlay.freeze()
    return captureStageStill()
  })
  ipcMain.handle(IPC.recordingSetPaused, async (_event, paused: boolean) => {
    const seq = ++windowsRecordingSeq
    if (activeCaptureId === null) return
    activeRecordingPaused = paused
    if (activeRecordingMode !== 'windows') return
    if (paused) {
      await stopWindowsHooks()
      return
    }
    if (activeWindowsHooksFailed) return
    const activeWin = windowsOverlay.getActive()
    if (!activeWin) return
    const captureId = activeCaptureId
    await stopWindowsHooks()
    if (seq !== windowsRecordingSeq || activeCaptureId !== captureId || windowsOverlay.getActive()?.hwnd !== activeWin.hwnd) {
      return
    }
    const started = await startWindowsHooksForTarget(activeWin, captureId, seq)
    if (!started.aborted && !started.ok) {
      activeWindowsHooksFailed = true
    }
  })
  ipcMain.handle(IPC.recordingGetMicDevice, () => projects.loadMicDeviceId())
  ipcMain.handle(IPC.recordingSetMicDevice, (_event, deviceId: string | null) =>
    projects.saveMicDeviceId(deviceId),
  )
  ipcMain.handle(IPC.recordingStop, async (_event, payload: RecordingStopPayload) => {
    if (activeCaptureId === payload.captureId) {
      windowsRecordingSeq++
      activeCaptureId = null
      activeRecordingMode = null
      activeRecordingPaused = false
      activeWindowsHooksFailed = false
    }
    setRecordingActive(false)
    await stopWindowsHooks()
    return captureHost.buildPack({
      captureId: payload.captureId,
      capturesDir: capturesDirFor(payload.folder),
      modelsDir: join(userData, 'models'),
      durationSec: payload.durationSec,
      ...(payload.url ? { url: payload.url } : {}),
      ...(payload.videoBytes ? { videoBytes: payload.videoBytes } : {}),
      ...(payload.wavBytes ? { wavBytes: payload.wavBytes } : {}),
      ...(payload.stillFrames ? { stillFrames: payload.stillFrames } : {}),
      ...(payload.events ? { events: payload.events } : {}),
      ...(payload.hooksFailed ? { hooksFailed: payload.hooksFailed } : {}),
      ...(payload.physicalTouchesNotCaptured ? { physicalTouchesNotCaptured: payload.physicalTouchesNotCaptured } : {}),
    })
  })
  ipcMain.handle(IPC.recordingDiscard, async (_event, folder: string, captureId: string) => {
    if (activeCaptureId === captureId) {
      windowsRecordingSeq++
      activeCaptureId = null
      activeRecordingMode = null
      activeRecordingPaused = false
      activeWindowsHooksFailed = false
      setRecordingActive(false)
      await stopWindowsHooks()
    }
    const target = join(capturesDirFor(folder), captureId)
    if (existsSync(target)) rmSync(target, { recursive: true, force: true })
    const agyCopy = join(folder, '.harness', 'tmp', captureId)
    if (existsSync(agyCopy)) rmSync(agyCopy, { recursive: true, force: true })
  })
  ipcMain.handle(IPC.recordingPrepareAgy, (_event, folder: string, captureId: string) => {
    const source = join(capturesDirFor(folder), captureId)
    const dest = join(folder, '.harness', 'tmp', captureId)
    mkdirSync(dest, { recursive: true })
    if (existsSync(source)) cpSync(source, dest, { recursive: true })
    return `.harness/tmp/${captureId}/context.md`
  })
  ipcMain.handle(IPC.recordingSetKept, (_event, folder: string, captureId: string, kept: boolean) => {
    setRecordingKept(capturesDirFor(folder), captureId, kept)
  })
  ipcMain.handle(IPC.storageGetStats, () => getStorageStats(userData))
  ipcMain.handle(IPC.storageClearRawVideo, () =>
    clearRawVideoNow(userData, activeCaptureId ? new Set([activeCaptureId]) : undefined),
  )
  /** Harness is quitting and stops the Run Commands itself; the window must not save that as the user stopping them. */
  let quitting = false
  const runCommands = createRunCommandManager({
    onEvent: (event) => {
      if (!quitting && !window.isDestroyed()) window.webContents.send(IPC.runCommandsEvent, event)
    },
  })
  ipcMain.handle(IPC.runCommandsSuggest, (_event, folder: string) => runCommands.suggest(folder))
  ipcMain.handle(IPC.runCommandsStart, (_event, folder: string, command: RunCommand) =>
    runCommands.start(folder, command),
  )
  ipcMain.handle(IPC.runCommandsStop, (_event, folder: string, commandId: string) =>
    runCommands.stop(folder, commandId),
  )
  ipcMain.handle(IPC.runCommandsAttach, (_event, folder: string, commandId: string, url: string) =>
    runCommands.attach(folder, commandId, url),
  )
  ipcMain.handle(IPC.runCommandsStopAll, (_event, folder: string) => runCommands.stopAll(folder))
  ipcMain.handle(IPC.runCommandsListStates, (_event, folder: string) => runCommands.getStates(folder))
  const checkRunner = createCheckRunner({
    onEvent: (event) => {
      if (!quitting && !window.isDestroyed()) window.webContents.send(IPC.checksEvent, event)
    },
  })
  ipcMain.handle(IPC.checksRun, (_event, folder: string, checks: CheckDefinition[]) => checkRunner.run(folder, checks))
  ipcMain.handle(IPC.checksStop, (_event, folder: string) => checkRunner.stop(folder))

  let lastWindowsBounds: StageBounds = { x: 0, y: 0, width: 0, height: 0 }
  let lastWindowsVisible = false
  const uiaSidecar = createUiaSidecar()
  uiaSidecar.onInputEvent((inputEvent) => {
    if (activeCaptureId === null || activeRecordingMode !== 'windows' || !windowsHooksActive) return
    if (window.isDestroyed() || !windowsOverlay.getActive()) return
    window.webContents.send(IPC.recordingInputEvent, toWindowsRecordingInputEvent(inputEvent))
  })
  const windowsOverlay = createWindowsOverlayController({
    captureMirror: async (target) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window'],
          thumbnailSize: { width: Math.max(1, target.bounds.width), height: Math.max(1, target.bounds.height) },
        })
        const match = findWindowsCaptureSource(sources, target)
        return match ? match.thumbnail.toDataURL() : null
      } catch {
        return null
      }
    },
    onEvent: (event) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.windowsStageEvent, event)
    },
  })

  const getOwnerHwnd = (): string => {
    if (process.platform !== 'win32' || window.isDestroyed()) return '0x0'
    const buf = window.getNativeWindowHandle()
    const value = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0))
    return `0x${value.toString(16)}`
  }

  const syncWindowsOverlay = () => {
    if (window.isDestroyed() || !windowsOverlay.getActive()) return
    const contentBounds = window.getContentBounds()
    const dipBounds = windowBoundsToScreen(contentBounds, lastWindowsBounds)
    const screenBounds = screen.dipToScreenRect(window, dipBounds)
    void windowsOverlay.sync({
      bounds: screenBounds,
      ownerHwnd: getOwnerHwnd(),
      harnessFocused: window.isFocused(),
      minimized: window.isMinimized(),
      visible: lastWindowsVisible,
    })
  }

  // Lightweight poll detects user drags (snap-back) and unexpected closes of picker-attached windows.
  const windowsSyncTimer = setInterval(syncWindowsOverlay, 350)
  window.on('closed', () => clearInterval(windowsSyncTimer))

  window.on('move', syncWindowsOverlay)
  window.on('resize', syncWindowsOverlay)
  window.on('minimize', syncWindowsOverlay)
  window.on('restore', syncWindowsOverlay)
  window.on('focus', syncWindowsOverlay)
  window.on('blur', syncWindowsOverlay)

  ipcMain.handle(IPC.windowsStageList, () => windowsOverlay.listWindows())
  ipcMain.on(IPC.windowsStageAttach, (_event, target: WindowsWindowInfo) => {
    windowsOverlay.attach(target)
    syncWindowsOverlay()
  })
  ipcMain.handle(IPC.windowsStageAttachPid, async (_event, pid: number) => {
    const found = await windowsOverlay.attachByPid(pid)
    if (found) syncWindowsOverlay()
    return found
  })
  ipcMain.on(IPC.windowsStageDetach, () => {
    windowsOverlay.detach()
    if (activeRecordingMode === 'windows') {
      windowsRecordingSeq++
      void stopWindowsHooks()
    }
  })
  ipcMain.handle(IPC.windowsStageFreeze, () => windowsOverlay.freeze())
  ipcMain.handle(IPC.windowsStageElementAt, async (_event, nx: number, ny: number) => {
    const active = windowsOverlay.getActive()
    if (!active) return null
    const hit = await uiaSidecar.elementFromPoint({ hwnd: active.hwnd, nx, ny }).catch(() => null)
    if (!hit) return null
    return uiaElementToHit(hit.element, hit.windowRect ?? active.bounds)
  })
  ipcMain.on(IPC.windowsStageSync, (_event, bounds: StageBounds, visible: boolean) => {
    lastWindowsBounds = bounds
    lastWindowsVisible = visible
    syncWindowsOverlay()
  })

  const rnDevtools = createRnDevtoolsHost()
  void rnDevtools.start()
  const androidStage = createAndroidStageController({
    rnDevtools,
    isRecordingActive: () => activeCaptureId !== null && activeRecordingMode === 'android' && !activeRecordingPaused,
    onEvent: (event) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.androidStageEvent, event)
    },
    onVideoPacket: (packet) => {
      if (!window.isDestroyed()) window.webContents.send(IPC.androidStageVideo, packet)
    },
    onRecordingInput: (inputEvent) => {
      if (activeCaptureId === null || activeRecordingMode !== 'android' || activeRecordingPaused) return
      if (window.isDestroyed() || !androidStage.getActive()) return
      window.webContents.send(IPC.recordingInputEvent, inputEvent)
    },
  })
  ipcMain.handle(IPC.androidStageList, () => androidStage.listDevices())
  ipcMain.on(
    IPC.androidStageAttach,
    (_event, device: AndroidDeviceInfo, opts?: { folder?: string | null; packageName?: string | null }) => {
      void (async () => {
        const packageName =
          opts?.packageName ?? (opts?.folder ? await runCommands.detectAndroidPackage(opts.folder) : null)
        await androidStage.attach(device, { packageName })
      })()
    },
  )
  ipcMain.on(IPC.androidStageDetach, () => {
    androidStage.detach()
  })
  ipcMain.on(IPC.androidStageInput, (_event, input: AndroidInputEvent) => {
    androidStage.sendInput(input)
  })
  ipcMain.handle(IPC.androidStageFreeze, () => androidStage.freeze())
  ipcMain.handle(IPC.androidStageElementAt, (_event, nx: number, ny: number) => androidStage.elementAt(nx, ny))

  // Stops everything Harness runs, once, before a normal quit or an update's installer.
  let stopping: Promise<void> | null = null
  let stopped = false
  const stopEverything = () => {
    quitting = true
    return (stopping ??= Promise.all([
      runCommands
        .stopAll()
        .catch((error: unknown) => console.error('Could not stop every Run Command:', error)),
      checkRunner
        .stopAll()
        .catch((error: unknown) => console.error('Could not stop every Check:', error)),
    ]).then(() => {
        uiaSidecar.dispose()
        windowsOverlay.dispose()
        androidStage.dispose()
        void rnDevtools.stop()
        captureHost.kill()
        agentHost.kill()
        stopped = true
      }))
  }

  const updateCard = createUpdateCard(window)
  const testVersion = process.env.HARNESS_TEST_UPDATE_VERSION
  const updates = createUpdateController({
    updater: testVersion ? createFakeUpdater(testVersion, () => app.quit()) : app.isPackaged ? autoUpdater : null,
    currentVersion: app.getVersion(),
    store: createPendingUpdateStore(join(userData, 'pending-update.json')),
    onView: (view) => updateCard.setView(view),
    beforeRestart: stopEverything,
    onRestartFailed: () => {
      app.relaunch()
      app.quit()
    },
    ...(process.env.HARNESS_TEST_UPDATE_REMIND_MS ? { remindMs: Number(process.env.HARNESS_TEST_UPDATE_REMIND_MS) } : {}),
  })
  ipcMain.handle(IPC.appVersion, () => app.getVersion())
  ipcMain.handle(IPC.updateCheck, () => updates.check())
  ipcMain.on(IPC.updateAction, (_event, action: UpdateAction) => {
    if (action === 'install') void updates.install()
    else if (action === 'later') updates.later()
    else if (action === 'hide') updates.hide()
    else if (action === 'restart') void updates.restart()
  })
  const busySources = new Set<UpdateBusySource>()
  ipcMain.on(IPC.updateBusy, (_event, source: UpdateBusySource, busy: boolean) => {
    if (busy) busySources.add(source)
    else busySources.delete(source)
    updates.setBusy(busySources.size > 0)
  })
  ipcMain.on(IPC.updateCorner, (_event, corner: UpdateCorner) => updateCard.setCorner(corner))
  ipcMain.on(IPC.updateCardHeight, (_event, height: number) => updateCard.setHeight(height))
  void updates.check()

  app.on('before-quit', (event) => {
    updates.dispose()
    if (stopped) return
    event.preventDefault()
    void stopEverything().then(() => app.quit())
  })
  app.on('window-all-closed', () => {
    app.quit()
  })
})
