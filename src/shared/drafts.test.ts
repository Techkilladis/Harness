import { describe, expect, it } from 'vitest'
import type { Annotation } from './annotations'
import { draftLabel, normalizeSavedDrafts, parkChat, stageAnnotations, updateDraft, type ParkedChat } from './drafts'

const chat = (panelId: string, sessionId: string | null = null): ParkedChat => ({ panelId, agent: 'claude', sessionId, queue: [] })

describe('drafts', () => {
  it('keeps each panel its own draft and drops an emptied one', () => {
    const one = updateDraft({}, 'panel-1', (d) => ({ ...d, text: 'hello' }))
    const two = updateDraft(one, 'panel-2', (d) => ({ ...d, text: 'other' }))
    expect(two['panel-1']?.text).toBe('hello')
    expect(updateDraft(two, 'panel-1', (d) => ({ ...d, text: '' }))).toEqual({ 'panel-2': { text: 'other', images: [] } })
  })

  it('parks Sessions and unsent chats with content, and forgets empty new chats', () => {
    expect(parkChat([], chat('panel-1'), false)).toEqual([])
    expect(parkChat([], chat('panel-1'), true)).toEqual([chat('panel-1')])
    expect(parkChat([chat('panel-1')], chat('panel-2', 's2'), false)).toEqual([chat('panel-1'), chat('panel-2', 's2')])
  })

  it("puts a parked chat's pins away", () => {
    const pins = [{ id: 1, panelId: 'panel-1' }, { id: 2, panelId: 'panel-2' }] as Annotation[]
    expect(stageAnnotations(pins, [chat('panel-1', 's1')]).map((a) => a.id)).toEqual([2])
  })

  it('labels an unsent chat by its first line, else by what is attached', () => {
    expect(draftLabel({ text: '\nFix login\nplease', images: [] }, 2)).toBe('Fix login')
    expect(draftLabel(undefined, 2)).toBe('2 annotations')
    expect(draftLabel(undefined, 0)).toBe('Attachments')
  })

  it('reads back damaged or missing saved drafts as empty', () => {
    expect(normalizeSavedDrafts(null)).toEqual({ drafts: {}, parked: [] })
    expect(normalizeSavedDrafts({ drafts: { a: null, b: { text: 'x' } }, parked: [{}, { panelId: 'p', agent: 'codex' }] })).toEqual({
      drafts: { b: { text: 'x', images: [] } },
      parked: [{ panelId: 'p', agent: 'codex', sessionId: null, queue: [] }],
    })
  })
})
