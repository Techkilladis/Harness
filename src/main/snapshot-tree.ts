/** In-page helpers, shared by the frozen tree and the live Annotate overlay: does an element hide what is behind it? */
export const PAINTS_FUNCTIONS = `
  const REPLACED = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'HR', 'OBJECT', 'EMBED']);
  function hasFill(style) {
    if (style.backgroundImage !== 'none' || (style.backdropFilter && style.backdropFilter !== 'none')) return true;
    const color = style.backgroundColor;
    return color !== 'transparent' && !/[,/] *0\\)$/.test(color);
  }
  function hasOwnText(el) {
    return [...el.childNodes].some((child) => child.nodeType === 3 && child.nodeValue.trim() !== '');
  }
  function paints(el, style) {
    if (el.namespaceURI === 'http://www.w3.org/2000/svg' || REPLACED.has(el.tagName) || hasFill(style) || hasOwnText(el)) return true;
    return ['::before', '::after'].some((pseudo) => {
      const generated = getComputedStyle(el, pseudo);
      return generated.content !== 'none' && generated.content !== 'normal' && hasFill(generated);
    });
  }
  /** Lets the mouse through and holds nothing to point at: an empty wrapper, or a grain or gradient layer. */
  function isGhost(el, style, solid) {
    return style.pointerEvents === 'none' && !hasOwnText(el) && (!solid || el.children.length === 0);
  }
`

