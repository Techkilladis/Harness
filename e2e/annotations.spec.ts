import { expect, test, type ElectronApplication } from '@playwright/test'
import react from '@vitejs/plugin-react'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createServer as createViteServer } from 'vite'
import { openProject, tempDir } from './harness'

const FIXTURE_HTML = readFileSync('test/fixtures/web/index.html', 'utf8')
const AGENTS = [
  { agent: 'Claude', fixture: 'test/fixtures/claude/image.jsonl' },
  { agent: 'Codex', fixture: 'test/fixtures/codex/image.jsonl' },
  { agent: 'Antigravity', fixture: 'test/fixtures/antigravity/image.jsonl' },
] as const

let server: Server
let fixtureUrl: string
let mutableRemoved = false

const REACT_SOURCE_MAP = JSON.stringify({
  version: 3,
  sources: ['../src/ModernButton.tsx'],
  // gen line 2, col 0 -> src 0 ('../src/ModernButton.tsx'), orig line 15 (0-based 14), orig col 4
  mappings: ';AAcI',
})

const REACT_FIXTURE_JS = `window.__harnessAttachReactFibers = function () {
  var r19 = document.getElementById('r19-btn');
  var r18 = document.getElementById('r18-btn');
  r19.__reactFiber$test = {
    type: function ModernButton() {},
    _debugStack: {
      stack: 'Error: react-stack-top-frame\\n    at ModernButton (' + location.origin + '/assets/app.js:2:1)'
    },
    return: null
  };
  r18.__reactFiber$test = {
    type: function LegacyCard() {},
    _debugSource: {
      fileName: 'src/LegacyCard.tsx',
      lineNumber: 27,
      columnNumber: 4
    },
    return: null
  };
};
window.__harnessAttachReactFibers();
//# sourceMappingURL=app.js.map
`

const REACT_FIXTURE_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>React Source Fixture</title></head>
  <body style="margin:0;padding:32px;font-family:system-ui">
    <button id="r19-btn" type="button" style="padding:10px 18px;margin-right:12px">React 19 Button</button>
    <button id="r18-btn" type="button" style="padding:10px 18px">React 18 Button</button>
    <script src="/assets/app.js"></script>
  </body>
</html>`

// Every popup covers #behind, which is nested deeper than anything in the popups.
const POPUPS_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>Popups Fixture</title><style>
    body { margin: 0; font-family: system-ui }
    .page { padding: 40px }
    #behind { display: block; width: 500px; height: 300px; background: #ddd }
    .box { position: fixed; left: 80px; top: 80px; width: 260px; height: 140px; margin: 0; padding: 20px; border: 0; background: #fff }
    .grain { position: fixed; inset: 0; z-index: 99; pointer-events: none; background: rgba(0, 0, 0, 0.05) }
    .faded { opacity: 0; pointer-events: none; z-index: 98 }
  </style></head>
  <body>
    <div class="page"><div><div><div><div><button id="behind" type="button">Behind</button></div></div></div></div></div>
    <div id="layer" class="box" style="z-index:10" hidden><button id="layer-ok" type="button">OK</button></div>
    <div id="through" style="position:fixed;inset:0;z-index:10;pointer-events:none" hidden>
      <div class="box"><button id="through-ok" type="button">OK</button></div>
    </div>
    <dialog id="modal" class="box"><button id="modal-ok" type="button">OK</button></dialog>
    <div id="auto" class="box" popover="auto"><button id="auto-ok" type="button">OK</button></div>
    <div id="trap" class="box" style="z-index:10" hidden><button id="trap-ok" type="button">OK</button></div>
    <div class="box faded"><button id="closed-ok" type="button">Closed</button></div>
    <div class="grain"></div>
    <script>
      const trap = document.getElementById('trap')
      document.addEventListener('focusin', (e) => {
        if (!trap.hidden && !trap.contains(e.target)) document.getElementById('trap-ok').focus()
      })
      for (const type of ['pointerdown', 'mousedown', 'click'])
        document.addEventListener(type, (e) => { if (!trap.contains(e.target)) trap.hidden = true }, true)
      window.show = (id) => {
        const el = document.getElementById(id)
        if (id === 'modal') el.showModal()
        else if (id === 'auto') el.showPopover()
        else el.hidden = false
      }
      window.hide = (id) => {
        const el = document.getElementById(id)
        if (id === 'modal') el.close()
        else if (id === 'auto') el.hidePopover()
        else el.hidden = true
      }
      window.isOpen = (id) => document.getElementById(id).getBoundingClientRect().width > 0
    </script>
  </body>
</html>`

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/react') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(REACT_FIXTURE_HTML)
      return
    }
    if (req.url === '/assets/app.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(REACT_FIXTURE_JS)
      return
    }
    if (req.url === '/assets/app.js.map') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(REACT_SOURCE_MAP)
      return
    }
    if (req.url === '/popups') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(POPUPS_HTML)
      return
    }
    if (req.url === '/mutable') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(
        mutableRemoved
          ? '<!doctype html><html><body style="margin:0;padding:32px"><p id="gone">Element was removed</p></body></html>'
          : '<!doctype html><html><body style="margin:0;padding:32px"><button id="target-a" type="button" style="padding:10px 18px;margin-right:12px">Target A</button><button id="target-b" type="button" style="padding:10px 18px">Target B</button></body></html>',
      )
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(FIXTURE_HTML)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  fixtureUrl = `http://127.0.0.1:${port}/`
})

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
})

