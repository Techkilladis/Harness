// Self-contained live Shadow DOM overlay injected into the Stage WebContentsView during Annotate mode.
// Uses a per-session console prefix so main receives events without modifying the Target App's JS globals.
import {
  DEFAULT_FALLBACK_REGION_SIZE,
  fallbackRegionAround,
  formatPointLabel,
  formatRegionLabel,
  normalizeRect,
  reconcilePinAttachment,
  rectContains,
  trimOuterHtml,
  type OverlayPin,
} from '../shared/annotations'
import { PAINTS_FUNCTIONS } from './snapshot-tree'

export const ANNOTATE_HOST_ID = '__harness-annotate-host'

/** Builds the script that mounts (or replaces) the live Annotate overlay inside the Stage page. */
export function buildAnnotateOverlayScript(token: string, initialPins: readonly OverlayPin[]): string {
  const tokenJson = JSON.stringify(token)
  const pinsJson = JSON.stringify(initialPins)
  const hostIdJson = JSON.stringify(ANNOTATE_HOST_ID)
  return `(() => {
  const HOST_ID = ${hostIdJson};
  const TOKEN = ${tokenJson};
  const SKIP = new Set(['HTML', 'BODY', 'SCRIPT', 'STYLE', 'META', 'LINK', 'NOSCRIPT', 'TITLE', 'HEAD']);
  const DRAG_THRESHOLD = 8;
  const DEFAULT_FALLBACK_REGION_SIZE = ${DEFAULT_FALLBACK_REGION_SIZE};
  const STYLE_PROPS = [
    'display',
    'position',
    'width',
    'height',
    'color',
    'backgroundColor',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'padding',
    'margin',
    'borderRadius',
  ];

  if (window.__harnessAnnotateCleanup) window.__harnessAnnotateCleanup();

  ${PAINTS_FUNCTIONS}
  ${trimOuterHtml.toString()}
  ${normalizeRect.toString()}
  ${rectContains.toString()}
  ${fallbackRegionAround.toString()}
  ${formatRegionLabel.toString()}
  ${formatPointLabel.toString()}
  ${reconcilePinAttachment.toString()}

  function emit(payload) {
    console.debug(TOKEN + JSON.stringify(payload));
  }

  function partFor(el) {
    const tag = el.tagName.toLowerCase();
    if (el.id) return tag + '#' + CSS.escape(el.id);
    let part = tag;
    const classes = [...el.classList].filter(Boolean).slice(0, 2);
    if (classes.length) part += '.' + classes.map((c) => CSS.escape(c)).join('.');
    const parent = el.parentElement;
    if (parent) {
      const sameTag = [...parent.children].filter((child) => child !== host && child.tagName === el.tagName);
      if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(el) + 1) + ')';
    }
    return part;
  }

  function selectorFor(el) {
    if (el.id) return el.tagName.toLowerCase() + '#' + CSS.escape(el.id);
    const parts = [];
    let current = el;
    while (current && current.nodeType === 1 && current !== document.documentElement) {
      parts.unshift(partFor(current));
      if (current.id || current === document.body) break;
      const candidate = parts.join(' > ');
      if (document.querySelectorAll(candidate).length === 1) return candidate;
      current = current.parentElement;
    }
    return parts.join(' > ');
  }

  function roundRect(rect) {
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  }

  function getComputedStyleSnapshot(el) {
    const style = window.getComputedStyle(el);
    const out = {};
    for (const prop of STYLE_PROPS) {
      const value = style[prop];
      if (value) out[prop] = value;
    }
    return out;
  }

  function findReactFiber(el) {
    let cursor = el;
    while (cursor) {
      const key = Object.keys(cursor).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
      if (key) return cursor[key];
      cursor = cursor.parentElement;
    }
    return null;
  }

  function getReactComponentPath(el) {
    let fiber = findReactFiber(el);
    const names = [];
    while (fiber) {
      const type = fiber.type;
      let name = null;
      if (typeof type === 'function') name = type.displayName || type.name || null;
      else if (type && typeof type === 'object') {
        name = type.displayName || type.render?.displayName || type.render?.name || type.type?.displayName || type.type?.name || null;
      }
      if (name) names.push(name);
      fiber = fiber.return;
    }
    names.reverse();
    return names;
  }

  function getReactSource(el) {
    let fiber = findReactFiber(el);
    const stacks = [];
    let stackChars = 0;
    while (fiber) {
      const src = fiber._debugSource;
      if (src && typeof src.fileName === 'string' && typeof src.lineNumber === 'number' && src.lineNumber > 0) {
        return {
          debugSource: {
            fileName: src.fileName,
            lineNumber: src.lineNumber,
          },
        };
      }
      const stack = fiber._debugStack && typeof fiber._debugStack.stack === 'string' ? fiber._debugStack.stack : null;
      if (stack && stackChars < 4000) {
        stacks.push(stack);
        stackChars += stack.length;
      }
      fiber = fiber.return;
    }
    return stacks.length > 0 ? { debugStack: stacks.join('\\n').slice(0, 4000) } : null;
  }

  function elementInfo(el) {
    const reactPath = getReactComponentPath(el);
    const info = {
      kind: 'element',
      selector: selectorFor(el),
      outerHtml: trimOuterHtml(el.contains(host) ? el.outerHTML.replace(host.outerHTML, '') : el.outerHTML),
      rect: roundRect(el.getBoundingClientRect()),
      computedStyles: getComputedStyleSnapshot(el),
      url: location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
    if (reactPath.length > 0) info.reactPath = reactPath;
    return info;
  }

  function elementsInsideRect(rect) {
    const contained = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node) {
      if (node !== host && !host.contains(node) && !SKIP.has(node.tagName)) {
        const r = node.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && rectContains(rect, r) && isShowing(node, r)) {
          contained.push(node);
        }
      }
      node = walker.nextNode();
    }
    const topLevel = contained.filter((el) => !contained.some((other) => other !== el && other.contains(el)));
    return topLevel.slice(0, 12).map((el) => selectorFor(el));
  }

  /** False when something else covers the middle of the element, such as a popup in front of it. */
  function isShowing(el, r) {
    const hit = pickElement(r.x + r.width / 2, r.y + r.height / 2);
    return !hit || hit.contains(el) || el.contains(hit);
  }

  function walkUpElement(base, steps) {
    let current = base;
    for (let i = 0; i < steps; i++) {
      if (!current || !current.parentElement || current === document.body || current === document.documentElement) break;
      current = current.parentElement;
    }
    return current;
  }

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none !important;';
  host.popover = 'manual';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = \`
    :host { all: initial; }
    .layer { position: fixed; inset: 0; pointer-events: none; font-family: system-ui, -apple-system, sans-serif; }
    .highlight {
      position: fixed;
      display: none;
      box-sizing: border-box;
      border: 1.5px solid #2563eb;
      background: rgba(37, 99, 235, 0.14);
      border-radius: 3px;
      pointer-events: none;
    }
    .highlight[data-selected="true"] {
      border-color: #1d4ed8;
      background: rgba(37, 99, 235, 0.22);
    }
    .highlight[data-kind="region"] {
      border-style: dashed;
      border-color: #f85149;
      background: rgba(248, 81, 73, 0.12);
    }
    .highlight[data-kind="point"] {
      width: 12px !important;
      height: 12px !important;
      border-radius: 999px;
      border-color: #f85149;
      background: rgba(248, 81, 73, 0.35);
      transform: translate(-50%, -50%);
    }
    .pin {
      position: fixed;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      padding: 0 5px;
      border-radius: 999px;
      background: #18181b;
      color: #fff;
      font-size: 11px;
      font-weight: 600;
      line-height: 1;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.32);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }
    .pin[data-kind="point"] {
      border: 1.5px solid #f85149;
    }
    .pin[data-kind="region"] {
      border: 1.5px solid #60a5fa;
    }
    .pin[data-status="sent"] {
      background: #2563eb;
      color: #fff;
    }
    .pin[data-detached="true"] {
      background: #92400e;
      color: #fef3c7;
      border: 1.5px dashed #fbbf24;
      opacity: 0.92;
    }
    .popover {
      position: fixed;
      display: none;
      flex-direction: column;
      gap: 8px;
      width: 268px;
      padding: 10px;
      border-radius: 10px;
      background: #18181b;
      color: #f4f4f5;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
      pointer-events: auto;
      box-sizing: border-box;
    }
    .target {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px;
      color: #a1a1aa;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    input {
      width: 100%;
      box-sizing: border-box;
      padding: 6px 8px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: #09090b;
      color: #f4f4f5;
      font-size: 12.5px;
      outline: none;
    }
    input:focus { border-color: #60a5fa; }
    .actions { display: flex; justify-content: flex-end; gap: 6px; }
    button {
      padding: 4px 10px;
      border-radius: 999px;
      border: 0;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
    }
    button.cancel { background: transparent; color: #d4d4d8; }
    button.cancel:hover { background: rgba(255, 255, 255, 0.1); }
    button.add { background: #f4f4f5; color: #09090b; }
    button.add:disabled { opacity: 0.45; cursor: default; }
  \`;

  const layer = document.createElement('div');
  layer.className = 'layer';
  const highlight = document.createElement('div');
  highlight.className = 'highlight';
  const pinsLayer = document.createElement('div');
  const popover = document.createElement('form');
  popover.className = 'popover';
  const targetLabel = document.createElement('div');
  targetLabel.className = 'target';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Describe what should change…';
  input.setAttribute('aria-label', 'Annotation comment');
  const actions = document.createElement('div');
  actions.className = 'actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'cancel';
  cancelBtn.textContent = 'Cancel';
  const addBtn = document.createElement('button');
  addBtn.type = 'submit';
  addBtn.className = 'add';
  addBtn.textContent = 'Add';
  addBtn.disabled = true;
  actions.append(cancelBtn, addBtn);
  popover.append(targetLabel, input, actions);
  layer.append(highlight, pinsLayer, popover);
  shadow.append(style, layer);

  // Modal dialogs and popovers paint above every z-index, and a modal makes everything outside it unusable. So the
  // overlay is a popover itself, and lives inside whichever of those is in front.
  let openLayers = [];

  function placeHost() {
    const open = [...document.querySelectorAll(':modal, :popover-open')].filter((el) => el !== host);
    const added = open.filter((el) => !openLayers.includes(el));
    openLayers = [...openLayers.filter((el) => open.includes(el)), ...added];
    // A fullscreen element also matches :modal, but leaves the rest usable and may not take children (a video).
    const dialogs = openLayers.filter((el) => !el.matches(':fullscreen'));
    const modal = dialogs.findLast((el) => el.matches(':modal'));
    const parent = dialogs.findLast((el) => !modal || modal.contains(el)) || document.documentElement;
    if (host.parentNode === parent && added.length === 0 && host.matches(':popover-open')) return;
    const typing = shadow.activeElement === input;
    if (host.parentNode !== parent) parent.appendChild(host);
    else if (host.matches(':popover-open')) host.hidePopover();
    host.showPopover();
    if (typing) input.focus();
  }

  // Elements that let the mouse through can still be picked, so the page's own pointer-events are set aside.
  const hitTestSheet = new CSSStyleSheet();
  hitTestSheet.replaceSync('*:not(#' + HOST_ID + ') { pointer-events: auto !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, hitTestSheet];

  let surfaces = new WeakMap();
  const layerObserver = new MutationObserver((records) => {
    surfaces = new WeakMap();
    if (records.some((record) => record.attributeName !== 'class' && record.attributeName !== 'style')) placeHost();
  });
  layerObserver.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['open', 'popover', 'class', 'style'],
  });
  placeHost();

  let pins = ${pinsJson};
  let baseHoveredEl = null;
  let hoveredEl = null;
  let walkDepth = 0;
  let selectedEl = null;
  let selectedInfo = null;
  let dragStart = null;
  let dragging = false;
  let suppressClick = false;
  let rafId = 0;
  let lastDetachedKey = '';

  function surfaceOf(el) {
    let surface = surfaces.get(el);
    if (!surface) {
      hitTestSheet.disabled = true;
      const style = getComputedStyle(el);
      const solid = paints(el, style);
      surface = isGhost(el, style, solid) ? 'ghost' : solid ? 'solid' : 'clear';
      hitTestSheet.disabled = false;
      surfaces.set(el, surface);
    }
    return surface;
  }

  // What the user sees at the point, as resolveTarget does for a frozen tree.
  function pickElement(x, y) {
    const inFront = [];
    for (const el of document.elementsFromPoint(x, y)) {
      if (el === host || SKIP.has(el.tagName)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const surface = surfaceOf(el);
      if (surface === 'ghost') continue;
      if (surface === 'solid') return inFront.find((clear) => el.contains(clear)) || el;
      inFront.push(el);
    }
    return inFront[0] || null;
  }

  function showRectHighlight(rect, kind, isSelected) {
    if (!rect) {
      highlight.style.display = 'none';
      return;
    }
    highlight.style.display = 'block';
    highlight.style.left = rect.x + 'px';
    highlight.style.top = rect.y + 'px';
    highlight.style.width = Math.max(0, rect.width) + 'px';
    highlight.style.height = Math.max(0, rect.height) + 'px';
    highlight.dataset.kind = kind || 'element';
    highlight.dataset.selected = isSelected ? 'true' : 'false';
  }

  function showHighlight(el, isSelected) {
    if (!el || !el.isConnected) {
      highlight.style.display = 'none';
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      highlight.style.display = 'none';
      return;
    }
    showRectHighlight(r, 'element', isSelected);
  }

  function positionPopover(rect) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.min(Math.max(8, rect.x), Math.max(8, vw - 280));
    const top = rect.y + rect.height + 120 < vh ? rect.y + rect.height + 8 : Math.max(8, rect.y - 108);
    popover.style.left = left + 'px';
    popover.style.top = top + 'px';
  }

  function renderPins() {
    pinsLayer.innerHTML = '';
    const href = location.href;
    const detachedIds = [];
    for (const pin of pins) {
      if (pin.url !== href) continue;
      let foundRect = null;
      if (!pin.kind || pin.kind === 'element') {
        try {
          const el = document.querySelector(pin.selector);
          if (el) foundRect = el.getBoundingClientRect();
        } catch {
          // Treat invalid selectors as Detached at the pin's last position.
        }
      }
      const { x, y, detached } = reconcilePinAttachment(pin, foundRect);
      if (detached) detachedIds.push(pin.id);
      const badge = document.createElement('span');
      badge.className = 'pin';
      badge.dataset.kind = pin.kind || 'element';
      badge.dataset.status = pin.status || 'unsent';
      badge.dataset.detached = detached ? 'true' : 'false';
      badge.textContent = String(pin.id);
      badge.title = detached ? pin.comment + ' (Detached)' : pin.comment;
      badge.style.left = x + 'px';
      badge.style.top = y + 'px';
      pinsLayer.appendChild(badge);
    }
    const key = href + '|' + detachedIds.join(',');
    if (key !== lastDetachedKey) {
      lastDetachedKey = key;
      emit({ type: 'detached', url: href, ids: detachedIds });
    }
  }

  function openPopover(info, el) {
    selectedEl = el;
    selectedInfo = info;
    if (el) {
      hoveredEl = el;
      showHighlight(el, true);
    } else {
      showRectHighlight(info.rect, info.kind, true);
    }
    targetLabel.textContent = info.selector;
    targetLabel.title = info.selector;
    positionPopover(info.rect);
    input.value = '';
    addBtn.disabled = true;
    popover.style.display = 'flex';
    emit({ type: 'popover', open: true });
    requestAnimationFrame(() => input.focus());
  }

  function closePopover() {
    if (!selectedInfo) return;
    selectedEl = null;
    selectedInfo = null;
    input.value = '';
    addBtn.disabled = true;
    popover.style.display = 'none';
    showHighlight(hoveredEl, false);
    emit({ type: 'popover', open: false });
  }

  function scheduleSync() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderPins();
      if (selectedInfo) {
        if (selectedEl) {
          if (!selectedEl.isConnected) {
            closePopover();
          } else {
            showHighlight(selectedEl, true);
            positionPopover(selectedEl.getBoundingClientRect());
          }
        } else {
          showRectHighlight(selectedInfo.rect, selectedInfo.kind, true);
          positionPopover(selectedInfo.rect);
        }
      } else if (hoveredEl) {
        showHighlight(hoveredEl, false);
      }
    });
  }

  function onPointerDown(e) {
    suppressClick = false;
    if (e.composedPath().includes(popover) || selectedInfo || e.button !== 0 || e.altKey) return;
    dragStart = { x: e.clientX, y: e.clientY };
    dragging = false;
  }

  function onPointerMove(e) {
    if (dragStart) {
      const dist = Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y);
      if (dragging || dist >= DRAG_THRESHOLD) {
        dragging = true;
        showRectHighlight(normalizeRect(dragStart, { x: e.clientX, y: e.clientY }), 'region', true);
        return;
      }
    }
    if (selectedInfo) return;
    const deepest = pickElement(e.clientX, e.clientY);
    if (deepest !== baseHoveredEl) {
      baseHoveredEl = deepest;
      walkDepth = 0;
    }
    hoveredEl = baseHoveredEl ? walkUpElement(baseHoveredEl, walkDepth) : null;
    showHighlight(hoveredEl, false);
  }

  function onPointerUp(e) {
    if (!dragStart) return;
    const start = dragStart;
    const wasDragging = dragging;
    dragStart = null;
    dragging = false;
    if (!wasDragging) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClick = true;
    const rect = normalizeRect(start, { x: e.clientX, y: e.clientY });
    const elements = elementsInsideRect(rect);
    openPopover(
      {
        kind: 'region',
        selector: formatRegionLabel(rect),
        rect,
        elements,
        url: location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
      null,
    );
  }

  function cancelDrag() {
    if (!dragStart) return;
    dragStart = null;
    dragging = false;
    if (!selectedInfo) showHighlight(hoveredEl, false);
  }

  function onPointerLeave() {
    if (selectedInfo || dragStart) return;
    baseHoveredEl = null;
    hoveredEl = null;
    highlight.style.display = 'none';
  }

  function onWheel(e) {
    if (!e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    const base = baseHoveredEl || hoveredEl;
    if (!base) return;
    if (e.deltaY < 0) {
      const candidate = walkUpElement(base, walkDepth + 1);
      if (candidate !== walkUpElement(base, walkDepth)) walkDepth++;
    } else if (e.deltaY > 0 && walkDepth > 0) {
      walkDepth--;
    }
    const target = walkUpElement(base, walkDepth);
    hoveredEl = target;
    if (selectedEl && selectedInfo && selectedInfo.kind === 'element') {
      selectedEl = target;
      selectedInfo = elementInfo(target);
      showHighlight(target, true);
      targetLabel.textContent = selectedInfo.selector;
      targetLabel.title = selectedInfo.selector;
      positionPopover(selectedInfo.rect);
    } else if (!selectedInfo) {
      showHighlight(target, false);
    }
  }

  function onClick(e) {
    e.stopPropagation();
    const path = e.composedPath();
    if (path.includes(popover)) {
      if (path.includes(cancelBtn)) closePopover();
      return;
    }
    e.preventDefault();
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (selectedInfo) return;
    if (e.altKey) {
      const hintEl = pickElement(e.clientX, e.clientY);
      const x = Math.round(e.clientX);
      const y = Math.round(e.clientY);
      const info = {
        kind: 'point',
        selector: formatPointLabel({ x, y }),
        rect: { x, y, width: 0, height: 0 },
        url: location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
      if (hintEl) info.hintSelector = selectorFor(hintEl);
      openPopover(info, null);
      return;
    }
    // A popup may have opened under a resting mouse since the last move.
    const picked = pickElement(e.clientX, e.clientY);
    const el = picked === baseHoveredEl ? hoveredEl : picked;
    if (!el) {
      const rect = fallbackRegionAround(
        { x: e.clientX, y: e.clientY },
        { width: window.innerWidth, height: window.innerHeight },
      );
      openPopover(
        {
          kind: 'region',
          selector: formatRegionLabel(rect),
          rect,
          elements: [],
          url: location.href,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        },
        null,
      );
      return;
    }
    openPopover(elementInfo(el), el);
  }

  // The page must not react to annotating: menus and dialogs close on a press or focus outside them, and trap focus.
  const PRESS_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'];
  const HOVER_EVENTS = ['pointermove', 'mousemove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave'];
  const FOCUS_EVENTS = ['focus', 'blur', 'focusin', 'focusout'];
  const TYPING_EVENTS = ['keydown', 'keypress', 'keyup', 'beforeinput', 'input'];

  function shieldPress(e) {
    e.stopPropagation();
    if (e.type === 'mousedown' && !e.composedPath().includes(popover)) e.preventDefault();
  }

  function shieldHover(e) {
    if (selectedInfo) e.stopPropagation();
  }

  function shieldFocus(e) {
    if (e.target === host || e.relatedTarget === host) e.stopPropagation();
  }

  function shieldTyping(e) {
    if (e.target !== host) return;
    e.stopPropagation();
    if (e.type === 'input') addBtn.disabled = !input.value.trim();
  }

  const shields = [
    [PRESS_EVENTS, shieldPress],
    [HOVER_EVENTS, shieldHover],
    [FOCUS_EVENTS, shieldFocus],
    [TYPING_EVENTS, shieldTyping],
  ];

  function onKeyDown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (selectedInfo) closePopover();
    else emit({ type: 'exit' });
  }

  popover.addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const comment = input.value.trim();
    if (!selectedInfo || !comment) return;
    const rawSource = selectedEl ? getReactSource(selectedEl) : null;
    const payload = { ...selectedInfo, comment };
    closePopover();
    emit(rawSource ? { type: 'submit', annotation: payload, rawSource } : { type: 'submit', annotation: payload });
  });

  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  document.addEventListener('pointercancel', cancelDrag, true);
  document.addEventListener('pointerleave', onPointerLeave, true);
  window.addEventListener('click', onClick, true);
  for (const [types, shield] of shields) for (const type of types) window.addEventListener(type, shield, true);
  document.addEventListener('toggle', placeHost, true);
  document.addEventListener('close', placeHost, true);
  document.addEventListener('fullscreenchange', placeHost);
  window.addEventListener('wheel', onWheel, { capture: true, passive: false });
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', cancelDrag);
  window.addEventListener('scroll', scheduleSync, true);
  window.addEventListener('resize', scheduleSync, true);

  window.__harnessAnnotateSetPins = (nextPins) => {
    pins = Array.isArray(nextPins) ? nextPins : [];
    renderPins();
  };
  window.__harnessAnnotateSetVisible = (visible) => {
    layer.style.visibility = visible ? 'visible' : 'hidden';
  };
  window.__harnessAnnotateCleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('pointercancel', cancelDrag, true);
    document.removeEventListener('pointerleave', onPointerLeave, true);
    window.removeEventListener('click', onClick, true);
    for (const [types, shield] of shields) for (const type of types) window.removeEventListener(type, shield, true);
    document.removeEventListener('toggle', placeHost, true);
    document.removeEventListener('close', placeHost, true);
    document.removeEventListener('fullscreenchange', placeHost);
    layerObserver.disconnect();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== hitTestSheet);
    window.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', cancelDrag);
    window.removeEventListener('scroll', scheduleSync, true);
    window.removeEventListener('resize', scheduleSync, true);
    host.remove();
    delete window.__harnessAnnotateSetPins;
    delete window.__harnessAnnotateSetVisible;
    delete window.__harnessAnnotateCleanup;
  };

  renderPins();
  return true;
})()`
}

export const REMOVE_ANNOTATE_OVERLAY_SCRIPT = `(() => {
  if (window.__harnessAnnotateCleanup) window.__harnessAnnotateCleanup();
  else document.getElementById(${JSON.stringify(ANNOTATE_HOST_ID)})?.remove();
})()`

export function buildUpdateAnnotatePinsScript(pins: readonly OverlayPin[]): string {
  return `window.__harnessAnnotateSetPins?.(${JSON.stringify(pins)})`
}

export function buildSetAnnotateVisibleScript(visible: boolean): string {
  return `window.__harnessAnnotateSetVisible?.(${visible ? 'true' : 'false'})`
}
