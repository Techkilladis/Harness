// In-app updates (SPEC "Packaging and updates"): what the update card shows, shared by main and the renderer.

/** `updated` is shown once, on the first launch after an update. */
export type UpdatePhase = 'available' | 'downloading' | 'failed' | 'ready' | 'updated'

export interface UpdateView {
  phase: UpdatePhase
  version: string
  /** Markdown listing what changed since the installed version. */
  notes: string
  /** Download progress, 0–100. */
  percent: number
}

/** The answer to Settings → Updates → Check for updates. `unsupported`: not an installed build. */
export type UpdateCheckResult = 'up-to-date' | 'available' | 'failed' | 'unsupported'

export type UpdateAction = 'install' | 'later' | 'hide' | 'restart'

/** What can hold the restart card back: an Agent mid-turn, or a Recording. */
export type UpdateBusySource = 'agents' | 'recording'

export type UpdateCorner = 'left' | 'right'

/** Whether release `a` is newer than `b`; both are plain X.Y.Z. */
export function isNewerVersion(a: string, b: string): boolean {
  const [left, right] = [a, b].map((v) => v.split('.').map((part) => Number.parseInt(part, 10) || 0)) as [number[], number[]]
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return false
}

/**
 * Release notes carry recent releases, newest first, each under a `## vX.Y.Z` heading. Keeps the ones the
 * installed copy doesn't have, so someone who skipped versions still sees everything that changed.
 */
export function notesSince(markdown: string, installed: string): string {
  const sections = markdown.split(/^(?=## v\d+\.\d+\.\d+\s*$)/m)
  const newer = sections.filter((section) => {
    const version = /^## v(\d+\.\d+\.\d+)/.exec(section)?.[1]
    return version !== undefined && isNewerVersion(version, installed)
  })
  // One release needs no heading: the card's title already names it.
  if (newer.length === 1) return newer[0]!.replace(/^## .*\r?\n/, '').trim()
  return newer.length > 0 ? newer.join('').trim() : markdown.trim()
}