test('Annotate picks what is in a popup, not what the popup covers', async () => {
  const { harness, window, panel } = await openProject(undefined, 'Claude')
  const url = `${fixtureUrl}popups`
  await window.getByRole('textbox', { name: 'Stage URL' }).fill(url)
  await window.getByRole('textbox', { name: 'Stage URL' }).press('Enter')
  const annotateButton = window.getByRole('button', { name: 'Annotate' })
  await expect(annotateButton).toBeEnabled()
  await annotateButton.click()
  const stagePage = harness.windows().find((page) => page.url() === url)!
  const overlay = stagePage.locator('#__harness-annotate-host')
  await expect(overlay).toBeAttached()
  const form = overlay.locator('form.popover')
  const chips = panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')
  const call = (name: 'show' | 'hide' | 'isOpen', id: string) =>
    stagePage.evaluate(([fn, arg]) => (window as unknown as Record<string, (id: string) => unknown>)[fn!]!(arg!), [name, id])

  for (const [index, id] of ['layer', 'through', 'modal', 'auto', 'trap'].entries()) {
    await call('show', id)
    const box = (await stagePage.locator(`#${id}-ok`).boundingBox())!
    await stagePage.mouse.move(box.x + 5, box.y + 5)
    await stagePage.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(form.locator('.target'), id).toHaveText(`button#${id}-ok`)

    // The comment box is in front of the popup, takes the keyboard, and leaves the popup open
    await expect(form.locator('input'), id).toBeFocused()
    await stagePage.keyboard.type(`Fix ${id}`)
    await form.locator('button.add').click({ timeout: 5000 })
    await expect(chips, id).toHaveCount(index + 1)
    await expect(chips.last()).toContainText(`Fix ${id}`)
    expect(await call('isOpen', id), id).toBe(true)
    await call('hide', id)
    await expect(overlay.locator('.pin').first(), id).toBeVisible()
  }

  // With the popups gone, the same spot is the page again
  await stagePage.mouse.move(150, 150)
  await stagePage.mouse.click(150, 150)
  await expect(form.locator('.target')).toHaveText('button#behind')
  await form.locator('button.cancel').click()
  await expect(form).toBeHidden()
})

