// The Stage's detected URLs (P1.5): localhost URLs found in Agent output, listed newest first in the
// URL pill's dropdown and remembered per project.
import type { AgentId } from './agent'

/** One detected URL and where it came from. */
export interface StageUrlEntry {
  url: string
  agent: AgentId
  sessionId: string | null
  /** When it was last seen in Agent output (ms since the epoch). */
  detectedAt: number
  /** Shows the "new" dot until the user has seen it. */
  isNew: boolean
}

export interface StageUrls {
  /** What the Stage shows; null while it is empty. */
  current: string | null
  /** True when the user typed or picked `current`; auto-switching never overrides it. */
  pinned?: boolean
  /** Newest first. */
  entries: StageUrlEntry[]
}

const ANSI = /\u001b\[[\d;]*m/g
// A scheme, or a port when there is no scheme, so "the localhost docs" isn't a URL.
const LOCAL_URL =
  /(?<![\w.-])(?:(https?):\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(\d{1,5}))?([/?#][^\s'"`<>()[\]{}]*)?/gi

/** Every localhost URL in a piece of Agent output, normalized and listed once, in order. */
export function findLocalUrls(text: string): string[] {
  const urls = new Set<string>()
  for (const [, scheme, host = '', port, path = ''] of text.replace(ANSI, '').matchAll(LOCAL_URL)) {
    if (!scheme && !port) continue
    // A server listening on every interface is reached through localhost.
    const reachable = /^(0\.0\.0\.0|\[::1?\])$/.test(host) ? 'localhost' : host
    const trimmed = path.replace(/[.,;:!?]+$/, '')
    try {
      urls.add(new URL(`${scheme ?? 'http'}://${reachable}${port ? `:${port}` : ''}${trimmed}`).href)
    } catch {
      // An out-of-range port, say; not a URL after all.
    }
  }
  return [...urls]
}

/**
 * Records a URL an Agent printed. It loads (`load`) only into an empty Stage; otherwise it waits in the
 * dropdown with a "new" dot, and never switches what the Stage shows.
 */
export function recordDetectedUrl(
  urls: StageUrls,
  url: string,
  source: { agent: AgentId; sessionId: string | null },
  now: number,
): { urls: StageUrls; load: boolean } {
  const load = urls.current === null
  const known = urls.entries.find((entry) => entry.url === url)
  const { agent, sessionId } = source
  const entry: StageUrlEntry = { url, agent, sessionId, detectedAt: now, isNew: load ? false : (known?.isNew ?? true) }
  const entries = [entry, ...urls.entries.filter((other) => other.url !== url)]
  return { urls: { current: load ? url : urls.current, pinned: load ? false : urls.pinned, entries }, load }
}

/** Whether a newly detected live URL should replace an auto-loaded URL that is no longer serving. */
export function shouldAutoSwitch(urls: StageUrls, currentServing: boolean, nextServing: boolean): boolean {
  return urls.current !== null && !urls.pinned && !currentServing && nextServing
}

/** Shows a URL on the Stage and clears its dot. Pass `pinned = false` for automatic switches. */
export function selectStageUrl(urls: StageUrls, url: string, pinned = true): StageUrls {
  return {
    current: url,
    pinned,
    entries: urls.entries.map((entry) => (entry.url === url ? { ...entry, isNew: false } : entry)),
  }
}

/** The user has looked at the dropdown. */
export function markAllSeen(urls: StageUrls): StageUrls {
  return { ...urls, entries: urls.entries.map((entry) => ({ ...entry, isNew: false })) }
}
