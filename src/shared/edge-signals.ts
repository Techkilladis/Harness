// Pure helpers for the Agent Panel's edge signals (P1.17): the "untested version" badge, overlap badges and
// usage-limit notices.
import type { AgentId, UsageLevel } from './agent'

/**
 * The CLI versions Harness was tested with: the ones its recorded transcripts were made with. Any other version
 * still runs (nothing is pinned) but its panel shows an "untested version" badge. Re-record, then add it here.
 */
export const TESTED_VERSIONS: Record<AgentId, readonly string[]> = {
  claude: ['2.1.300'],
  codex: ['0.172.0'],
  antigravity: ['1.6.1'],
}

export const isUntestedVersion = (agent: AgentId, version: string | null): boolean =>
  version === null || !TESTED_VERSIONS[agent].includes(version)

export interface OverlapPanel {
  id: string
  /** The panel's turn diffs: the files each changed, and whether the user has opened it yet. */
  diffs: readonly { files: readonly string[]; reviewed: boolean }[]
}

/** Another panel whose unreviewed changes touch the same files. */
export interface Overlap {
  panelId: string
  files: string[]
}

/** A changed file as project-relative with forward slashes: Agents name files absolute or relative, with either slash. */
export function relativePath(path: string, project: string): string {
  const file = path.replaceAll('\\', '/')
  const root = project.replaceAll('\\', '/').replace(/\/$/, '')
  return root && file.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? file.slice(root.length + 1) : file
}

/**
 * For each panel whose unreviewed changes share files with another panel's unreviewed changes, which panels
 * and which files (as that panel names them, relative to `project`). Windows paths match regardless of case.
 * Panels with no overlap are left out.
 */
export function findOverlaps(panels: readonly OverlapPanel[], project = ''): Record<string, Overlap[]> {
  const unreviewed = panels.map((panel) => {
    const files = panel.diffs.flatMap((diff) => (diff.reviewed ? [] : diff.files.map((file) => relativePath(file, project))))
    return { id: panel.id, files: new Map(files.map((file) => [file.toLowerCase(), file])) }
  })
  const overlaps: Record<string, Overlap[]> = {}
  for (const panel of unreviewed) {
    for (const other of unreviewed) {
      if (other === panel) continue
      const files = [...panel.files].flatMap(([key, file]) => (other.files.has(key) ? [file] : [])).sort()
      if (files.length > 0) (overlaps[panel.id] ??= []).push({ panelId: other.id, files })
    }
  }
  return overlaps
}

/** The inline notice (and Tray card text) for an Agent nearing or at its usage limit. */
export function usageNotice(
  agentName: string,
  level: Exclude<UsageLevel, 'ok'>,
  resetsAt: number | undefined,
  formatTime: (ms: number) => string,
): string {
  const state = level === 'near' ? 'is nearing' : 'has hit'
  const reset = resetsAt ? ` It resets at ${formatTime(resetsAt)}.` : ''
  return `${agentName} ${state} its usage limit.${reset}`
}
