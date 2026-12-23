import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LoggedEvent } from '../shared/event-log'
import { openEventLog } from './event-log'

describe('EventLog (node:sqlite)', () => {
  let root: string
  const cwd = 'C:\\Work\\HarnessDemo'

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'harness-event-log-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('appends events and replays them identically after reopening', () => {
    const events: LoggedEvent[] = [
      { type: 'session-started', sessionId: 'sess-1' },
      { type: 'user-prompt', id: 'user-0', text: 'Create a file' },
      { type: 'turn-started' },
      { type: 'message-delta', messageId: 'm1', text: 'Sure, ' },
      { type: 'message-delta', messageId: 'm1', text: 'writing it.' },
      { type: 'message-completed', messageId: 'm1', text: 'Sure, writing it.' },
      {
        type: 'tool-call-started',
        toolCallId: 't1',
        toolName: 'Write',
        kind: 'edit',
        detail: 'hello.txt',
        input: { path: 'hello.txt' },
      },
      {
        type: 'permission-requested',
        requestId: 'r1',
        toolCallId: 't1',
        toolName: 'Write',
        detail: 'hello.txt',
        input: { path: 'hello.txt' },
      },
      { type: 'permission-resolved', requestId: 'r1', decision: 'approve' },
      { type: 'tool-call-completed', toolCallId: 't1', output: 'ok', isError: false },
      { type: 'turn-ended', outcome: 'success' },
    ]

    const first = openEventLog(root, cwd, 'sess-1')
    for (const event of events) first.append(event)
    first.close()

    const reopened = openEventLog(root, cwd, 'sess-1')
    expect(reopened.readAll()).toEqual(events)
    reopened.close()
  })

  it('returns an empty list for a new Session', () => {
    const log = openEventLog(root, cwd, 'brand-new')
    expect(log.readAll()).toEqual([])
    log.close()
  })

  it('shares the same project directory regardless of Windows path case or trailing slash', () => {
    const log = openEventLog(root, 'C:\\Work\\Demo\\', 'sess-case')
    log.append({ type: 'turn-started' })
    log.close()

    const reopened = openEventLog(root, 'c:/work/demo', 'sess-case')
    expect(reopened.readAll()).toEqual([{ type: 'turn-started' }])
    reopened.close()
  })

  it('is append-only: subsequent opens keep existing events and preserve order', () => {
    const first = openEventLog(root, cwd, 'sess-append')
    first.append({ type: 'turn-started' })
    first.close()

    const second = openEventLog(root, cwd, 'sess-append')
    second.append({ type: 'turn-ended', outcome: 'success' })
    expect(second.readAll()).toEqual([
      { type: 'turn-started' },
      { type: 'turn-ended', outcome: 'success' },
    ])
    second.close()
  })

  it('records and replays sent annotation-batch events with their Snapshots', () => {
    const batch: LoggedEvent = {
      type: 'annotation-batch',
      id: 'annotations-0',
      annotations: [
        {
          id: 1,
          kind: 'element',
          selector: 'button#save',
          outerHtml: '<button id="save">Save</button>',
          rect: { x: 10, y: 20, width: 80, height: 32 },
          url: 'http://127.0.0.1:4173/',
          viewport: { width: 960, height: 720 },
          timestamp: 1700000000000,
          comment: 'Make this button primary',
          snapshot: 'data:image/png;base64,AAAA',
        },
      ],
    }
    const first = openEventLog(root, cwd, 'sess-ann')
    first.append(batch)
    first.close()

    const reopened = openEventLog(root, cwd, 'sess-ann')
    expect(reopened.readAll()).toEqual([batch])
    reopened.close()
  })
})
