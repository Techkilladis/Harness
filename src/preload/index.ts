/// <reference lib="dom" />
import type { UpdateView } from '../shared/update'
import { contextBridge, ipcRenderer } from 'electron'
import type { AndroidStageEvent, ScrcpyVideoPacket } from '../shared/android-stage'
import type { LiveAnnotateEvent } from '../shared/annotations'
import type { CanvasFrame, DesignToken } from '../shared/canvas'
import { AGENT_PORT_MESSAGE, IPC, type HarnessApi, type StageConsoleEvent } from '../shared/protocol'
import type { CheckEvent } from '../shared/checks'
import type { CapturedRecordingInputEvent } from '../shared/recording'
import type { RunCommandEvent } from '../shared/run-commands'
import type { WindowsStageEvent } from '../shared/windows-stage'

const api: HarnessApi = {
  pickProjectFolder: () => ipcRenderer.invoke(IPC.pickProject),
  stage: {
    load: (url) => ipcRenderer.invoke(IPC.stageLoad, url),
    setBounds: (bounds) => ipcRenderer.send(IPC.stageBounds, bounds),
    isServing: (urls) => ipcRenderer.invoke(IPC.stageIsServing, urls),
    pause: () => ipcRenderer.invoke(IPC.stagePause),
    freeze: () => ipcRenderer.invoke(IPC.stageFreeze),
    resume: () => ipcRenderer.send(IPC.stageResume),
    startAnnotate: (pins) => ipcRenderer.invoke(IPC.stageAnnotateStart, pins),
    stopAnnotate: () => ipcRenderer.send(IPC.stageAnnotateStop),
    setAnnotatePins: (pins) => ipcRenderer.send(IPC.stageAnnotatePins, pins),
    onAnnotateEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: LiveAnnotateEvent) => listener(payload)
      ipcRenderer.on(IPC.stageAnnotateEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.stageAnnotateEvent, handler)
      }
    },
    onConsoleEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: StageConsoleEvent) => listener(payload)
      ipcRenderer.on(IPC.stageConsoleEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.stageConsoleEvent, handler)
      }
    },
    reload: () => ipcRenderer.send(IPC.stageReload),
    watch: (folder) => ipcRenderer.send(IPC.stageWatch, folder),
  },
  project: {
    loadRecent: () => ipcRenderer.invoke(IPC.loadRecentProjects),
    addRecent: (folder) => ipcRenderer.invoke(IPC.addRecentProject, folder),
    loadStageUrls: (folder) => ipcRenderer.invoke(IPC.loadStageUrls, folder),
    saveStageUrls: (folder, urls) => ipcRenderer.invoke(IPC.saveStageUrls, folder, urls),
    loadStageMode: (folder) => ipcRenderer.invoke(IPC.loadStageMode, folder),
    saveStageMode: (folder, mode) => ipcRenderer.invoke(IPC.saveStageMode, folder, mode),
    loadSessionNames: (folder) => ipcRenderer.invoke(IPC.loadSessionNames, folder),
    saveSessionNames: (folder, names) => ipcRenderer.invoke(IPC.saveSessionNames, folder, names),
    loadAgentSettings: (folder) => ipcRenderer.invoke(IPC.loadAgentSettings, folder),
    saveAgentSettings: (folder, settings) => ipcRenderer.invoke(IPC.saveAgentSettings, folder, settings),
    loadDockLayout: (folder) => ipcRenderer.invoke(IPC.loadDockLayout, folder),
    saveDockLayout: (folder, layout) => ipcRenderer.invoke(IPC.saveDockLayout, folder, layout),
    loadAnnotations: (folder) => ipcRenderer.invoke(IPC.loadAnnotations, folder),
    saveAnnotations: (folder, annotations) => ipcRenderer.invoke(IPC.saveAnnotations, folder, annotations),
    loadDrafts: (folder) => ipcRenderer.invoke(IPC.loadDrafts, folder),
    saveDrafts: (folder, drafts) => ipcRenderer.invoke(IPC.saveDrafts, folder, drafts),
    loadRunCommands: (folder) => ipcRenderer.invoke(IPC.loadRunCommands, folder),
    saveRunCommands: (folder, runCommands) => ipcRenderer.invoke(IPC.saveRunCommands, folder, runCommands),
    loadChecks: (folder) => ipcRenderer.invoke(IPC.loadChecks, folder),
    saveChecks: (folder, checks) => ipcRenderer.invoke(IPC.saveChecks, folder, checks),
    listFiles: (folder) => ipcRenderer.invoke(IPC.listProjectFiles, folder),
  },
  checks: {
    suggest: (folder) => ipcRenderer.invoke(IPC.checksSuggest, folder),
    run: (folder, checks) => ipcRenderer.invoke(IPC.checksRun, folder, checks),
    stop: (folder) => ipcRenderer.invoke(IPC.checksStop, folder),
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: CheckEvent) => listener(payload)
      ipcRenderer.on(IPC.checksEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.checksEvent, handler)
      }
    },
  },
  runCommands: {
    suggest: (folder) => ipcRenderer.invoke(IPC.runCommandsSuggest, folder),
    start: (folder, command) => ipcRenderer.invoke(IPC.runCommandsStart, folder, command),
    stop: (folder, commandId) => ipcRenderer.invoke(IPC.runCommandsStop, folder, commandId),
    attach: (folder, commandId, url) => ipcRenderer.invoke(IPC.runCommandsAttach, folder, commandId, url),
    stopAll: (folder) => ipcRenderer.invoke(IPC.runCommandsStopAll, folder),
    listStates: (folder) => ipcRenderer.invoke(IPC.runCommandsListStates, folder),
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: RunCommandEvent) => listener(payload)
      ipcRenderer.on(IPC.runCommandsEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.runCommandsEvent, handler)
      }
    },
  },
  windowsStage: {
    listWindows: () => ipcRenderer.invoke(IPC.windowsStageList),
    attach: (win) => ipcRenderer.send(IPC.windowsStageAttach, win),
    attachByPid: (pid) => ipcRenderer.invoke(IPC.windowsStageAttachPid, pid),
    detach: () => ipcRenderer.send(IPC.windowsStageDetach),
    sync: (bounds, visible) => ipcRenderer.send(IPC.windowsStageSync, bounds, visible),
    freeze: () => ipcRenderer.invoke(IPC.windowsStageFreeze),
    elementAt: (nx, ny) => ipcRenderer.invoke(IPC.windowsStageElementAt, nx, ny),
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: WindowsStageEvent) => listener(payload)
      ipcRenderer.on(IPC.windowsStageEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.windowsStageEvent, handler)
      }
    },
  },
  androidStage: {
    listDevices: () => ipcRenderer.invoke(IPC.androidStageList),
    attach: (device, options) => ipcRenderer.send(IPC.androidStageAttach, device, options ?? {}),
    detach: () => ipcRenderer.send(IPC.androidStageDetach),
    sendInput: (event) => ipcRenderer.send(IPC.androidStageInput, event),
    freeze: () => ipcRenderer.invoke(IPC.androidStageFreeze),
    elementAt: (nx, ny) => ipcRenderer.invoke(IPC.androidStageElementAt, nx, ny),
    onVideoPacket: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: ScrcpyVideoPacket) => listener(payload)
      ipcRenderer.on(IPC.androidStageVideo, handler)
      return () => {
        ipcRenderer.removeListener(IPC.androidStageVideo, handler)
      }
    },
    onEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: AndroidStageEvent) => listener(payload)
      ipcRenderer.on(IPC.androidStageEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.androidStageEvent, handler)
      }
    },
  },
  recording: {
    start: (folder) => ipcRenderer.invoke(IPC.recordingStart, folder),
    captureStill: () => ipcRenderer.invoke(IPC.recordingCaptureStill),
    setPaused: (paused) => ipcRenderer.invoke(IPC.recordingSetPaused, paused),
    stop: (payload) => ipcRenderer.invoke(IPC.recordingStop, payload),
    discard: (folder, captureId) => ipcRenderer.invoke(IPC.recordingDiscard, folder, captureId),
    prepareAgy: (folder, captureId) => ipcRenderer.invoke(IPC.recordingPrepareAgy, folder, captureId),
    setKept: (folder, captureId, kept) => ipcRenderer.invoke(IPC.recordingSetKept, folder, captureId, kept),
    getMicDevice: () => ipcRenderer.invoke(IPC.recordingGetMicDevice),
    setMicDevice: (deviceId) => ipcRenderer.invoke(IPC.recordingSetMicDevice, deviceId),
    onInputEvent: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: CapturedRecordingInputEvent) => listener(payload)
      ipcRenderer.on(IPC.recordingInputEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.recordingInputEvent, handler)
      }
    },
  },
  canvas: {
    open: (folder) => ipcRenderer.invoke(IPC.canvasOpen, folder),
    close: () => ipcRenderer.send(IPC.canvasClose),
    addPointers: (folder, files) => ipcRenderer.invoke(IPC.canvasAddPointers, folder, files),
    savePositions: (folder, positions) => ipcRenderer.invoke(IPC.canvasSavePositions, folder, positions),
    captureFrame: (bounds) => ipcRenderer.invoke(IPC.canvasCaptureFrame, bounds),
    patchDataId: (folder, frameFile, target) => ipcRenderer.invoke(IPC.canvasPatchDataId, folder, frameFile, target),
    patchText: (folder, frameFile, target) => ipcRenderer.invoke(IPC.canvasPatchText, folder, frameFile, target),
    patchStyle: (folder, frameFile, target) => ipcRenderer.invoke(IPC.canvasPatchStyle, folder, frameFile, target),
    deleteElement: (folder, frameFile, target) => ipcRenderer.invoke(IPC.canvasDeleteElement, folder, frameFile, target),
    restoreElement: (folder, frameFile, target) => ipcRenderer.invoke(IPC.canvasRestoreElement, folder, frameFile, target),
    duplicateFrame: (folder, frameName) => ipcRenderer.invoke(IPC.canvasDuplicateFrame, folder, frameName),
    renameFrame: (folder, frameName, newName) => ipcRenderer.invoke(IPC.canvasRenameFrame, folder, frameName, newName),
    deleteFrame: (folder, frameName) => ipcRenderer.invoke(IPC.canvasDeleteFrame, folder, frameName),
    setFrameWidth: (folder, frameName, width) => ipcRenderer.invoke(IPC.canvasSetFrameWidth, folder, frameName, width),
    onChanged: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: { frames: CanvasFrame[]; tokens: DesignToken[] }) =>
        listener(payload)
      ipcRenderer.on(IPC.canvasChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.canvasChanged, handler)
      }
    },
  },
  storage: {
    getStats: () => ipcRenderer.invoke(IPC.storageGetStats),
    clearRawVideo: () => ipcRenderer.invoke(IPC.storageClearRawVideo),
  },
  update: {
    version: () => ipcRenderer.invoke(IPC.appVersion),
    check: () => ipcRenderer.invoke(IPC.updateCheck),
    setBusy: (source, busy) => ipcRenderer.send(IPC.updateBusy, source, busy),
    setCorner: (corner) => ipcRenderer.send(IPC.updateCorner, corner),
    onView: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, view: UpdateView | null) => listener(view)
      ipcRenderer.on(IPC.updateView, handler)
      void ipcRenderer.invoke(IPC.updateView).then(listener)
      return () => {
        ipcRenderer.removeListener(IPC.updateView, handler)
      }
    },
    act: (action) => ipcRenderer.send(IPC.updateAction, action),
    setCardHeight: (height) => ipcRenderer.send(IPC.updateCardHeight, height),
  },
}
contextBridge.exposeInMainWorld('harness', api)

// MessagePorts can't cross contextBridge, so hand the Agent host port to the main world by postMessage.
ipcRenderer.on(AGENT_PORT_MESSAGE, (event) => {
  window.postMessage(AGENT_PORT_MESSAGE, '*', event.ports)
})
