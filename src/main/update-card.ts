// The update card's own view, stacked above the Stage: the Stage is a native view that paints over the page's DOM.
import { ipcMain, WebContentsView, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/protocol'
import type { UpdateCorner, UpdateView } from '../shared/update'

/** The card plus the transparent margin its shadow needs (see `.update-card` in styles.css). */
const WIDTH = 372

export interface UpdateCard {
  setView(view: UpdateView | null): void
  setHeight(height: number): void
  setCorner(corner: UpdateCorner): void
}

export function createUpdateCard(window: BrowserWindow): UpdateCard {
  let card: WebContentsView | null = null
  let current: UpdateView | null = null
  let height = 0
  let corner: UpdateCorner = 'left'

  const layout = () => {
    if (!card || window.isDestroyed()) return
    // Not getContentSize(), which counts the menu bar too.
    const { width: contentWidth, height: contentHeight } = window.contentView.getBounds()
    const shownHeight = Math.min(height, contentHeight)
    card.setBounds({ x: corner === 'left' ? 0 : contentWidth - WIDTH, y: contentHeight - shownHeight, width: WIDTH, height: shownHeight })
    card.setVisible(current !== null && height > 0)
  }

  const load = () => {
    const view = new WebContentsView({ webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs') } })
    view.setBackgroundColor('#00000000')
    view.setVisible(false)
    // Release notes can hold links, and nothing may replace the card or open from it.
    view.webContents.on('will-navigate', (event) => event.preventDefault())
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.contentView.addChildView(view)
    if (process.env.ELECTRON_RENDERER_URL) void view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}#update`)
    else void view.webContents.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: 'update' })
    return view
  }

  // The card asks once it is listening, so a view set while it was loading isn't missed.
  ipcMain.handle(IPC.updateView, () => current)
  window.on('resize', layout)
  window.on('closed', () => card?.webContents?.close())

  return {
    setView(view) {
      if (window.isDestroyed()) return
      current = view
      // Loaded the first time there is something to say.
      if (view && !card) card = load()
      card?.webContents.send(IPC.updateView, view)
      layout()
    },
    setHeight(next) {
      height = Math.max(0, Math.ceil(next))
      layout()
    },
    setCorner(next) {
      corner = next
      layout()
    },
  }
}
