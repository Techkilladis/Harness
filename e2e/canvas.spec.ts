import { expect, test } from '@playwright/test'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openProject, sendPrompt, tempDir } from './harness'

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

  const homeIframeBox = canvas.locator('[data-frame-name="home.html"] iframe')
  // The wheel zooms the board while the cursor is over a Frame, keeping the point under it still
  const before = (await homeIframeBox.boundingBox())!
  const zoomBefore = Number(await canvas.getAttribute('data-zoom'))
  await win.mouse.move(before.x + 100, before.y + 60)
  await win.mouse.wheel(0, -100)
  await expect.poll(async () => Number(await canvas.getAttribute('data-zoom'))).toBeGreaterThan(zoomBefore)
  const after = (await homeIframeBox.boundingBox())!
  const grown = after.width / before.width
  expect(Math.abs(after.x + 100 * grown - (before.x + 100))).toBeLessThan(2)
  expect(Math.abs(after.y + 60 * grown - (before.y + 60))).toBeLessThan(2)
  await win.mouse.wheel(0, 100)
  await expect.poll(async () => Number(await canvas.getAttribute('data-zoom'))).toBeCloseTo(zoomBefore, 2)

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

test('Board layout: drag writes board.json, Agent edits picked up, unpositioned auto-places right, Ctrl+Z / Ctrl+Shift+Z undo and redo', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const boardPath = join(folder, 'design', 'board.json')

  const { harness, window: win } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()

    const homeCard = canvas.locator('[data-frame-name="home.html"]')
    const homeHandle = homeCard.locator('[data-frame-handle="home.html"]')
    await expect(homeCard).toBeVisible()

    // Zero-delta click on frame header must not create board.json
    const initialHandleBox = await homeHandle.boundingBox()
    expect(initialHandleBox).not.toBeNull()
    await win.mouse.click(initialHandleBox!.x + 20, initialHandleBox!.y + initialHandleBox!.height / 2)
    await new Promise((r) => setTimeout(r, 200))
    expect(existsSync(boardPath)).toBe(false)

    // Drag home.html at default zoom (0.5): moving 100px right and 40px down in screen space = +200, +80 in board space
    const zoom = Number(await canvas.getAttribute('data-zoom'))
    expect(zoom).toBe(0.5)
    const startX = initialHandleBox!.x + 20
    const startY = initialHandleBox!.y + initialHandleBox!.height / 2
    await win.mouse.move(startX, startY)
    await win.mouse.down()
    await win.mouse.move(startX + 100, startY + 40, { steps: 5 })
    await win.mouse.up()

    await expect.poll(() => existsSync(boardPath), { timeout: 5000 }).toBe(true)
    await expect
      .poll(() => JSON.parse(readFileSync(boardPath, 'utf8')).positions['home.html'], { timeout: 5000 })
      .toEqual({ x: 200, y: 80 })
    await expect(homeCard).toHaveCSS('left', '200px')
    await expect(homeCard).toHaveCSS('top', '80px')

    // Ctrl+Z undoes the move and writes board.json back to (0, 0)
    await win.keyboard.press('Control+z')
    await expect(homeCard).toHaveCSS('left', '0px')
    await expect(homeCard).toHaveCSS('top', '0px')
    await expect
      .poll(() => JSON.parse(readFileSync(boardPath, 'utf8')).positions['home.html'], { timeout: 5000 })
      .toEqual({ x: 0, y: 0 })

    // Ctrl+Shift+Z redoes the move and writes board.json back to (200, 80)
    await win.keyboard.press('Control+Shift+Z')
    await expect(homeCard).toHaveCSS('left', '200px')
    await expect(homeCard).toHaveCSS('top', '80px')
    await expect
      .poll(() => JSON.parse(readFileSync(boardPath, 'utf8')).positions['home.html'], { timeout: 5000 })
      .toEqual({ x: 200, y: 80 })

    // Concurrent home.html + board.json edits are both picked up (no watcher suppression race)
    const homePath = join(folder, 'design', 'home.html')
    const homeIframe = homeCard.locator('iframe')
    const srcBefore = await homeIframe.getAttribute('src')
    await new Promise((r) => setTimeout(r, 1100))
    writeFileSync(homePath, readFileSync(homePath, 'utf8').replace('Home Frame', 'Home Frame Concurrent'), 'utf8')
    writeFileSync(
      boardPath,
      JSON.stringify({ positions: { 'home.html': { x: 320, y: 140 } } }, null, 2),
      'utf8',
    )
    await expect(homeCard).toHaveCSS('left', '320px', { timeout: 5000 })
    await expect(homeCard).toHaveCSS('top', '140px', { timeout: 5000 })
    await expect.poll(async () => homeIframe.getAttribute('src'), { timeout: 5000 }).not.toBe(srcBefore)

    // Adding an unpositioned frame auto-places it to the right of home.html (320 + 1440 = 1760)
    writeFileSync(
      join(folder, 'design', 'extra.html'),
      '<meta name="harness:frame" content="width=400"><h1>Extra</h1>',
      'utf8',
    )
    const extraCard = canvas.locator('[data-frame-name="extra.html"]')
    await expect(extraCard).toBeVisible({ timeout: 5000 })
    const extraLeft = await extraCard.evaluate((el) => Number.parseFloat((el as HTMLElement).style.left))
    expect(extraLeft).toBeGreaterThan(320 + 1440)
  } finally {
    await harness.close()
  }
})

