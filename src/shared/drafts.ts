// What the user has written but not sent, per Agent Panel, and the chats a panel has moved on from.
// A parked chat keeps its panel id, so everything held under that id (draft, Annotations, attached logs,
// Frames, Recordings) comes back with it and never shows in another chat.
import type { AgentId, ImageAttachment } from './agent'
import type { Annotation } from './annotations'
import type { QueuedPrompt } from './prompt-queue'

export interface ComposerDraft {
  text: string
  images: readonly ImageAttachment[]
}

export interface ParkedChat {
  panelId: string
  agent: AgentId
  /** Null for a chat that never sent a prompt: only its draft leads back to it. */
  sessionId: string | null
  /** Prompts still pending when the user left; they wait for the next successful turn. */
  queue: readonly QueuedPrompt[]
}

export interface SavedDrafts {
  drafts: Record<string, ComposerDraft>
  parked: ParkedChat[]
}

const EMPTY_DRAFT: ComposerDraft = { text: '', images: [] }

/** Changes one panel's draft; an emptied draft is dropped. */
export function updateDraft(
  drafts: Record<string, ComposerDraft>,
  panelId: string,
  update: (draft: ComposerDraft) => ComposerDraft,
): Record<string, ComposerDraft> {
  const next = update(drafts[panelId] ?? EMPTY_DRAFT)
  if (next.text !== '' || next.images.length > 0) return { ...drafts, [panelId]: next }
  const { [panelId]: _emptied, ...rest } = drafts
  return rest
}

/** Parks the chat a panel is leaving. An unsent chat with nothing in it is forgotten. */
export function parkChat(parked: readonly ParkedChat[], chat: ParkedChat, hasContent: boolean): ParkedChat[] {
  const others = parked.filter((p) => p.panelId !== chat.panelId)
  return chat.sessionId !== null || hasContent ? [...others, chat] : others
}

/** Annotations whose pins belong on the Stage: a parked chat's pins are put away until it is opened again. */
export function stageAnnotations(annotations: Annotation[], parked: readonly ParkedChat[]): Annotation[] {
  if (parked.length === 0) return annotations
  const away = new Set(parked.map((chat) => chat.panelId))
  return annotations.filter((annotation) => !away.has(annotation.panelId))
}

/** How the Session picker names an unsent chat. */
export function draftLabel(draft: ComposerDraft | undefined, annotationCount: number): string {
  const line = draft?.text.trim().split('\n')[0]
  if (line) return line
  if (annotationCount > 0) return `${annotationCount} ${annotationCount === 1 ? 'annotation' : 'annotations'}`
  return 'Attachments'
}

export function normalizeSavedDrafts(raw: unknown): SavedDrafts {
  const data = (raw ?? {}) as { drafts?: Record<string, Partial<ComposerDraft> | null>; parked?: Partial<ParkedChat>[] }
  const drafts: SavedDrafts['drafts'] = {}
  for (const [panelId, draft] of Object.entries(data.drafts ?? {})) {
    if (typeof draft?.text !== 'string') continue
    drafts[panelId] = { text: draft.text, images: Array.isArray(draft.images) ? draft.images : [] }
  }
  const parked: ParkedChat[] = []
  for (const chat of Array.isArray(data.parked) ? data.parked : []) {
    if (!chat || typeof chat.panelId !== 'string' || !chat.agent) continue
    parked.push({
      panelId: chat.panelId,
      agent: chat.agent,
      sessionId: chat.sessionId ?? null,
      queue: Array.isArray(chat.queue) ? chat.queue : [],
    })
  }
  return { drafts, parked }
}