for (const { agent, fixture } of AGENTS) {
  test(`${agent} receives an element Annotation and marked-up Snapshot`, async () => {
    const { harness, window, panel } = await openProject(fixture, agent)

    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(fixtureUrl)
    await urlInput.press('Enter')

    const annotateButton = window.getByRole('button', { name: 'Annotate' })
    await expect(annotateButton).toBeEnabled()
    await annotateButton.click()
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

    // The live Stage WebContentsView is the second page in the Electron context.
    const stagePage = harness.windows().find((page) => page.url() === fixtureUrl)
    expect(stagePage).toBeDefined()
    const shadowHost = stagePage!.locator('#__harness-annotate-host')
    await expect(shadowHost).toBeAttached()

    // Click inside button#save-btn > span.label in test/fixtures/web/index.html (deepest wins).
    await stagePage!.locator('#save-btn .label').click()
    const dialog = shadowHost.locator('form.popover')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.target')).toContainText('span.label')

    await dialog.locator('input').fill('Make this button label stand out')
    await dialog.locator('button.add').click()
    await expect(dialog).toBeHidden()
    await expect(shadowHost.locator('.pin')).toHaveText(['1'])

    const chips = panel.getByRole('list', { name: 'Annotations', exact: true })
    await expect(chips.getByRole('listitem')).toHaveCount(1)
    await expect(chips.getByRole('listitem').first()).toContainText('#1')
    await expect(chips.getByRole('listitem').first()).toContainText('Make this button label stand out')

    // Manual reload works while staying in live Annotate mode and re-injects the overlay + pin.
    await window.getByRole('button', { name: 'Reload Stage' }).click()
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')
    await expect(shadowHost.locator('.pin')).toHaveText(['1'])

    // Exit Annotate mode (Esc removes the live overlay).
    await window.keyboard.press('Escape')
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'false')
    await expect(shadowHost).toHaveCount(0)

    await panel.getByRole('button', { name: 'Send' }).click()
    await expect(chips).toBeHidden()

    const sent = panel.locator('.message.user').last()
    await expect(sent).not.toContainText('## Annotations (1)')
    await expect(sent).not.toContainText('Save changes')
    const sentPill = sent.getByRole('list', { name: 'Sent annotations' }).locator('.message-annotation-pill').first()
    await expect(sentPill).toContainText('#1')
    await sentPill.hover()
    const tooltip = sentPill.getByRole('tooltip')
    await expect(tooltip).toBeVisible()
    await expect(tooltip).toContainText('span.label')
    await expect(tooltip).toContainText('Make this button label stand out')
    await expect(sent.getByRole('img', { name: 'snapshot.png' })).toBeVisible()
    await expect(panel.getByRole('alert')).toHaveCount(0)

    await harness.close()
  })
}

