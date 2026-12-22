import { expect, test } from '@playwright/test'
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openProject, tempDir } from './harness'

const fixtureDesignDir = resolve('test/fixtures/design')

test('Canvas tracer: switches mode, renders sandboxed frames, pans/zooms, reloads on disk change, writes README & pointer, persists across restart', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  writeFileSync(join(folder, 'AGENTS.md'), '# Agents\n')

  const first = await openProject(undefined, 'Claude', { userData, folder })
  const win = first.window

  // Switch Stage to Canvas
  await win.getByRole('button', { name: 'Canvas' }).click()
  const canvas = win.getByRole('region', { name: 'Design Canvas' })
  await expect(canvas).toBeVisible()

  // Verify README.md written and pointer banner offered for AGENTS.md
  expect(existsSync(join(folder, 'design', 'README.md'))).toBe(true)
  const banner = canvas.getByRole('status')
  await expect(banner).toContainText('AGENTS.md')
  await banner.getByRole('button', { name: 'Add pointer' }).click()
  await expect(banner).toBeHidden()
  expect(readFileSync(join(folder, 'AGENTS.md'), 'utf8')).toContain('design/README.md')

  // All 4 fixture frames rendered inside sandbox="allow-scripts" (no allow-same-origin)
  for (const [name, expectedWidth] of [
    ['home.html', '1440'],
    ['mobile-login.html', '390'],
    ['pricing.html', '1440'],
    ['standalone.html', '640'],
  ] as const) {
    const frameCard = canvas.locator(`[data-frame-name="${name}"]`)
    await expect(frameCard).toBeVisible()
    await expect(frameCard).toHaveAttribute('data-frame-width', expectedWidth)
    const iframe = frameCard.locator('iframe')
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
    const src = await iframe.getAttribute('src')
    expect(src).toMatch(new RegExp(`^harness-canvas://frame/${name}\\?v=`))
  }

  // Height fitting bridge reports real content height (not stuck at default 900)
  await expect
    .poll(async () => Number(await canvas.locator('[data-frame-name="mobile-login.html"]').getAttribute('data-frame-height')))
    .not.toBe(900)

  // Target App-specific toolbar controls are hidden in Canvas mode
  await expect(win.getByRole('textbox', { name: 'Stage URL' })).toBeHidden()
  await expect(win.getByRole('button', { name: 'Reload Stage' })).toBeHidden()
  await expect(win.getByRole('button', { name: 'Annotate' })).toBeHidden()
  await expect(win.getByRole('button', { name: 'Record' })).toBeHidden()

  // tokens.css actually loaded inside the sandboxed home.html frame
  const homeFrame = canvas.locator('[data-frame-name="home.html"] iframe').contentFrame()
  await expect(homeFrame.locator('#title')).toHaveText('Home Frame')
  const surfaceVar = await homeFrame.locator('body').evaluate((el) => getComputedStyle(el).getPropertyValue('--canvas-surface').trim())
  expect(surfaceVar).toBe('#f5f5f4')

  // Pan by dragging background (bottom-left gutter is empty background)
  const beforePanX = Number(await canvas.getAttribute('data-pan-x'))
  const box = await canvas.boundingBox()
  expect(box).not.toBeNull()
  const hit = await win.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y)
    return el ? `${el.tagName}.${el.className}` : 'null'
  }, { x: box!.x + 16, y: box!.y + box!.height - 16 })
  expect(hit).toContain('canvas-board')
  await win.mouse.move(box!.x + 16, box!.y + box!.height - 16)
  await win.mouse.down()
  await win.mouse.move(box!.x + 116, box!.y + box!.height - 96, { steps: 5 })
  await win.mouse.up()
  await expect
    .poll(async () => Number(await canvas.getAttribute('data-pan-x')))
    .toBeGreaterThan(beforePanX)

  // Zoom controls & reset
  const initialZoom = Number(await canvas.getAttribute('data-zoom'))
  await canvas.getByRole('button', { name: 'Zoom in' }).click()
  await expect
    .poll(async () => Number(await canvas.getAttribute('data-zoom')))
    .toBeGreaterThan(initialZoom)
  await canvas.getByRole('button', { name: 'Reset view' }).click()
  await expect(canvas).toHaveAttribute('data-zoom', '1')

  // File watch reloads frame when edited on disk
  const homeIframe = canvas.locator('[data-frame-name="home.html"] iframe')
  const initialSrc = await homeIframe.getAttribute('src')
  const homePath = join(folder, 'design', 'home.html')
  await new Promise((r) => setTimeout(r, 1100))
  writeFileSync(homePath, readFileSync(homePath, 'utf8').replace('Home Frame', 'Home Frame Updated'))
  await expect
    .poll(async () => homeIframe.getAttribute('src'), { timeout: 5000 })
    .not.toBe(initialSrc)

  await first.harness.close()

  // Restart persistence: Canvas mode is remembered per project
  const second = await openProject(undefined, 'Claude', { userData, folder })
  await expect(second.window.getByRole('region', { name: 'Design Canvas' })).toBeVisible()
  await expect(second.window.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'true')
  await second.harness.close()
})
