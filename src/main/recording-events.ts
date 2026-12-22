// Self-contained DOM input-event capture script injected into the Stage WebContentsView while recording (P3.3).
// Reports clicks and keydowns enriched with element selectors over a per-session console prefix.
import { ANNOTATE_HOST_ID } from './annotate-overlay'

export function buildRecordingEventsScript(token: string): string {
  const tokenJson = JSON.stringify(token)
  const hostIdJson = JSON.stringify(ANNOTATE_HOST_ID)
  return `(() => {
  const TOKEN = ${tokenJson};
  const ANNOTATE_HOST_ID = ${hostIdJson};
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

  if (window.__harnessRecordCleanup) window.__harnessRecordCleanup();

  function emit(payload) {
    console.debug(TOKEN + JSON.stringify(payload));
  }

  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return el.tagName.toLowerCase() + '#' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id);
    const parts = [];
    let current = el;
    while (current && current.nodeType === 1 && current !== document.documentElement) {
      let part = current.tagName.toLowerCase();
      if (current.id) {
        parts.unshift(part + '#' + (window.CSS && CSS.escape ? CSS.escape(current.id) : current.id));
        break;
      }
      const classes = [...current.classList].filter(Boolean).slice(0, 2);
      if (classes.length) {
        part += '.' + classes.map((c) => (window.CSS && CSS.escape ? CSS.escape(c) : c)).join('.');
      }
      parts.unshift(part);
      if (current === document.body) break;
      const candidate = parts.join(' > ');
      try {
        if (document.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        break;
      }
      current = current.parentElement;
    }
    return parts.join(' > ');
  }

  function labelForElement(el) {
    if (!el || el.nodeType !== 1) return '';
    const aria = el.getAttribute && el.getAttribute('aria-label');
    const text = (aria || el.textContent || '').replace(/\\s+/g, ' ').trim();
    const shortText = text.length > 48 ? text.slice(0, 45) + '…' : text;
    if (el.id) return shortText ? shortText + ' (#' + el.id + ')' : '#' + el.id;
    return shortText || selectorFor(el);
  }

  function isInsideAnnotateHost(target) {
    return Boolean(target && target.closest && target.closest('#' + ANNOTATE_HOST_ID));
  }

  function onClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (target && isInsideAnnotateHost(target)) return;
    const selector = target ? selectorFor(target) : '';
    const label = target ? labelForElement(target) : 'click';
    emit({
      kind: 'click',
      label,
      ...(selector ? { selector } : {}),
      x: Math.round(event.clientX),
      y: Math.round(event.clientY),
      viewportWidth: window.innerWidth || 0,
      viewportHeight: window.innerHeight || 0,
    });
  }

  function onKeydown(event) {
    if (MODIFIERS.has(event.key)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && isInsideAnnotateHost(target)) return;
    const isPassword = target && target.tagName === 'INPUT' && target.type === 'password';
    const keyName = isPassword && event.key.length === 1 ? '•' : event.key;
    const combo = [
      event.ctrlKey ? 'Ctrl' : '',
      event.altKey ? 'Alt' : '',
      event.shiftKey && keyName.length > 1 ? 'Shift' : '',
      event.metaKey ? 'Meta' : '',
      keyName,
    ].filter(Boolean).join('+');
    const selector = target ? selectorFor(target) : '';
    const label = selector ? combo + ' on ' + selector : combo;
    emit({
      kind: 'key',
      label,
      ...(selector ? { selector } : {}),
      viewportWidth: window.innerWidth || 0,
      viewportHeight: window.innerHeight || 0,
    });
  }

  window.addEventListener('click', onClick, { capture: true, passive: true });
  window.addEventListener('keydown', onKeydown, { capture: true, passive: true });
  window.__harnessRecordCleanup = () => {
    window.removeEventListener('click', onClick, { capture: true });
    window.removeEventListener('keydown', onKeydown, { capture: true });
    delete window.__harnessRecordCleanup;
  };
})();`
}

export const REMOVE_RECORDING_EVENTS_SCRIPT =
  '(() => { if (window.__harnessRecordCleanup) window.__harnessRecordCleanup(); })()'
