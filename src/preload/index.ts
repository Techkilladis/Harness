/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron'
import type { LiveAnnotateEvent } from '../shared/annotations'
import { AGENT_PORT_MESSAGE, IPC, type HarnessApi } from '../shared/protocol'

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
    reload: () => ipcRenderer.send(IPC.stageReload),
    watch: (folder) => ipcRenderer.send(IPC.stageWatch, folder),
  },
  project: {
    loadRecent: () => ipcRenderer.invoke(IPC.loadRecentProjects),
    addRecent: (folder) => ipcRenderer.invoke(IPC.addRecentProject, folder),
    loadStageUrls: (folder) => ipcRenderer.invoke(IPC.loadStageUrls, folder),
    saveStageUrls: (folder, urls) => ipcRenderer.invoke(IPC.saveStageUrls, folder, urls),
    loadSessionNames: (folder) => ipcRenderer.invoke(IPC.loadSessionNames, folder),
    saveSessionNames: (folder, names) => ipcRenderer.invoke(IPC.saveSessionNames, folder, names),
    loadAgentSettings: (folder) => ipcRenderer.invoke(IPC.loadAgentSettings, folder),
    saveAgentSettings: (folder, settings) => ipcRenderer.invoke(IPC.saveAgentSettings, folder, settings),
    loadDockLayout: (folder) => ipcRenderer.invoke(IPC.loadDockLayout, folder),
    saveDockLayout: (folder, layout) => ipcRenderer.invoke(IPC.saveDockLayout, folder, layout),
    loadAnnotations: (folder) => ipcRenderer.invoke(IPC.loadAnnotations, folder),
    saveAnnotations: (folder, annotations) => ipcRenderer.invoke(IPC.saveAnnotations, folder, annotations),
    listFiles: (folder) => ipcRenderer.invoke(IPC.listProjectFiles, folder),
  },
  update: {
    onReady: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, version: string) => listener(version)
      ipcRenderer.on(IPC.updateReady, handler)
      return () => {
        ipcRenderer.removeListener(IPC.updateReady, handler)
      }
    },
    restart: () => ipcRenderer.send(IPC.updateRestart),
  },
}
contextBridge.exposeInMainWorld('harness', api)

// MessagePorts can't cross contextBridge, so hand the Agent host port to the main world by postMessage.
ipcRenderer.on(AGENT_PORT_MESSAGE, (event) => {
  window.postMessage(AGENT_PORT_MESSAGE, '*', event.ports)
})