// Runs inside the Stage WebContentsView to capture a frozen DOM tree, with its paint order, for hit-testing.
// Kept self-contained because executeJavaScript serializes no outer closures.
export const SNAPSHOT_TREE_SCRIPT = `(() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'NOSCRIPT', 'TITLE', 'HEAD'])
  const MAX_HTML = 300
  ${PAINTS_FUNCTIONS}

  function trimHtml(html) {
    const collapsed = html.replace(/\\s+/g, ' ').trim()
    return collapsed.length <= MAX_HTML ? collapsed : collapsed.slice(0, MAX_HTML - 1) + '…'
  }

  function partFor(el) {
    const tag = el.tagName.toLowerCase()
    if (el.id) return tag + '#' + CSS.escape(el.id)
    let part = tag
    const classes = [...el.classList].filter(Boolean).slice(0, 2)
    if (classes.length) part += '.' + classes.map((c) => CSS.escape(c)).join('.')
    const parent = el.parentElement
    if (parent) {
      const sameTag = [...parent.children].filter((child) => child.tagName === el.tagName)
      if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(el) + 1) + ')'
    }
    return part
  }

  function selectorFor(el) {
    const dataId = el.getAttribute('data-id')
    if (dataId) return '[data-id=' + JSON.stringify(dataId) + ']'
    if (el.id) return el.tagName.toLowerCase() + '#' + CSS.escape(el.id)
    const parts = []
    let current = el
    while (current && current.nodeType === 1 && current !== document.documentElement) {
      parts.unshift(partFor(current))
      if (current.id) break
      if (current === document.body) break
      const candidate = parts.join(' > ')
      if (document.querySelectorAll(candidate).length === 1) return candidate
      current = current.parentElement
    }
    return parts.join(' > ')
  }

  function directText(el) {
    for (const child of el.childNodes) {
      if (child.nodeType === 3) {
        const value = child.nodeValue && child.nodeValue.trim()
        if (value) return value
      }
    }
    return undefined
  }

  function intersect(a, b) {
    if (!a || !b) return a || b
    const x = Math.max(a.x, b.x)
    const y = Math.max(a.y, b.y)
    return {
      x,
      y,
      width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
      height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
    }
  }

  function roundRect(rect) {
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
  }

  const isSet = (value) => Boolean(value) && value !== 'none'

  /** Fixed descendants are placed against, and clipped with, an element like this. */
  function containsFixed(style) {
    return (
      [style.transform, style.translate, style.scale, style.rotate, style.perspective, style.filter, style.backdropFilter].some(isSet) ||
      /transform|perspective|filter/.test(style.willChange) ||
      /layout|paint|strict|content/.test(style.contain)
    )
  }

  function isTopLayer(el) {
    try {
      return el.matches(':modal, :popover-open') || document.fullscreenElement === el
    } catch {
      return false
    }
  }

  const nodes = []
  let order = 0
  let nextId = 1

  // clip: what bounds normal, absolute and fixed descendants. Returns the element's place in the paint order's tree.
  function walk(el, depth, parentId, clip, parentStyle) {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return null
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return null
    const rect = el.getBoundingClientRect()
    let currentParentId = parentId
    const top = isTopLayer(el)
    const positioned = style.position !== 'static'
    const fixesDescendants = containsFixed(style)
    const own = top ? null : style.position === 'fixed' ? clip.fixed : style.position === 'absolute' ? clip.absolute : clip.normal
    const record = {
      node: null,
      children: [],
      top,
      positioned,
      z: 0,
      context: false,
    }
    const layered = positioned || (parentStyle !== null && /flex|grid/.test(parentStyle.display))
    if (layered && style.zIndex !== 'auto') record.z = Number(style.zIndex) || 0
    record.context =
      (layered && style.zIndex !== 'auto') ||
      style.position === 'fixed' ||
      style.position === 'sticky' ||
      style.opacity !== '1' ||
      fixesDescendants ||
      /opacity|z-index/.test(style.willChange) ||
      style.isolation === 'isolate' ||
      style.mixBlendMode !== 'normal' ||
      isSet(style.clipPath) ||
      isSet(style.maskImage)
    if (rect.width > 0 && rect.height > 0) {
      const id = nextId++
      const dataId = el.getAttribute('data-id')
      const text = directText(el)
      const node = {
        id,
        parentId,
        tag: el.tagName.toLowerCase(),
        selector: selectorFor(el),
        outerHtml: trimHtml(el.outerHTML),
        rect: roundRect(rect),
        depth,
        order: order++,
      }
      if (dataId) node.dataId = dataId
      if (text !== undefined) node.text = text
      const visible = own && intersect(rect, own)
      if (visible && (visible.width < rect.width || visible.height < rect.height)) node.visible = roundRect(visible)
      const solid = el === document.body || paints(el, style)
      if (isGhost(el, style, solid)) node.surface = 'ghost'
      else if (solid) node.surface = 'solid'
      nodes.push(node)
      record.node = node
      currentParentId = id
    }
    // The page's own scrolling belongs to the window, not to body's box.
    const clips =
      el !== document.body && style.display !== 'inline' && style.display !== 'contents' && (style.overflowX !== 'visible' || style.overflowY !== 'visible')
    const normal = clips ? intersect(own, rect) : own
    const inner = {
      normal,
      absolute: positioned || fixesDescendants ? normal : clip.absolute,
      fixed: fixesDescendants ? normal : top ? null : clip.fixed,
    }
    for (const child of el.children) {
      const childRecord = walk(child, depth + 1, currentParentId, inner, style)
      if (childRecord) record.children.push(childRecord)
    }
    return record
  }

  // Numbers the nodes in the order the browser paints them (CSS 2.1 appendix E), so popups come after what they cover.
  let nextPaint = 0
  const topLayer = []
  const mark = (record) => {
    if (record.node) record.node.paint = nextPaint++
  }

  function gather(record, flow, layers) {
    for (const child of record.children) {
      if (child.top) {
        topLayer.push(child)
      } else if (child.context) {
        layers.push({ z: child.z, paint: () => paintContext(child) })
      } else if (child.positioned) {
        // Paints above the flow, but its own layered descendants still stack with everyone else's.
        const inside = []
        layers.push({ z: 0, paint: () => [child, ...inside].forEach(mark) })
        gather(child, inside, layers)
      } else {
        flow.push(child)
        gather(child, flow, layers)
      }
    }
  }

  function paintContext(record) {
    const flow = []
    const layers = []
    gather(record, flow, layers)
    layers.sort((a, b) => a.z - b.z)
    mark(record)
    for (const layer of layers) if (layer.z < 0) layer.paint()
    flow.forEach(mark)
    for (const layer of layers) if (layer.z >= 0) layer.paint()
  }

  const root = document.body && walk(document.body, 0, null, { normal: null, absolute: null, fixed: null }, null)
  if (root) paintContext(root)
  // Modal dialogs and popovers paint above every z-index. Painting one can add those inside it.
  for (let i = 0; i < topLayer.length; i++) paintContext(topLayer[i])
  return {
    url: location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    nodes,
  }
})()`
