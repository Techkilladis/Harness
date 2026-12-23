// Makes the numbered, static Frames in design/ from design/clickable.html, so they can be edited on the Canvas.
// Overwrites the numbered Frames; keeps board.json positions and the ids that hold Annotations (`pin`).
// Run: node prototypes/plain/frames.mjs
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'

const design = new URL('../../design/', import.meta.url)
const browser = await chromium.launch({ channel: 'msedge' })

async function frame(name, title, go, { w = 1440, h = 900, hash = '', pin } = {}) {
  const page = await browser.newPage({ viewport: { width: w, height: h } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => console.log('page error in', name, error.message))
  await page.goto(new URL('clickable.html', design).href + hash)
  await go(page)
  await page.waitForTimeout(80)
  const html = await page.evaluate(({ title, w, pin }) => {
    const all = (q) => [...document.querySelectorAll(q)]
    all('[data-id]').forEach((el) => el.removeAttribute('data-id'))
    if (pin) document.querySelector(pin[0]).dataset.id = pin[1]
    all('textarea').forEach((el) => (el.textContent = el.value))
    all('input').forEach((el) => el.type === 'checkbox' || el.setAttribute('value', el.value))
    all('.menu').forEach((el) => {
      if (!el.matches(':popover-open')) return el.remove()
      el.removeAttribute('popover')
      el.style.zIndex = 9
    })
    // Settings covers the whole window, so what is under it is left out
    document.querySelector(document.querySelector('#settings').hidden ? '#settings' : '#shell').remove()
    all('body [hidden]').forEach((el) => el.querySelector('symbol') || el.remove())
    all('script').forEach((el) => el.remove())
    all('[tabindex]').forEach((el) => el.removeAttribute('tabindex'))
    all('button').forEach((el) => Object.keys(el.dataset).forEach((key) => key === 'id' || key === 'el' || delete el.dataset[key]))
    document.title = `Harness, ${title}`
    document.querySelector('meta[name="harness:frame"]').content = `width=${w}`
    return `<!doctype html>\n${document.documentElement.outerHTML}\n`
  }, { title, w, pin })
  writeFileSync(
    new URL(`${name}.html`, design),
    html.replace('html,body{height:900px;margin:0}', `html,body{height:${h}px;margin:0}`),
  )
  await page.close()
}

const chat = (name) => (p) => p.click(`#side >> text=${name}`)
const open = chat('Sold-out sailings')
const menu = (p, id) => p.click(`#work [data-menu="${id}"]`)
const noteOn = async (p, el, text) => {
  await p.click('#annotate')
  await p.click(`#view [data-el="${el}"]`)
  await p.fill('#note textarea', text)
}

await frame('1-launch', 'home', async () => {})
await frame('2-workspace', 'workspace', open)
await frame('3-sessions', 'chat tabs', async (p) => { await open(p); await menu(p, 'm-all') }, { pin: ['#tabs', 'el-7ecad23c'] })
await frame('4-annotate', 'annotate', async (p) => {
  await open(p)
  await noteOn(p, '09:40 seats', 'Make this stand out')
  await p.click('#note [data-k=Save]')
  await noteOn(p, '09:40 Book button', 'Say Sold out')
})
await frame('5-approval', 'approval', async (p) => { await open(p); await p.click('#needs button') })
await frame('6-canvas', 'canvas', async (p) => { await open(p); await p.click('#to-canvas') })
await frame('7-settings', 'settings', (p) => p.click('#side [data-a=settings]'))
await frame('8-android-small', 'android, small window', async (p) => {
  await open(p)
  await menu(p, 'm-target')
  await p.click('[data-a=tview][data-v=android]')
  await p.click('[data-a=android][data-v="Pixel 8"]')
}, { w: 960, h: 640 })
await frame('9-first-run', 'first run', async () => {}, { hash: '#first' })
await frame('10-attachments', 'attachments', async (p) => {
  await chat('Fare calculator tests')(p)
  const view = await p.locator('#view').boundingBox()
  const shot = await p.screenshot({ type: 'jpeg', quality: 60, clip: { ...view, height: 360 } })
  await p.setInputFiles('#file', [
    { name: 'home page.jpg', mimeType: 'image/jpeg', buffer: shot },
    { name: 'fares-2027.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') },
  ])
  await p.waitForSelector('#shots img')
  await p.fill('#send textarea', 'Use the new fares, and keep the page looking like this')
})
await frame('11-choose-app', 'choose what to show', async (p) => { await open(p); await menu(p, 'm-target') })
await frame('12-start-app', 'start your app', async (p) => {
  await p.click('#side [data-a=folder]')
  await p.click('#home [data-menu=m-where]')
  await p.click('#m-where [data-v=boat-log]')
  await p.fill('#send textarea', 'Add a list of trips')
  await p.keyboard.press('Enter')
})
await frame('13-recording', 'recording', async (p) => { await open(p); await p.click('[data-a=record]'); await p.waitForTimeout(4200) })
await frame('14-recording-preview', 'recording preview', async (p) => {
  await open(p)
  await p.click('[data-a=record]')
  await p.waitForTimeout(4200)
  await p.click('[aria-label="Stop recording"]')
  await p.click('#chips >> text=Preview')
})
await frame('15-canvas-edit', 'edit on the canvas', async (p) => {
  await open(p)
  await p.click('#to-canvas')
  await p.click('#annotate')
  await p.click('#board [data-el="Home: Heading"]')
  await p.click('#note [data-k=Colour]')
  await p.click('#note [data-p=color][data-c="#1c7442"]')
})
await frame('16-frame-menu', 'design actions', async (p) => { await open(p); await p.click('#to-canvas'); await p.click('.frame[data-name="Home, phone"] header button') })
await frame('17-files', 'mention a file', async (p) => { await open(p); await p.type('#send textarea', 'Match the style in @sa') })
await frame('18-model', 'model and effort', async (p) => { await open(p); await menu(p, 'm-model') })
await frame('19-permissions', 'permissions', async (p) => { await open(p); await menu(p, 'm-mode') })
await frame('20-long-task', 'a longer task', chat('Weekly table view'))
await frame('21-limit', 'usage limit and overlap', chat('Oban low tide'))
await frame('22-signed-out', 'signed out', chat('Export notes to PDF'))
await frame('23-crash', 'app crashed', async (p) => { await chat('Crane check photos')(p); await p.click('#bar [data-menu=m-more]'); await p.click('#m-more [data-a=console]') })
await frame('24-install', 'install an agent', (p) => p.click('#first [data-a=ask-install]'), { hash: '#first' })
await frame('25-update', 'update', async (p) => { await open(p); await p.click('[data-menu=m-more]'); await p.click('#m-more [data-a=settings]'); await p.click('[data-a=check]') })
const settings = (page) => async (p) => { await p.click('#side [data-a=settings]'); await p.click(`#settings [data-v=${page}]`) }
await frame('26-settings-agents', 'settings, agents', settings('agents'))
await frame('27-settings-recordings', 'settings, recordings', settings('recordings'))
await browser.close()

// New Frames go in rows of three under the first ones; anything already on the board stays where it is.
const boardFile = new URL('board.json', design)
const board = JSON.parse(readFileSync(boardFile, 'utf8'))
const names = ['11-choose-app', '12-start-app', '13-recording', '14-recording-preview', '15-canvas-edit', '16-frame-menu', '17-files', '18-model', '19-permissions', '20-long-task', '21-limit', '22-signed-out', '23-crash', '24-install', '25-update', '26-settings-agents', '27-settings-recordings']
names.forEach((name, i) => {
  const slot = i + 11
  board.positions[`${name}.html`] ??= { x: (slot % 3) * 1504, y: Math.floor(slot / 3) * 1000 }
})
writeFileSync(boardFile, `${JSON.stringify(board, null, 2)}\n`)