test('supports Alt+scroll parent walk, region drag with small-region crop, and Alt+click point', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')

  const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
  await urlInput.fill(fixtureUrl)
  await urlInput.press('Enter')

  const annotateButton = window.getByRole('button', { name: 'Annotate' })
  await expect(annotateButton).toBeEnabled()
  await annotateButton.click()
  await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

  const stagePage = harness.windows().find((page) => page.url() === fixtureUrl)!
  const shadowHost = stagePage.locator('#__harness-annotate-host')
  const dialog = shadowHost.locator('form.popover')
  await expect(shadowHost).toBeAttached()

  // 1. Alt+scroll up from span.label selects parent button#save-btn.
  const labelBox = (await stagePage.locator('#save-btn .label').boundingBox())!
  await stagePage.mouse.move(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2)
  await stagePage.keyboard.down('Alt')
  await stagePage.mouse.wheel(0, -100)
  await stagePage.keyboard.up('Alt')
  await stagePage.mouse.click(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('button#save-btn')
  await dialog.locator('input').fill('Make the whole button wider')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 2. Dragging creates a small region Annotation.
  const headingBox = (await stagePage.locator('#heading').boundingBox())!
  await stagePage.mouse.move(headingBox.x, headingBox.y)
  await stagePage.mouse.down()
  await stagePage.mouse.move(headingBox.x + 120, headingBox.y + 40, { steps: 5 })
  await stagePage.mouse.up()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('region (120×40')
  await dialog.locator('input').fill('Tighten heading spacing')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 3. Alt+click creates a point Annotation.
  await stagePage.keyboard.down('Alt')
  await stagePage.mouse.click(headingBox.x + 10, headingBox.y + 10)
  await stagePage.keyboard.up('Alt')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('point (')
  await dialog.locator('input').fill('Add an icon here')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // 4. Clicking empty space (body/html) falls back to a 48×48 small region.
  await stagePage.mouse.click(10, 10)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.target')).toContainText('region (48×48')
  await dialog.locator('input').fill('Check outer margin')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  await expect(shadowHost.locator('.pin')).toHaveText(['1', '2', '3', '4'])
  await window.keyboard.press('Escape')
  await expect(annotateButton).toHaveAttribute('aria-pressed', 'false')

  await panel.getByRole('button', { name: 'Send' }).click()
  const sent = panel.locator('.message.user').last()
  await expect(sent.getByRole('img', { name: 'snapshot.png' })).toBeVisible()
  await expect(sent.getByRole('img', { name: 'annotation-2-crop.png' })).toBeVisible()
  await expect(sent.getByRole('list', { name: 'Sent annotations' }).locator('.message-annotation-pill')).toHaveCount(4)

  await harness.close()
})

test('resolves React 19 _debugStack via source maps and React 18 _debugSource', async () => {
  const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')
  const reactUrl = `${fixtureUrl}react`

  const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
  await urlInput.fill(reactUrl)
  await urlInput.press('Enter')

  const annotateButton = window.getByRole('button', { name: 'Annotate' })
  await expect(annotateButton).toBeEnabled()
  await annotateButton.click()
  await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

  const stagePage = harness.windows().find((page) => page.url() === reactUrl)!
  const shadowHost = stagePage.locator('#__harness-annotate-host')
  const dialog = shadowHost.locator('form.popover')
  await expect(shadowHost).toBeAttached()

  // React 19 _debugStack mapped through /assets/app.js.map -> src/ModernButton.tsx:15
  await stagePage.locator('#r19-btn').click()
  await expect(dialog).toBeVisible()
  await dialog.locator('input').fill('Check modern button source')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  // React 18 _debugSource -> src/LegacyCard.tsx:27
  await stagePage.locator('#r18-btn').click()
  await expect(dialog).toBeVisible()
  await dialog.locator('input').fill('Check legacy card source')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()

  const chips = panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')
  await expect(chips).toHaveCount(2)
  await expect(chips.nth(0).locator('.annotation-selector')).toHaveAttribute('title', /src\/ModernButton\.tsx:15/)
  await expect(chips.nth(1).locator('.annotation-selector')).toHaveAttribute('title', /src\/LegacyCard\.tsx:27/)

  await window.keyboard.press('Escape')
  await panel.getByRole('button', { name: 'Send' }).click()

  const sentPills = panel.locator('.message.user').last().getByRole('list', { name: 'Sent annotations' }).locator('.message-annotation-pill')
  await expect(sentPills).toHaveCount(2)
  await sentPills.nth(0).hover()
  await expect(sentPills.nth(0).getByRole('tooltip')).toContainText('src/ModernButton.tsx:15')
  await sentPills.nth(1).hover()
  await expect(sentPills.nth(1).getByRole('tooltip')).toContainText('src/LegacyCard.tsx:27')

  await harness.close()
})

test('resolves React 19 source location on a real Vite dev server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-vite-fixture-'))
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/App.jsx"></script></body></html>',
  )
  writeFileSync(
    join(dir, 'App.jsx'),
    [
      `import { createRoot } from 'react-dom/client'`,
      `function App() {`,
      `  return (`,
      `    <button id="vite-btn" type="button" style={{ padding: '12px 20px' }}>`,
      `      Vite React 19`,
      `    </button>`,
      `  )`,
      `}`,
      `createRoot(document.getElementById('root')).render(<App />)`,
    ].join('\n'),
  )
  const repoModules = join(process.cwd(), 'node_modules')
  const vite = await createViteServer({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    plugins: [react()],
    resolve: {
      alias: {
        react: join(repoModules, 'react'),
        'react-dom': join(repoModules, 'react-dom'),
      },
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [dir, process.cwd()] } },
  })
  await vite.listen()
  const viteUrl = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}/`
  try {
    const { harness, window, panel } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')
    const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(viteUrl)
    await urlInput.press('Enter')

    const annotateButton = window.getByRole('button', { name: 'Annotate' })
    await expect(annotateButton).toBeEnabled()
    await annotateButton.click()
    await expect(annotateButton).toHaveAttribute('aria-pressed', 'true')

    const stagePage = harness.windows().find((page) => page.url() === viteUrl)!
    await expect(stagePage.locator('#vite-btn')).toBeVisible()
    const shadowHost = stagePage.locator('#__harness-annotate-host')
    const dialog = shadowHost.locator('form.popover')
    await expect(shadowHost).toBeAttached()

    await stagePage.locator('#vite-btn').click()
    await expect(dialog).toBeVisible()
    await dialog.locator('input').fill('Check Vite React 19 source')
    await dialog.locator('button.add').click()
    await expect(dialog).toBeHidden()

    const chipSelector = panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem').first().locator('.annotation-selector')
    await expect(chipSelector).toHaveAttribute('title', /App\.jsx:\d+/)

    await harness.close()
  } finally {
    await vite.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})

test('routes annotations via target picker, moves chips, shows Tray badge, and sends to new Session without auto-sending', async () => {
  const { harness, window } = await openProject('test/fixtures/claude/image.jsonl', 'Claude')

  // Open a second panel (Codex) so we can test targeting and moving chips.
  await window.getByRole('button', { name: 'New Agent Panel' }).click()
  await window.getByRole('menu', { name: 'Choose Agent' }).getByRole('menuitem', { name: 'Codex' }).click()
  const codexPanel = window.getByRole('region', { name: 'Codex Agent Panel' })
  await expect(codexPanel).toBeVisible()

  // The target picker defaults to the last-focused panel (panel-2, Codex).
  const targetPicker = window.getByRole('combobox', { name: 'Annotation target' })
  await expect(targetPicker).toHaveValue('panel-2')

  const urlInput = window.getByRole('textbox', { name: 'Stage URL' })
  await urlInput.fill(fixtureUrl)
  await urlInput.press('Enter')

  const annotateButton = window.getByRole('button', { name: 'Annotate' })
  await expect(annotateButton).toBeEnabled()
  await annotateButton.click()

  const stagePage = harness.windows().find((page) => page.url() === fixtureUrl)!
  const shadowHost = stagePage.locator('#__harness-annotate-host')
  const dialog = shadowHost.locator('form.popover')
  await expect(shadowHost).toBeAttached()

  // Annotate with target picker pointing at panel-2 (Codex).
  await stagePage.locator('#save-btn .label').click()
  await expect(dialog).toBeVisible()
  await dialog.locator('input').fill('Route to Codex')
  await dialog.locator('button.add').click()
  await expect(dialog).toBeHidden()
  await expect(codexPanel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)

  // Move the chip from Codex (panel-2) to Claude (panel-1).
  await codexPanel.getByRole('combobox', { name: 'Move annotation 1 to' }).selectOption('panel-1')
  await expect(codexPanel.getByRole('list', { name: 'Annotations', exact: true })).toHaveCount(0)

  // Minimize panel-1 (Claude) so its waiting annotation shows on its Tray card.
  await window.getByRole('tab', { name: /Claude:/ }).click()
  const claudePanel = window.getByRole('region', { name: 'Claude Agent Panel' })
  await expect(claudePanel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)
  await claudePanel.getByRole('button', { name: 'Minimize panel' }).click()

  const tray = window.getByRole('region', { name: 'Tray' })
  await expect(tray.locator('.tray-card-annotations')).toHaveText('1 annotation')

  // Restore panel-1 and Send to new Session (Antigravity) — opens a new panel with the chip prefilled and never auto-sends.
  await tray.getByRole('button', { name: /Restore Claude:/ }).click()
  await expect(claudePanel).toBeVisible()
  await claudePanel.getByRole('combobox', { name: 'Send to new Session' }).selectOption('antigravity')

  const agyPanel = window.getByRole('region', { name: 'Antigravity Agent Panel' })
  await expect(agyPanel).toBeVisible()
  await expect(agyPanel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)
  await expect(agyPanel.locator('.message.user')).toHaveCount(0)

  await harness.close()
})

test('persists sent and unsent pins, marks missing anchors Detached on reload, logs batches to Event Log, and resolves pins', async () => {
  mutableRemoved = false
  const userData = tempDir()
  const folder = tempDir()
  const mutableUrl = `${fixtureUrl}mutable`
  let running: ElectronApplication | undefined

  try {
    const first = await openProject('test/fixtures/claude/image.jsonl', 'Claude', { userData, folder })
    running = first.harness
    const urlInput = first.window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput.fill(mutableUrl)
    await urlInput.press('Enter')

    const annotateButton = first.window.getByRole('button', { name: 'Annotate' })
    await expect(annotateButton).toBeEnabled()
    await annotateButton.click()

    const stagePage = first.harness.windows().find((page) => page.url() === mutableUrl)!
    const shadowHost = stagePage.locator('#__harness-annotate-host')
    const dialog = shadowHost.locator('form.popover')
    await expect(shadowHost).toBeAttached()

    // Add two annotations (#1 on #target-a, #2 on #target-b) and send them.
    await stagePage.locator('#target-a').click()
    await expect(dialog).toBeVisible()
    await dialog.locator('input').fill('Fix target A')
    await dialog.locator('button.add').click()

    await stagePage.locator('#target-b').click()
    await expect(dialog).toBeVisible()
    await dialog.locator('input').fill('Fix target B')
    await dialog.locator('button.add').click()
    // A chip appears only once its Snapshot is captured; sending sooner would leave it out of the batch.
    await expect(first.panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(2)

    await first.panel.getByRole('button', { name: 'Send' }).click()
    await expect(first.panel.getByRole('list', { name: 'Annotations', exact: true })).toHaveCount(0)

    // Sent pins stay on the Stage overlay until resolved.
    const sentPinsRegion = first.panel.getByRole('region', { name: 'Sent pins' })
    await expect(sentPinsRegion).toBeVisible()
    await expect(sentPinsRegion.getByRole('listitem')).toHaveCount(2)
    await expect(shadowHost.locator('.pin[data-status="sent"]')).toHaveCount(2)
    await expect(shadowHost.locator('.pin[data-detached="true"]')).toHaveCount(0)

    // Verify sent batch is written to the Session's SQLite Event Log.
    const projectsRoot = join(userData, 'projects')
    const eventDir = join(projectsRoot, readdirSync(projectsRoot)[0]!, 'events')
    await expect
      .poll(() => {
        try {
          const dbFiles = readdirSync(eventDir).filter((f) => f.endsWith('.sqlite'))
          return dbFiles.reduce((total, file) => {
            const db = new DatabaseSync(join(eventDir, file))
            try {
              const row = db.prepare("SELECT count(*) AS cnt FROM events WHERE type = 'annotation-batch'").get() as { cnt: number }
              return total + row.cnt
            } finally {
              // An open handle, even after a failed query, would stop the temp folder being deleted.
              db.close()
            }
          }, 0)
        } catch {
          return 0
        }
      })
      .toBe(1)

    // Add an unsent annotation (#3) before restarting to confirm both sent and unsent persist.
    await stagePage.locator('#target-a').click()
    await expect(dialog).toBeVisible()
    await dialog.locator('input').fill('Unsent follow-up')
    await dialog.locator('button.add').click()
    await expect(first.panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)

    await first.harness.close()
    running = undefined

    // Relaunch Harness with the same userData and project folder (simulating a restart).
    const second = await openProject('test/fixtures/claude/image.jsonl', 'Claude', { userData, folder })
    running = second.harness
    await expect(second.panel.getByRole('region', { name: 'Sent pins' }).getByRole('listitem')).toHaveCount(2)
    await expect(second.panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)

    // Load the page where elements still exist -> pins re-attach (not Detached).
    const urlInput2 = second.window.getByRole('textbox', { name: 'Stage URL' })
    await urlInput2.fill(mutableUrl)
    await urlInput2.press('Enter')
    const annotateButton2 = second.window.getByRole('button', { name: 'Annotate' })
    await expect(annotateButton2).toBeEnabled()
    await annotateButton2.click()

    const stagePage2 = second.harness.windows().find((page) => page.url() === mutableUrl)!
    const shadowHost2 = stagePage2.locator('#__harness-annotate-host')
    await expect(shadowHost2.locator('.pin[data-status="sent"]')).toHaveCount(2)
    await expect(shadowHost2.locator('.pin[data-detached="true"]')).toHaveCount(0)

    // Remove anchor elements and reload -> pins become Detached at their last position.
    mutableRemoved = true
    await second.window.getByRole('button', { name: 'Reload Stage' }).click()
    await expect(stagePage2.locator('#gone')).toBeVisible()
    await expect(shadowHost2.locator('.pin[data-detached="true"]')).toHaveCount(3)
    await expect(second.panel.getByRole('region', { name: 'Sent pins' }).locator('.detached-badge')).toHaveCount(2)

    // Resolve one sent pin, then Resolve all remaining sent pins.
    await second.panel.getByRole('button', { name: 'Resolve annotation 1' }).click()
    await expect(second.panel.getByRole('region', { name: 'Sent pins' }).getByRole('listitem')).toHaveCount(1)
    await expect(shadowHost2.locator('.pin[data-status="sent"]')).toHaveCount(1)

    await second.panel.getByRole('button', { name: 'Resolve all' }).click()
    await expect(second.panel.getByRole('region', { name: 'Sent pins' })).toHaveCount(0)
    await expect(shadowHost2.locator('.pin[data-status="sent"]')).toHaveCount(0)
    // Unsent annotation #3 remains untouched.
    await expect(second.panel.getByRole('list', { name: 'Annotations', exact: true }).getByRole('listitem')).toHaveCount(1)

    await second.harness.close()
    running = undefined
  } finally {
    mutableRemoved = false
    // After a failed assertion Harness still holds userData; deleting it then would hide the real error.
    await running?.close()
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
})
