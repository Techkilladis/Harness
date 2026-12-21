// Main owns windows and the Stage, and brokers MessagePorts between renderers and the Agent host.
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, shell, utilityProcess, WebContentsView } from 'electron'
import updaterPkg from 'electron-updater'
import { join } from 'node:path'
import type { AgentId, AgentSettings } from '../shared/agent'
import type { FrozenTree } from '../shared/annotations'
import type { DockLayout } from '../shared/dock-layout'
import { AGENT_PORT_MESSAGE, IPC, type StageBounds } from '../shared/protocol'
import type { StageUrlEntry } from '../shared/stage-urls'
import { createProjectStore } from './project-store'
import { listProjectFiles } from './project-files'
import { isServing } from './server-probe'
import { SNAPSHOT_TREE_SCRIPT } from './snapshot-tree'
import { createStageWatcher } from './stage-watcher'
import { normalizeStageUrl } from './stage-url'
import { setupUpdater } from './updater'

const { autoUpdater } = updaterPkg

// HARNESS_USER_DATA keeps end-to-end tests out of the real app data.
if (process.env.HARNESS_USER_DATA) app.setPath('userData', process.env.HARNESS_USER_DATA)

function startAgentHost(userData: string): Electron.UtilityProcess {
  return utilityProcess.fork(join(import.meta.dirname, 'agent-host.js'), [], {
    serviceName: 'Harness Agent host',
    env: { ...process.env, HARNESS_USER_DATA: userData },
  })
}

function createWindow(agentHost: Electron.UtilityProcess): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: 'Harness',
    backgroundColor: '#000000',
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') },
  })

  // The Stage view stays hidden until it has loaded a Target App, so the renderer's empty state shows.
  const stage = new WebContentsView()
  window.contentView.addChildView(stage)
  const hidden = { x: 0, y: 0, width: 0, height: 0 }
  let viewport = hidden
  let stageLoaded = false
  let stagePaused = false
  let reloadPending = false
  stage.setBounds(hidden)

  const reloadStage = () => {
    if (!stageLoaded) return
    if (stagePaused) {
      reloadPending = true
      return
    }
    reloadPending = false
    stage.webContents.reloadIgnoringCache()
  }

  const stageWatcher = createStageWatcher(reloadStage)
  window.on('closed', () => stageWatcher.close())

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
    if (reloadPending) reloadStage()
  })
  ipcMain.on(IPC.stageReload, () => reloadStage())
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
  return window
}

ipcMain.handle(IPC.pickProject, async () => {
  const result = await dialog.showOpenDialog({ title: 'Open project folder', properties: ['openDirectory'] })
  return result.canceled ? null : (result.filePaths[0] ?? null)
})

ipcMain.handle(IPC.stageIsServing, (_event, urls: string[]) => Promise.all(urls.map((url) => isServing(url))))

void app.whenReady().then(() => {
  const userData = app.getPath('userData')
  const projects = createProjectStore(userData)
  ipcMain.handle(IPC.loadRecentProjects, () => projects.loadRecentProjects())
  ipcMain.handle(IPC.addRecentProject, (_event, folder: string) => projects.addRecentProject(folder))
  ipcMain.handle(IPC.loadStageUrls, (_event, folder: string) => projects.loadStageUrls(folder))
  ipcMain.handle(IPC.saveStageUrls, (_event, folder: string, urls: StageUrlEntry[]) => projects.saveStageUrls(folder, urls))
  ipcMain.handle(IPC.loadSessionNames, (_event, folder: string) => projects.loadSessionNames(folder))
  ipcMain.handle(IPC.saveSessionNames, (_event, folder: string, names: Record<string, string>) => projects.saveSessionNames(folder, names))
  ipcMain.handle(IPC.loadAgentSettings, (_event, folder: string) => projects.loadAgentSettings(folder))
  ipcMain.handle(IPC.saveAgentSettings, (_event, folder: string, settings: Partial<Record<AgentId, AgentSettings>>) =>
    projects.saveAgentSettings(folder, settings),
  )
  ipcMain.handle(IPC.loadDockLayout, (_event, folder: string) => projects.loadDockLayout(folder))
  ipcMain.handle(IPC.saveDockLayout, (_event, folder: string, layout: DockLayout) => projects.saveDockLayout(folder, layout))
  ipcMain.handle(IPC.listProjectFiles, (_event, folder: string) => listProjectFiles(folder))

  const agentHost = startAgentHost(userData)
  const window = createWindow(agentHost)
  let pendingUpdate: string | null = null
  const updater = setupUpdater({
    isPackaged: app.isPackaged,
    updater: autoUpdater,
    testVersion: process.env.HARNESS_TEST_UPDATE_VERSION,
    onUpdateReady: (version) => {
      pendingUpdate = version
      if (!window.isDestroyed()) window.webContents.send(IPC.updateReady, version)
    },
    onError: (error) => console.error('Auto-update error:', error.message),
  })
  window.webContents.on('did-finish-load', () => {
    if (pendingUpdate) window.webContents.send(IPC.updateReady, pendingUpdate)
  })
  ipcMain.on(IPC.updateRestart, () => updater.restart())
  app.on('window-all-closed', () => {
    agentHost.kill()
    app.quit()
  })
})