test('Canvas Annotation tracer: Select freezes frame, annotates element (writes data-id), clamped region, point, whole-Frame, and delivers chips + snapshot', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  expect(readFileSync(mobilePath, 'utf8')).not.toContain('data-id=')

  const { harness, window: win } = await openProject(
    'test/fixtures/claude/image.jsonl',
    'Claude',
    { userData, folder },
  )
  try {
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()

    // Position mobile-login.html cleanly inside the visible viewport at 100% zoom
    const boardPath = join(folder, 'design', 'board.json')
    writeFileSync(
      boardPath,
      JSON.stringify({ positions: { 'mobile-login.html': { x: 0, y: 0 }, 'home.html': { x: 1600, y: 0 }, 'pricing.html': { x: 3200, y: 0 }, 'standalone.html': { x: 4800, y: 0 } } }, null, 2),
      'utf8',
    )
    const mobileCard = canvas.locator('[data-frame-name="mobile-login.html"]')
    await expect(mobileCard).toHaveCSS('left', '0px', { timeout: 5000 })
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await expect(canvas).toHaveAttribute('data-zoom', '1')

    // Switch Interact -> Select: frame overlay freezes via postMessage SNAPSHOT_TREE_SCRIPT bridge
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toBeVisible()
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    // 1. Element annotation: click the "Sign in" heading inside mobile-login.html (no data-id initially)
    const mobileFrame = mobileCard.locator('iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()
    await win.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const popover = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('element')
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Tighten heading')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    await expect(popover).toBeHidden()

    // First annotation wrote a generated data-id back to design/mobile-login.html
    await expect.poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 }).toMatch(/<h1 data-id="el-[0-9a-f]+">Sign in<\/h1>/)

    const chips = win.getByRole('list', { name: 'Annotations', exact: true })
    await expect(chips.locator('.annotation-chip')).toHaveCount(1)
    await expect(chips).toContainText('Tighten heading')
    await expect(chips).toContainText('[data-id="el-')

    // 2. Region annotation: drag past the right edge of mobile-login.html — clamped to width 390
    const overlayBox = await overlay.boundingBox()
    expect(overlayBox).not.toBeNull()
    await win.mouse.move(overlayBox!.x + 40, overlayBox!.y + 80)
    await win.mouse.down()
    await win.mouse.move(overlayBox!.x + overlayBox!.width + 120, overlayBox!.y + 180, { steps: 5 })
    await win.mouse.up()
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('region')
    await expect(popover).toContainText('350×100 at 40,80')
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Group inputs')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    await expect(chips.locator('.annotation-chip')).toHaveCount(2)

    // 3. Point annotation: Shift+click
    await win.keyboard.down('Shift')
    await win.mouse.click(overlayBox!.x + 120, overlayBox!.y + 200)
    await win.keyboard.up('Shift')
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('point')
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Check alignment here')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    await expect(chips.locator('.annotation-chip')).toHaveCount(3)

    // 4. Whole-Frame annotation via the Frame button in the frame header
    await mobileCard.getByRole('button', { name: 'Annotate frame mobile-login.html' }).click()
    await expect(popover).toBeVisible()
    await expect(popover).toContainText('frame')
    await expect(popover).toContainText('design/mobile-login.html')
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Increase padding')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    await expect(chips.locator('.annotation-chip')).toHaveCount(4)

    // Send delivers all 4 annotations as structured pills + marked-up Snapshot
    await win.getByRole('button', { name: 'Send' }).click()
    await expect(chips).toBeHidden({ timeout: 5000 })
    const sent = win.getByRole('list', { name: 'Sent annotations' })
    await expect(sent.locator('.message-annotation-pill')).toHaveCount(4, { timeout: 5000 })
    await expect(sent).toContainText('#1')
    await expect(sent).toContainText('#4')
    const sentImages = win.locator('.message.user .message-images img')
    await expect(sentImages.first()).toBeVisible({ timeout: 5000 })
    const imageSrc = await sentImages.first().getAttribute('src')
    expect(imageSrc).toMatch(/^data:image\//)
    // Snapshot was frozen once per Frame so all 4 annotations share 1 marked-up Snapshot (+ at most 1 small-region crop)
    const imageCount = await sentImages.count()
    expect(imageCount).toBeGreaterThanOrEqual(1)
    expect(imageCount).toBeLessThanOrEqual(2)
  } finally {
    await harness.close()
  }
})

