// The typed contract on the MessagePort between a renderer and the Agent host (ADR 0002),
// plus the small API the preload exposes to the renderer. Main only brokers the port.
import type { AgentEvent, AgentId, PermissionDecision } from './agent'
import type { LoggedEvent } from './event-log'
import type { StageUrlEntry } from './stage-urls'

export type RendererToHost =
  | { type: 'open-panel'; panelId: string; agent: AgentId; cwd: string; sessionId?: string }
  | { type: 'start-turn'; panelId: string; prompt: string }
  | { type: 'respond-permission'; panelId: string; requestId: string; decision: PermissionDecision }
  | { type: 'close-panel'; panelId: string }

export type HostToRenderer =
  | { type: 'agent-event'; panelId: string; event: AgentEvent }
  | { type: 'session-replay'; panelId: string; events: LoggedEvent[] }

/** Posted to the renderer's main world with the Agent host port attached. */
export const AGENT_PORT_MESSAGE = 'harness:agent-port'

/** ipcMain / ipcRenderer channels behind HarnessApi. */
export const IPC = {
  pickProject: 'project:pick',
  stageLoad: 'stage:load',
  stageBounds: 'stage:bounds',
  stageIsServing: 'stage:is-serving',
  stagePause: 'stage:pause',
  stageResume: 'stage:resume',
  loadStageUrls: 'project:load-stage-urls',
  saveStageUrls: 'project:save-stage-urls',
} as const

export interface StageBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Exposed on `window.harness` by the preload. */
export interface HarnessApi {
  /** Shows the folder dialog; null when cancelled. */
  pickProjectFolder(): Promise<string | null>
  stage: {
    /** Loads a Target App URL into the Stage; returns the URL actually loaded. */
    load(url: string): Promise<string>
    setBounds(bounds: StageBounds): void
    /** For each URL, whether a server still answers there. */
    isServing(urls: string[]): Promise<boolean[]>
    /**
     * Hides the native Stage view so HTML (a dropdown) can show where it was; returns a still of the page
     * to show in its place, or null while the Stage is empty.
     */
    pause(): Promise<string | null>
    resume(): void
  }
  project: {
    /** The detected Stage URLs this project folder remembers. */
    loadStageUrls(folder: string): Promise<StageUrlEntry[]>
    saveStageUrls(folder: string, urls: StageUrlEntry[]): Promise<void>
  }
}
