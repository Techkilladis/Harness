// Runs inside the Stage WebContentsView to capture a frozen DOM tree for deepest-wins hit-testing.
// Kept self-contained because executeJavaScript serializes no outer closures.
export const SNAPSHOT_TREE_SCRIPT = `(() => {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'NOSCRIPT', 'TITLE', 'HEAD'])
  const MAX_HTML = 300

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

  const nodes = []
  let order = 0
  let nextId = 1

  function walk(el, depth, parentId) {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
    const rect = el.getBoundingClientRect()
    let currentParentId = parentId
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
        rect: {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
        depth,
        order: order++,
      }
      if (dataId) node.dataId = dataId
      if (text !== undefined) node.text = text
      nodes.push(node)
      currentParentId = id
    }
    for (const child of el.children) walk(child, depth + 1, currentParentId)
  }

  if (document.body) walk(document.body, 0, null)
  return {
    url: location.href,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    nodes,
  }
})()`