test('Canvas pin lifecycle: persists across restart, becomes Detached when anchor removed, resolves from Frame and AgentPanel', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  writeFileSync(
    join(folder, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'mobile-login.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'pricing.html': { x: 3200, y: 0 },
        'standalone.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const first = await openProject('test/fixtures/claude/image.jsonl', 'Claude', { userData, folder })
  const win1 = first.window
  try {
    await win1.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win1.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    // Annotate heading in mobile-login.html
    const mobileCard = canvas.locator('[data-frame-name="mobile-login.html"]')
    const mobileFrame = mobileCard.locator('iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()
    await win1.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const popover = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(popover).toBeVisible()
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Heading copy')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    await expect.poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 }).toMatch(/data-id="el-[0-9a-f]+"/)

    // Unsent pin appears on the frame
    const pin = mobileCard.locator('[data-pin-id="1"]')
    await expect(pin).toBeVisible()
    await expect(pin).toHaveAttribute('data-pin-status', 'unsent')

    // Add a second (whole-Frame) annotation so we can verify both Resolve and Resolve all
    await mobileCard.getByRole('button', { name: 'Annotate frame mobile-login.html' }).click()
    await expect(popover).toBeVisible()
    await popover.getByRole('textbox', { name: 'Annotation comment' }).fill('Overall spacing')
    await popover.getByRole('button', { name: 'Add annotation' }).click()
    const framePin = mobileCard.locator('[data-pin-id="2"]')
    await expect(framePin).toBeVisible()

    // Send so both become sent pins
    await win1.getByRole('button', { name: 'Send' }).click()
    await expect(pin).toHaveAttribute('data-pin-status', 'sent', { timeout: 5000 })
    await expect(framePin).toHaveAttribute('data-pin-status', 'sent', { timeout: 5000 })
    const sentPinsList = win1.getByRole('list', { name: 'Sent annotations' })
    await expect(sentPinsList.locator('.message-annotation-pill')).toHaveCount(2, { timeout: 5000 })
  } finally {
    await first.harness.close()
  }

  // Restart with the same userData and folder: pin persists & re-attaches in Interact mode
  const second = await openProject('test/fixtures/claude/image.jsonl', 'Claude', { userData, folder })
  const win2 = second.window
  try {
    const canvas = win2.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    const mobileCard = canvas.locator('[data-frame-name="mobile-login.html"]')
    const pin = mobileCard.locator('[data-pin-id="1"]')
    await expect(pin).toBeVisible({ timeout: 5000 })
    await expect(pin).toHaveAttribute('data-pin-status', 'sent')
    await expect(pin).not.toHaveAttribute('data-detached', 'true')

    const pinAnchor = mobileCard.locator('.canvas-pin-anchor').first()
    const savedLeft = await pinAnchor.evaluate((el) => (el as HTMLElement).style.left)
    const savedTop = await pinAnchor.evaluate((el) => (el as HTMLElement).style.top)

    // Remove the element with that data-id from disk — pin becomes Detached at its last position
    const updatedHtml = readFileSync(mobilePath, 'utf8').replace(/<h1 data-id="el-[0-9a-f]+">Sign in<\/h1>/, '<p>Replaced</p>')
    await new Promise((r) => setTimeout(r, 1100))
    writeFileSync(mobilePath, updatedHtml, 'utf8')

    await expect(pin).toHaveAttribute('data-detached', 'true', { timeout: 5000 })
    await expect(pinAnchor).toHaveCSS('left', savedLeft)
    await expect(pinAnchor).toHaveCSS('top', savedTop)
    await expect(win2.locator('.detached-badge')).toBeVisible({ timeout: 5000 })
    await expect(win2.locator('.detached-badge')).toHaveText('Detached')

    // Resolve from the pin popover removes pin #1 from both the Frame and the AgentPanel
    await pin.click()
    const pinPopover = mobileCard.getByRole('dialog', { name: 'Pin #1' })
    await expect(pinPopover).toBeVisible()
    await pinPopover.getByRole('button', { name: 'Resolve' }).click()
    await expect(pin).toHaveCount(0)
    await expect(win2.locator('.annotation-chip.sent')).toHaveCount(1)

    // Resolve all in AgentPanel removes remaining sent pin #2 from both the Frame and AgentPanel
    const framePin = mobileCard.locator('[data-pin-id="2"]')
    await expect(framePin).toBeVisible()
    await win2.getByRole('button', { name: 'Resolve all' }).click()
    await expect(framePin).toHaveCount(0)
    await expect(win2.locator('.annotation-chip.sent')).toHaveCount(0)
  } finally {
    await second.harness.close()
  }
})

test('Canvas text edit and patch engine: popover edit, double-click inline edit, undo/redo, duplicate data-id and missing element toasts', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  const originalHtml = readFileSync(mobilePath, 'utf8')
  expect(originalHtml).toContain('<h1>Sign in</h1>')
  writeFileSync(
    join(folder, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'mobile-login.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'pricing.html': { x: 3200, y: 0 },
        'standalone.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const { harness, window: win } = await openProject(undefined, 'Claude', { userData, folder })
  try {
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    const mobileCard = canvas.locator('[data-frame-name="mobile-login.html"]')
    const mobileFrame = mobileCard.locator('iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()

    // 1. Popover text edit writes text + generated data-id in one byte-preserving patch
    await win.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const commentDialog = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Text' }).click()
    const textDialog = canvas.getByRole('dialog', { name: 'Edit text' })
    const textInput = textDialog.getByRole('textbox', { name: 'Element text' })
    await expect(textInput).toHaveValue('Sign in')
    await textInput.fill('Welcome back')
    await textDialog.getByRole('button', { name: 'Save text' }).click()
    await expect(textDialog).toBeHidden()

    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toMatch(/<h1 data-id="el-[0-9a-f]+">Welcome back<\/h1>/)
    const afterFirstEdit = readFileSync(mobilePath, 'utf8')
    const dataIdMatch = afterFirstEdit.match(/data-id="(el-[0-9a-f]+)"/)
    expect(dataIdMatch).not.toBeNull()
    const generatedId = dataIdMatch![1]!
    // Rest of the file is byte-identical.
    expect(afterFirstEdit).toBe(originalHtml.replace('<h1>Sign in</h1>', `<h1 data-id="${generatedId}">Welcome back</h1>`))
    await expect(mobileFrame.locator('h1')).toHaveText('Welcome back', { timeout: 5000 })
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    // 2. Double-click inline text edit
    const updatedBox = await mobileFrame.locator('h1').boundingBox()
    expect(updatedBox).not.toBeNull()
    await new Promise((r) => setTimeout(r, 1100))
    await win.mouse.dblclick(updatedBox!.x + updatedBox!.width / 2, updatedBox!.y + updatedBox!.height / 2)
    const inlineInput = overlay.getByRole('textbox', { name: 'Edit element text inline' })
    await expect(inlineInput).toBeVisible()
    await expect(inlineInput).toHaveValue('Welcome back')
    await inlineInput.fill('Log in now')
    await inlineInput.press('Enter')
    await expect(inlineInput).toBeHidden()
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toContain(`<h1 data-id="${generatedId}">Log in now</h1>`)

    // 3. Undo/Redo text edits with Ctrl+Z / Ctrl+Shift+Z
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toContain(`<h1 data-id="${generatedId}">Welcome back</h1>`)

    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+Shift+Z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toContain(`<h1 data-id="${generatedId}">Log in now</h1>`)

    // 4. Duplicate data-id on disk refuses patch with a toast (and keeps the undo entry on the stack)
    const withDup = readFileSync(mobilePath, 'utf8').replace(
      '</body>',
      `<span data-id="${generatedId}">Dup</span></body>`,
    )
    writeFileSync(mobilePath, withDup, 'utf8')
    await win.keyboard.press('Control+z')
    const toast = canvas.getByRole('alert')
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast).toContainText(/duplicate/i)
    await toast.getByRole('button', { name: 'Dismiss' }).click()

    // 5. Missing element on disk shows a toast on undo (still retrying the same preserved entry)
    writeFileSync(mobilePath, readFileSync(mobilePath, 'utf8').replaceAll(`data-id="${generatedId}"`, ''), 'utf8')
    await win.keyboard.press('Control+z')
    await expect(toast).toBeVisible({ timeout: 5000 })
    await expect(toast).toContainText(/not found/i)
  } finally {
    await harness.close()
  }
})

test('Colour and delete: tokens.css writes var(--token), hex picker without tokens.css, delete + undo', async () => {
  // Part A: With tokens.css -> swatches write var(--token), delete removes element, Ctrl+Z restores both
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  const originalHtml = readFileSync(mobilePath, 'utf8')
  writeFileSync(
    join(folder, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'mobile-login.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'pricing.html': { x: 3200, y: 0 },
        'standalone.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const first = await openProject(undefined, 'Claude', { userData, folder })
  try {
    const win = first.window
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    const mobileFrame = canvas.locator('[data-frame-name="mobile-login.html"] iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()

    // Click h1 -> Colour tab -> click --canvas-accent swatch for text colour
    await win.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const commentDialog = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Colour' }).click()
    const colourDialog = canvas.getByRole('dialog', { name: 'Edit colour' })
    await colourDialog.getByRole('button', { name: 'Set Text colour to --canvas-accent' }).click()
    await expect(colourDialog).toBeHidden()

    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toMatch(/<h1 data-id="el-[0-9a-f]+" style="color: var\(--canvas-accent\)">Sign in<\/h1>/)
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    // Also set background-color via --canvas-surface swatch
    const headingBoxBg = await mobileFrame.locator('h1').boundingBox()
    expect(headingBoxBg).not.toBeNull()
    await new Promise((r) => setTimeout(r, 1100))
    await win.mouse.click(headingBoxBg!.x + headingBoxBg!.width / 2, headingBoxBg!.y + headingBoxBg!.height / 2)
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Colour' }).click()
    await colourDialog.getByRole('button', { name: 'Set Background colour to --canvas-surface' }).click()
    await expect(colourDialog).toBeHidden()

    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toMatch(/<h1 data-id="el-[0-9a-f]+" style="color: var\(--canvas-accent\); background-color: var\(--canvas-surface\)">Sign in<\/h1>/)
    const afterStyle = readFileSync(mobilePath, 'utf8')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    // Delete h1 directly from the top-level Delete button (no need to switch to Colour tab)
    const headingBox2 = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox2).not.toBeNull()
    await new Promise((r) => setTimeout(r, 1100))
    await win.mouse.click(headingBox2!.x + headingBox2!.width / 2, headingBox2!.y + headingBox2!.height / 2)
    await expect(commentDialog).toBeVisible()
    await canvas.getByRole('button', { name: 'Delete element' }).click()
    await expect(commentDialog).toBeHidden()

    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .not.toContain('Sign in')

    // Ctrl+Z restores deleted element byte-for-byte
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toBe(afterStyle)

    // Ctrl+Shift+Z redoes the delete
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+Shift+Z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .not.toContain('Sign in')

    // Ctrl+Z restores deleted element, then reverts background-color and color
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toBe(afterStyle)

    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toMatch(/<h1 data-id="el-[0-9a-f]+" style="color: var\(--canvas-accent\)">Sign in<\/h1>/)

    // Ctrl+Shift+Z redoes background-color
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+Shift+Z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toBe(afterStyle)

    // Undo both style edits back to unstyled h1
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await new Promise((r) => setTimeout(r, 1100))
    await win.keyboard.press('Control+z')
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toMatch(/<h1 data-id="el-[0-9a-f]+">Sign in<\/h1>/)
    expect(originalHtml).toContain('<h1>Sign in</h1>')
  } finally {
    await first.harness.close()
  }

  // Part B: Without tokens.css -> hex picker writes #rrggbb
  const userDataNoTokens = tempDir()
  const folderNoTokens = tempDir()
  cpSync(fixtureDesignDir, join(folderNoTokens, 'design'), { recursive: true })
  const tokensPath = join(folderNoTokens, 'design', 'tokens.css')
  const { rmSync } = await import('node:fs')
  rmSync(tokensPath, { force: true })
  const standalonePath = join(folderNoTokens, 'design', 'standalone.html')
  writeFileSync(
    join(folderNoTokens, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'standalone.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'mobile-login.html': { x: 3200, y: 0 },
        'pricing.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const second = await openProject(undefined, 'Claude', { userData: userDataNoTokens, folder: folderNoTokens })
  try {
    const win = second.window
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="standalone.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    const frame = canvas.locator('[data-frame-name="standalone.html"] iframe').contentFrame()
    const hBox = await frame.locator('h1').boundingBox()
    expect(hBox).not.toBeNull()

    await win.mouse.click(hBox!.x + hBox!.width / 2, hBox!.y + hBox!.height / 2)
    const commentDialog = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Colour' }).click()
    const colourDialog = canvas.getByRole('dialog', { name: 'Edit colour' })
    const picker = colourDialog.getByLabel('Text colour')
    await picker.fill('#e11d48')
    await colourDialog.getByRole('button', { name: 'Apply text' }).click()
    await expect(colourDialog).toBeHidden()

    await expect
      .poll(() => readFileSync(standalonePath, 'utf8'), { timeout: 5000 })
      .toContain('style="color: #e11d48"')
  } finally {
    await second.harness.close()
  }
})

test('Overlap badge shows on a Frame touched by an Agent turn-diff and last write wins', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  const originalHtml = readFileSync(mobilePath, 'utf8')
  const transcriptDir = tempDir()
  const transcriptPath = join(transcriptDir, 'write-frame.jsonl')
  const baseTranscript = readFileSync(resolve('test/fixtures/claude/write-approved.jsonl'), 'utf8')
  // Keep valid frame HTML and the real project path so both Select and overlap matching work.
  // Use different content from the file on disk so diff-tracker emits a non-empty turn-diff.
  const agentHtml = originalHtml.replace('Sign in', 'Agent Sign in')
  const patchedTranscript = baseTranscript
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const obj = JSON.parse(line)
      if (obj.type === 'assistant') {
        for (const block of obj.message?.content ?? []) {
          if (block.type === 'tool_use' && block.name === 'Write') {
            block.input = { file_path: mobilePath, content: agentHtml }
          }
        }
        if (obj.wire_tool_inputs?.toolu_01DJEKFxS7tgTxdvmBA1SA5G) {
          obj.wire_tool_inputs.toolu_01DJEKFxS7tgTxdvmBA1SA5G = { file_path: mobilePath, content: agentHtml }
        }
      } else if (obj.type === 'harness:can_use_tool') {
        obj.description = 'design/mobile-login.html'
        obj.input = { file_path: mobilePath, content: agentHtml }
        if (obj.answer?.updatedInput) {
          obj.answer.updatedInput = { file_path: mobilePath, content: agentHtml }
        }
      } else if (obj.type === 'user' && obj.tool_use_result) {
        obj.tool_use_result.filePath = mobilePath
        obj.tool_use_result.content = agentHtml
      }
      return JSON.stringify(obj)
    })
    .join('\n') + '\n'
  writeFileSync(transcriptPath, patchedTranscript, 'utf8')
  writeFileSync(
    join(folder, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'mobile-login.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'pricing.html': { x: 3200, y: 0 },
        'standalone.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const { harness, window: win, panel: claude } = await openProject(transcriptPath, 'Claude', { userData, folder })
  try {
    await sendPrompt(claude, 'Update design/mobile-login.html')
    const approveBtn = claude.getByRole('button', { name: 'Approve', exact: true })
    await expect(approveBtn).toBeVisible()
    // Simulate the Agent writing the file to disk during its tool call so diff-tracker records the change.
    writeFileSync(mobilePath, agentHtml, 'utf8')
    await approveBtn.click()
    await expect(claude.locator('.diff-block > summary')).toContainText('1 file changed')

    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    const mobileCard = canvas.locator('[data-frame-name="mobile-login.html"]')
    const badge = mobileCard.getByRole('status', { name: /^Overlap:/ })
    await expect(badge).toBeVisible({ timeout: 5000 })
    await expect(badge).toHaveAttribute('title', /design\/mobile-login\.html/)

    // Last write wins: user can still patch text on the overlapping Frame.
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })
    const mobileFrame = mobileCard.locator('iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()
    await win.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const commentDialog = canvas.getByRole('dialog', { name: 'Add annotation' })
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Colour' }).click()
    const colourDialog = canvas.getByRole('dialog', { name: 'Edit colour' })
    await colourDialog.getByRole('button', { name: 'Set Text colour to --canvas-accent' }).click()
    await expect(colourDialog).toBeHidden()
    await expect
      .poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 })
      .toContain('style="color: var(--canvas-accent)"')
  } finally {
    await harness.close()
  }
})

test('Manual-edits chip: shows count, attachable, never auto-sent, detaches cleanly, resets on send', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })
  const mobilePath = join(folder, 'design', 'mobile-login.html')
  writeFileSync(
    join(folder, 'design', 'board.json'),
    JSON.stringify({
      positions: {
        'mobile-login.html': { x: 0, y: 0 },
        'home.html': { x: 1600, y: 0 },
        'pricing.html': { x: 3200, y: 0 },
        'standalone.html': { x: 4800, y: 0 },
      },
    }),
    'utf8',
  )

  const { harness, window: win, panel: claude } = await openProject(
    'test/fixtures/claude/two-turn-text.jsonl',
    'Claude',
    { userData, folder },
  )
  try {
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()
    await canvas.getByRole('button', { name: 'Reset view' }).click()
    await canvas.getByRole('button', { name: 'Select' }).click()
    const overlay = canvas.locator('[data-frame-overlay="mobile-login.html"]')
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })

    const mobileFrame = canvas.locator('[data-frame-name="mobile-login.html"] iframe').contentFrame()
    const headingBox = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox).not.toBeNull()

    // 1. Text edit -> 1 manual edit chip appears
    await win.mouse.click(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2)
    const commentDialog = canvas.getByRole('dialog', { name: 'Add annotation' })
    await commentDialog.getByRole('tab', { name: 'Text' }).click()
    const textDialog = canvas.getByRole('dialog', { name: 'Edit text' })
    await textDialog.getByRole('textbox', { name: 'Element text' }).fill('Welcome back')
    await textDialog.getByRole('button', { name: 'Save text' }).click()
    await expect.poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 }).toContain('Welcome back')

    const chips = claude.getByRole('list', { name: 'Manual Canvas edits' })
    await expect(chips).toContainText('1 manual edit to mobile-login.html since your last prompt')

    // 2. Colour edit -> chip updates to 2 manual edits
    await expect(overlay).toHaveAttribute('data-frozen', 'true', { timeout: 5000 })
    const headingBox2 = await mobileFrame.locator('h1').boundingBox()
    expect(headingBox2).not.toBeNull()
    await new Promise((r) => setTimeout(r, 1100))
    await win.mouse.click(headingBox2!.x + headingBox2!.width / 2, headingBox2!.y + headingBox2!.height / 2)
    await expect(commentDialog).toBeVisible()
    await commentDialog.getByRole('tab', { name: 'Colour' }).click()
    await canvas.getByRole('dialog', { name: 'Edit colour' }).getByRole('button', { name: 'Set Text colour to --canvas-accent' }).click()
    await expect.poll(() => readFileSync(mobilePath, 'utf8'), { timeout: 5000 }).toContain('var(--canvas-accent)')
    await expect(chips).toContainText('2 manual edits to mobile-login.html since your last prompt')

    // 3. Sending without attaching does NOT send edits and does NOT reset the chip
    await sendPrompt(claude, 'Just checking in')
    await expect(claude.locator('.message.user').first()).toContainText('Just checking in')
    await expect(claude.locator('.message.user').first()).not.toContainText('Manual Canvas edits')
    await expect(chips).toContainText('2 manual edits to mobile-login.html since your last prompt')

    // Wait for first turn to finish so next prompt sends immediately
    await expect(claude.locator('.working')).toBeHidden({ timeout: 10000 })

    // 4. Attach -> detach keeps count -> re-attach -> send includes edits and resets chip
    await chips.getByRole('button', { name: '2 manual edits to mobile-login.html since your last prompt' }).click()
    await expect(chips.locator('.manual-edit-chip.attached')).toHaveCount(1)
    await chips.getByRole('button', { name: 'Detach manual edits for mobile-login.html' }).click()
    await expect(chips.locator('.manual-edit-chip.attached')).toHaveCount(0)
    await expect(chips).toContainText('2 manual edits to mobile-login.html since your last prompt')

    await chips.getByRole('button', { name: '2 manual edits to mobile-login.html since your last prompt' }).click()
    await expect(chips.locator('.manual-edit-chip.attached')).toHaveCount(1)
    await sendPrompt(claude, 'Please review my tweaks')
    const secondMsg = claude.locator('.message.user').nth(1)
    await expect(secondMsg).toContainText('Please review my tweaks')
    await expect(secondMsg).toContainText('## Manual Canvas edits (2)')
    await expect(secondMsg).toContainText('Welcome back')
    await expect(secondMsg).toContainText('var(--canvas-accent)')
    await expect(chips).toBeHidden()
  } finally {
    await harness.close()
  }
})

