// Main owns windows and the Stage, and brokers MessagePorts between renderers and the Agent host.
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, shell, utilityProcess, WebContentsView } from 'electron'
import { join } from 'node:path'
import { AGENT_PORT_MESSAGE, IPC, type StageBounds } from '../shared/protocol'
import { normalizeStageUrl } from './stage-url'

function startAgentHost(): Electron.UtilityProcess {
  return utilityProcess.fork(join(import.meta.dirname, 'agent-host.js'), [], { serviceName: 'Harness Agent host' })
}

function createWindow(agentHost: Electron.UtilityProcess): void {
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
  stage.setBounds(hidden)

  ipcMain.handle(IPC.stageLoad, async (_event, url: string) => {
    const target = normalizeStageUrl(url)
    stageLoaded = true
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
}

ipcMain.handle(IPC.pickProject, async () => {
  const result = await dialog.showOpenDialog({ title: 'Open project folder', properties: ['openDirectory'] })
  return result.canceled ? null : (result.filePaths[0] ?? null)
})

void app.whenReady().then(() => {
  const agentHost = startAgentHost()
  createWindow(agentHost)
  app.on('window-all-closed', () => {
    agentHost.kill()
    app.quit()
  })
})