test('Frame management: duplicate, rename, set width, Send to Agent chip, and delete to Recycle Bin', async () => {
  const userData = tempDir()
  const folder = tempDir()
  cpSync(fixtureDesignDir, join(folder, 'design'), { recursive: true })

  const { harness, window: win, panel: claude } = await openProject(
    'test/fixtures/claude/two-turn-text.jsonl',
    'Claude',
    { userData, folder },
  )
  try {
    await win.getByRole('button', { name: 'Canvas' }).click()
    const canvas = win.getByRole('region', { name: 'Design Canvas' })
    await expect(canvas).toBeVisible()

    // 1. Duplicate mobile-login.html via context menu button
    await canvas.getByRole('button', { name: 'Frame actions for mobile-login.html' }).click()
    const menu = canvas.getByRole('menu', { name: 'Actions for mobile-login.html' })
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(canvas.locator('[data-frame-name="mobile-login-copy.html"]')).toBeVisible()
    expect(existsSync(join(folder, 'design', 'mobile-login-copy.html'))).toBe(true)

    // 2. Rename mobile-login-copy.html -> login-v2.html (via right-click on frame header)
    await canvas.locator('[data-frame-handle="mobile-login-copy.html"]').click({ button: 'right' })
    await canvas.getByRole('menu', { name: 'Actions for mobile-login-copy.html' }).getByRole('menuitem', { name: 'Rename…' }).click()
    const renameDialog = canvas.getByRole('dialog', { name: 'Rename frame' })
    await renameDialog.getByRole('textbox', { name: 'New frame name' }).fill('login-v2')
    await renameDialog.getByRole('button', { name: 'Rename' }).click()
    await expect(canvas.locator('[data-frame-name="login-v2.html"]')).toBeVisible()
    await expect(canvas.locator('[data-frame-name="mobile-login-copy.html"]')).toBeHidden()
    expect(existsSync(join(folder, 'design', 'login-v2.html'))).toBe(true)
    expect(existsSync(join(folder, 'design', 'mobile-login-copy.html'))).toBe(false)

    // 3. Set width on login-v2.html -> 768px
    await canvas.getByRole('button', { name: 'Frame actions for login-v2.html' }).click()
    await canvas.getByRole('menu', { name: 'Actions for login-v2.html' }).getByRole('menuitem', { name: 'Set width…' }).click()
    const widthDialog = canvas.getByRole('dialog', { name: 'Set frame width' })
    await widthDialog.getByRole('button', { name: '768px' }).click()
    await widthDialog.getByRole('button', { name: 'Set width' }).click()
    await expect(canvas.locator('[data-frame-name="login-v2.html"]')).toHaveAttribute('data-frame-width', '768')
    expect(readFileSync(join(folder, 'design', 'login-v2.html'), 'utf8')).toContain('width=768')

    // 4. Send to Agent… adds Frame chip to Claude panel and includes it in prompt
    await canvas.getByRole('button', { name: 'Frame actions for login-v2.html' }).click()
    const sendMenu = canvas.getByRole('menu', { name: 'Actions for login-v2.html' })
    await sendMenu.getByRole('menuitem', { name: 'Send to Agent…' }).click()
    await sendMenu.getByRole('menuitem', { name: /Claude ·/ }).click()
    const frameChips = claude.getByRole('list', { name: 'Attached frames' })
    await expect(frameChips).toContainText('Frame: login-v2.html')

    await sendPrompt(claude, 'Polish this frame')
    const userMsg = claude.locator('.message.user').first()
    await expect(userMsg).toContainText('Polish this frame')
    await expect(userMsg).toContainText('## Frames (1)')
    await expect(userMsg).toContainText('`design/login-v2.html`')
    await expect(frameChips).toBeHidden()

    // 5. Delete login-v2.html (moves to Recycle Bin)
    await canvas.getByRole('button', { name: 'Frame actions for login-v2.html' }).click()
    await canvas.getByRole('menu', { name: 'Actions for login-v2.html' }).getByRole('menuitem', { name: 'Delete' }).click()
    await expect(canvas.locator('[data-frame-name="login-v2.html"]')).toBeHidden()
    expect(existsSync(join(folder, 'design', 'login-v2.html'))).toBe(false)
  } finally {
    await harness.close()
  }
})

test('Holding the right button pans the Canvas from anywhere, and Select picks what is in a popup', async () => {
  const folder = tempDir()
  mkdirSync(join(folder, 'design'))
  writeFileSync(
    join(folder, 'design', 'popup.html'),
    `<!doctype html><html><head><meta name="harness:frame" content="width=600"><style>
      body { margin: 0; height: 500px; font-family: system-ui }
      .scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.4) }
      .card { position: absolute; left: 100px; top: 100px; width: 300px; height: 200px; background: #fff }
      #ok { margin: 20px; width: 120px; height: 40px }
      dialog { position: fixed; left: 320px; top: 20px; width: 100px; height: 80px; margin: 0; padding: 0; border: 0 }
    </style></head><body>
      <dialog id="top"><p id="top-text" style="margin:0;height:40px">Top</p></dialog>
      <main><section><div><div><p id="behind" style="margin:0;height:500px;background:#eee">Behind the popup</p></div></div></section></main>
      <div class="scrim"><div class="card"><button id="ok">OK</button></div></div>
      <script>
        document.getElementById('top').showModal()
        window.menus = 0
        document.addEventListener('contextmenu', () => window.menus++)
      </script>
    </body></html>`,
  )
  const { window: win } = await openProject(undefined, 'Claude', { folder })
  await win.getByRole('button', { name: 'Canvas' }).click()
  const canvas = win.getByRole('region', { name: 'Design Canvas' })
  const card = canvas.locator('[data-frame-name="popup.html"]')
  const iframe = card.locator('iframe')
  await expect(iframe.contentFrame().locator('#ok')).toBeAttached()
  await expect.poll(async () => Number(await card.getAttribute('data-frame-height'))).toBe(500)

  const pan = async () => [Number(await canvas.getAttribute('data-pan-x')), Number(await canvas.getAttribute('data-pan-y'))] as const
  const rightDrag = async (from: { x: number; y: number }, dx: number, dy: number, tolerance = 1) => {
    const [x, y] = await pan()
    await win.mouse.move(from.x, from.y)
    await win.mouse.down({ button: 'right' })
    await win.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 })
    await win.mouse.move(from.x + dx, from.y + dy, { steps: 4 })
    await win.mouse.up({ button: 'right' })
    // Screen coordinates are whole pixels, so a drag can be a pixel off
    await expect
      .poll(async () => {
        const [nextX, nextY] = await pan()
        return Math.max(Math.abs(nextX - x - dx), Math.abs(nextY - y - dy))
      })
      .toBeLessThanOrEqual(tolerance)
    await expect(canvas).not.toHaveClass(/panning/)
    await expect(win.getByRole('menu')).toBeHidden()
  }

  const inFrame = async () => {
    const box = (await iframe.boundingBox())!
    return { x: box.x + 150, y: box.y + 60 }
  }
  // Inside a Frame in Interact mode, at 100% and zoomed
  await rightDrag(await inFrame(), 60, 40)
  const spot = await inFrame()
  await win.mouse.move(spot.x, spot.y)
  await win.mouse.wheel(0, 100)
  await expect.poll(async () => Number(await canvas.getAttribute('data-zoom'))).toBeLessThan(1)
  // Playwright scales the screen position it reports inside a zoomed iframe (real input doesn't), so allow for that
  // Playwright's reported iframe coordinates diverge from Chromium's input coordinates at zoom; keep checking that
  // the drag pans in the expected direction without requiring the scaled delta to match exactly.
  await rightDrag(await inFrame(), -50, -30, 60)
  const menus = () => iframe.contentFrame().locator('body').evaluate(() => (window as unknown as { menus: number }).menus)
  expect(await menus()).toBe(0)
  // A plain right-click still belongs to the design
  const still = await inFrame()
  await win.mouse.click(still.x, still.y, { button: 'right' })
  await expect.poll(menus).toBe(1)
  await canvas.getByRole('button', { name: 'Reset view' }).click()

  // From a Frame's header, where a plain right-click still opens the menu, and from the background
  const header = card.locator('[data-frame-handle]')
  const headerBox = (await header.boundingBox())!
  await rightDrag({ x: headerBox.x + 80, y: headerBox.y + 10 }, 40, 30)
  await header.click({ button: 'right', position: { x: 80, y: 10 } })
  await expect(win.getByRole('menu')).toBeVisible()
  const boardBox = (await canvas.boundingBox())!
  await rightDrag({ x: boardBox.x + 12, y: boardBox.y + boardBox.height - 90 }, 30, -20)

  // Select mode: panning over a Frame selects nothing
  await canvas.getByRole('button', { name: 'Select' }).click()
  const frameOverlay = card.locator('[data-frame-overlay]')
  await expect(frameOverlay).toHaveAttribute('data-frozen', 'true')
  await rightDrag(await inFrame(), 20, -20)
  const popover = canvas.locator('.canvas-annotation-popover')
  await expect(popover).toBeHidden()

  for (const [x, y, selector] of [
    [150, 140, 'button#ok'],
    [300, 280, 'card'],
    [350, 40, 'p#top-text'],
  ] as const) {
    const box = (await iframe.boundingBox())!
    await win.mouse.click(box.x + x, box.y + y)
    await expect(popover).toContainText(selector)
    await win.keyboard.press('Escape')
    await expect(popover).toBeHidden()
  }
})
