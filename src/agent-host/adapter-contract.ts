// The shared AgentAdapter contract suite: every adapter, driven by its own recorded transcripts, must
// behave the same way at the AgentEvent level. Each adapter's test file calls adapterContract() with
// adapters that replay its recordings.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentAdapter, AgentEvent, ImageAttachment, ModelOption, PermissionDecision, SessionSummary, SlashCommand } from '../shared/agent'
import type { LoggedEvent } from '../shared/event-log'
import { openEventLog } from './event-log'

export interface ContractRecordings {
  cwd: string
  /** The CLI version every recording was made with, as its handshake reports it. */
  version: string
  /** Two prompts, each answered with plain text and no tool calls. */
  twoTurnText: { adapter(): AgentAdapter; sessionId: string; replies: [string, string] }
  /** One tool call that asks for permission, approved. */
  approved(): AgentAdapter
  /** One tool call that asks for permission, denied; the turn carries on. */
  denied(): AgentAdapter
  /** Whether the Agent replies after a denial (Antigravity just ends the turn). Defaults to true. */
  answersAfterDenial?: boolean
  /** The same permission asked for twice, answered "approve for this session" the first time. */
  approvedForSession(): AgentAdapter
  /**
   * A long reply interrupted at its first text delta, then a second prompt answered with `nextReply`
   * (recorded with the scripts' --interrupt flag).
   */
  interrupted: { adapter(): AgentAdapter; nextReply: string }
  /**
   * The fixture image (test/fixtures/images/red-square.png) sent with IMAGE_PROMPT (recorded with the scripts'
   * --image flag). Replay throws unless the adapter sends exactly one image, as the recording did.
   */
  image(): AgentAdapter
  /**
   * The Agent spawns one Subagent (named `name`) to create a file; the Subagent asks for one permission, approved,
   * and then the Agent replies.
   */
  subagent: { adapter(): AgentAdapter; name: string }
  /**
   * A prompt sent while the CLI is signed out (recorded on an empty config folder). Optional: Antigravity's
   * sign-in can't be separated from the recording machine's.
   */
  signedOut?: () => AgentAdapter
  /**
   * The two-turn text recording with its usage reports edited to say the Agent is nearing (`near`) or has hit
   * (`hit`) its limit, which resets at `resetsAt` (ms since epoch). Optional: Antigravity's ACP reports no usage.
   */
  usageLimit?: { near(): AgentAdapter; hit(): AgentAdapter; resetsAt: number }
  /**
   * A prompt refused because the account is at its usage limit: the signed-out recording with its failure edited to
   * the CLI's usage-limit error (Claude `rate_limit`, Codex `usageLimitExceeded`). Optional: agy's is unknown.
   */
  refusedAtLimit?: () => AgentAdapter
  /** Adapter wired to recorded session list entries, out of order, to verify newest-first sorting and auto names. */
  listedSessions: { adapter(): AgentAdapter; expected: SessionSummary[] }
  /** Adapter wired to recorded model entries (and their effort levels). */
  listedModels: { adapter(): AgentAdapter; expected: ModelOption[] }
  /** Adapter wired to recorded slash commands and skills. */
  listedCommands: { adapter(): AgentAdapter; expected: SlashCommand[] }
}

/** The prompt the image recordings were made with. */
export const IMAGE_PROMPT = 'What colour is the shape in this image, and what shape is it? Answer in one short sentence.'

/** The fixture image every Agent describes in its image recording: a red square on white. */
export const fixtureImage = (): ImageAttachment => ({
  name: 'red-square.png',
  mimeType: 'image/png',
  data: readFileSync('test/fixtures/images/red-square.png').toString('base64'),
})

/** Reads events until the current turn ends, answering each permission request with `answer`. */
export async function untilTurnEnds(adapter: AgentAdapter, answer?: PermissionDecision): Promise<AgentEvent[]> {
  const seen: AgentEvent[] = []
  for await (const event of adapter.events) {
    seen.push(event)
    if (event.type === 'permission-requested' && answer) adapter.respondToPermission(event.requestId, answer)
    if (event.type === 'turn-ended') return seen
  }
  return seen
}

/** The one permission request of a turn, and the tool call it belongs to. */
function permissionFlow(events: AgentEvent[]) {
  const requests = events.filter((e) => e.type === 'permission-requested')
  expect(requests).toHaveLength(1)
  const request = requests[0]!
  const started = events.findIndex((e) => e.type === 'tool-call-started' && e.toolCallId === request.toolCallId)
  expect(started, 'the tool call starts before its permission request').toBeGreaterThan(-1)
  expect(started).toBeLessThan(events.indexOf(request))
  const resolved = events.find((e) => e.type === 'permission-resolved' && e.requestId === request.requestId)
  const completed = events.find((e) => e.type === 'tool-call-completed' && e.toolCallId === request.toolCallId)
  return { request, resolved, completed }
}

export function adapterContract(agent: string, recordings: ContractRecordings): void {
  const { cwd } = recordings

  describe(`${agent} AgentAdapter contract (recorded transcripts)`, () => {
    it('streams a reply as text deltas, then the completed message, then ends the turn', async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const events = await untilTurnEnds(adapter)

      const [reply] = recordings.twoTurnText.replies
      const kinds = events.map((e) => e.type).filter((t) => t !== 'session-started' && t !== 'capabilities' && t !== 'usage-limit')
      expect(kinds[0]).toBe('turn-started')
      expect(kinds.at(-2)).toBe('message-completed')
      expect(kinds.slice(1, -2).every((kind) => kind === 'message-delta')).toBe(true)
      expect(kinds.filter((kind) => kind === 'message-delta').length).toBeGreaterThan(1)
      const deltas = events.flatMap((e) => (e.type === 'message-delta' ? [e.text] : []))
      expect(deltas.join('')).toBe(reply)
      expect(events.at(-2)).toMatchObject({ type: 'message-completed', text: reply })
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('keeps one Session across turns, reporting its id once', async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const first = await untilTurnEnds(adapter)
      await adapter.startTurn('second')
      const second = await untilTurnEnds(adapter)

      const sessionIds = [...first, ...second].flatMap((e) => (e.type === 'session-started' ? [e.sessionId] : []))
      expect(sessionIds).toEqual([recordings.twoTurnText.sessionId])
      expect(second).toContainEqual(expect.objectContaining({ type: 'message-completed', text: recordings.twoTurnText.replies[1] }))
      expect(second.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('asks before running a tool, and runs it once approved', async () => {
      const adapter = recordings.approved()
      await adapter.startSession({ cwd })
      await adapter.startTurn('do it')
      const events = await untilTurnEnds(adapter, 'approve')

      const { request, resolved, completed } = permissionFlow(events)
      expect(request.detail).not.toBe('')
      expect(request.detail, 'paths in the project show relative to it').not.toContain(cwd)
      expect(resolved).toEqual({ type: 'permission-resolved', requestId: request.requestId, decision: 'approve' })
      expect(completed).toMatchObject({ isError: false })
      expect(events.indexOf(resolved!)).toBeLessThan(events.indexOf(completed!))
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('reports a denied tool call as failed, and the turn carries on', async () => {
      const adapter = recordings.denied()
      await adapter.startSession({ cwd })
      await adapter.startTurn('do it')
      const events = await untilTurnEnds(adapter, 'deny')

      const { request, resolved, completed } = permissionFlow(events)
      expect(resolved).toEqual({ type: 'permission-resolved', requestId: request.requestId, decision: 'deny' })
      expect(completed).toMatchObject({ isError: true })
      expect(events.indexOf(resolved!)).toBeLessThan(events.indexOf(completed!))
      if (recordings.answersAfterDenial !== false) {
        expect(events.slice(events.indexOf(completed!)).some((e) => e.type === 'message-completed')).toBe(true)
      }
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('stops asking once a permission is approved for the Session', async () => {
      const adapter = recordings.approvedForSession()
      await adapter.startSession({ cwd })
      await adapter.startTurn('do it twice')
      const events = await untilTurnEnds(adapter, 'approve-session')

      const { request } = permissionFlow(events)
      const afterApproval = events.slice(events.indexOf(request))
      const succeeded = afterApproval.filter((e) => e.type === 'tool-call-completed' && !e.isError)
      expect(succeeded.length).toBeGreaterThanOrEqual(2)
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('interrupts a turn natively: it ends as interrupted, and the Session takes the next turn', async () => {
      const adapter = recordings.interrupted.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('write a long essay')
      const first: AgentEvent[] = []
      for await (const event of adapter.events) {
        first.push(event)
        if (event.type === 'message-delta') break
      }
      adapter.interruptTurn()
      first.push(...(await untilTurnEnds(adapter)))

      expect(first.filter((e) => e.type === 'turn-ended')).toEqual([{ type: 'turn-ended', outcome: 'interrupted' }])
      expect(first.at(-1)).toEqual({ type: 'turn-ended', outcome: 'interrupted' })

      await adapter.startTurn('reply ok')
      const second = await untilTurnEnds(adapter)
      expect(second).toContainEqual(expect.objectContaining({ type: 'message-completed', text: recordings.interrupted.nextReply }))
      expect(second.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('sends an attached image through its image route, and the Agent describes it', async () => {
      const adapter = recordings.image()
      await adapter.startSession({ cwd })
      await adapter.startTurn(IMAGE_PROMPT, [fixtureImage()])
      const events = await untilTurnEnds(adapter)

      const reply = events.flatMap((e) => (e.type === 'message-completed' ? [e.text] : [])).join('\n')
      expect(reply).toMatch(/red/i)
      expect(reply).toMatch(/square/i)
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it('nests a Subagent in its parent tool call, tags what it does, and names it on its permission request', async () => {
      const adapter = recordings.subagent.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('spawn a subagent to write note.txt')
      const events = await untilTurnEnds(adapter, 'approve')

      const starts = events.filter((e) => e.type === 'subagent-started')
      expect(starts).toHaveLength(1)
      const started = starts[0]!
      expect(started.name).toBe(recordings.subagent.name)
      const parent = events.findIndex((e) => e.type === 'tool-call-started' && e.toolCallId === started.toolCallId)
      expect(parent, 'the parent tool call starts before its Subagent').toBeGreaterThan(-1)
      expect(events[parent]).not.toHaveProperty('subagentId')
      expect(parent).toBeLessThan(events.indexOf(started))

      const own = events.filter((e) => 'subagentId' in e && e.subagentId === started.subagentId)
      expect(own.some((e) => e.type === 'tool-call-started'), "the Subagent's tool calls carry its id").toBe(true)
      const requests = events.filter((e) => e.type === 'permission-requested')
      expect(requests).toHaveLength(1)
      expect(requests[0]).toMatchObject({ subagentId: started.subagentId })

      const ended = events.findIndex((e) => e.type === 'subagent-ended' && e.subagentId === started.subagentId)
      expect(ended, 'the Subagent ends before the turn does').toBeGreaterThan(events.indexOf(requests[0]!))
      expect(events[ended]).toMatchObject({ outcome: 'success' })
      const reply = events.filter((e) => e.type === 'message-completed' && !('subagentId' in e && e.subagentId))
      expect(reply.length, 'the Agent itself replies').toBeGreaterThan(0)
      expect(events.filter((e) => e.type === 'turn-ended')).toEqual([{ type: 'turn-ended', outcome: 'success' }])
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it.runIf(recordings.signedOut)('ends a turn sent while signed out as needing sign-in', async () => {
      const adapter = recordings.signedOut!()
      await adapter.startSession({ cwd })
      await adapter.startTurn('Say hello')
      const events = await untilTurnEnds(adapter)

      expect(events.filter((e) => e.type === 'turn-ended')).toHaveLength(1)
      expect(events.at(-1)).toMatchObject({ type: 'turn-ended', outcome: 'error', needsSignIn: true })
      expect(events.some((e) => e.type === 'message-completed'), 'the CLI’s own "please log in" text isn’t shown as a reply').toBe(false)
      adapter.close()
    })

    it("reports the CLI's version from its handshake, once per Session", async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const first = await untilTurnEnds(adapter)
      await adapter.startTurn('second')
      const second = await untilTurnEnds(adapter)

      const reported = [...first, ...second].filter((e) => e.type === 'capabilities')
      expect(reported).toHaveLength(1)
      expect(reported[0]!.capabilities.version).toBe(recordings.version)
      expect(reported[0]!.capabilities.agentName).not.toBe('')
      adapter.close()
    })

    it("reports the CLI's version as soon as the Session starts, before any prompt", async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      const iterator = adapter.events[Symbol.asyncIterator]()
      const before: AgentEvent[] = []
      for (;;) {
        const next = await Promise.race([iterator.next(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 500))])
        if (!next || next.done) break
        before.push(next.value)
        if (next.value.type === 'capabilities') break
      }
      expect(before.find((e) => e.type === 'capabilities')).toMatchObject({ capabilities: { version: recordings.version } })
      adapter.close()
    })

    it.runIf(recordings.refusedAtLimit)('ends a turn refused at the usage limit as hitting it, not as a reply', async () => {
      const adapter = recordings.refusedAtLimit!()
      await adapter.startSession({ cwd })
      await adapter.startTurn('Say hello')
      const events = await untilTurnEnds(adapter)

      expect(events.filter((e) => e.type === 'usage-limit')).toEqual([expect.objectContaining({ type: 'usage-limit', level: 'hit' })])
      expect(events.at(-1)).toMatchObject({ type: 'turn-ended', outcome: 'error', usageLimit: true })
      expect(events.at(-1)).not.toHaveProperty('needsSignIn')
      expect(events.some((e) => e.type === 'message-completed'), 'the CLI’s own limit text isn’t shown as a reply').toBe(false)
      adapter.close()
    })

    it('says nothing about usage while the Agent is far from its limit', async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const events = await untilTurnEnds(adapter)
      expect(events.some((e) => e.type === 'usage-limit')).toBe(false)
      adapter.close()
    })

    it.runIf(recordings.usageLimit)('reports nearing its usage limit once, with the reset time', async () => {
      const adapter = recordings.usageLimit!.near()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const first = await untilTurnEnds(adapter)
      await adapter.startTurn('second')
      const second = await untilTurnEnds(adapter)

      const reported = [...first, ...second].filter((e) => e.type === 'usage-limit')
      expect(reported).toEqual([{ type: 'usage-limit', level: 'near', resetsAt: recordings.usageLimit!.resetsAt }])
      expect(second.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.close()
    })

    it.runIf(recordings.usageLimit)('reports hitting its usage limit, with the reset time', async () => {
      const adapter = recordings.usageLimit!.hit()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      const events = await untilTurnEnds(adapter)

      const reported = events.filter((e) => e.type === 'usage-limit')
      expect(reported).toEqual([{ type: 'usage-limit', level: 'hit', resetsAt: recordings.usageLimit!.resetsAt }])
      adapter.close()
    })

    it('ignores an interrupt with no open turn', async () => {
      const adapter = recordings.twoTurnText.adapter()
      await adapter.startSession({ cwd })
      adapter.interruptTurn()
      await adapter.startTurn('first')
      const events = await untilTurnEnds(adapter)
      expect(events.at(-1)).toEqual({ type: 'turn-ended', outcome: 'success' })
      adapter.interruptTurn()
      adapter.close()
    })

    it('records messages, tool calls and permission answers to the Event Log and replays them identically', async () => {
      const root = mkdtempSync(join(tmpdir(), 'harness-contract-log-'))
      try {
        const adapter = recordings.approved()
        await adapter.startSession({ cwd })
        const prompt: LoggedEvent = { type: 'user-prompt', id: 'user-0', text: 'do it' }
        await adapter.startTurn(prompt.text)
        const events = await untilTurnEnds(adapter, 'approve')
        adapter.close()

        const sessionId = events.find((e) => e.type === 'session-started')?.sessionId ?? 'contract-session'
        const recorded: LoggedEvent[] = [prompt, ...events]
        const log = openEventLog(root, cwd, sessionId)
        for (const event of recorded) log.append(event)
        log.close()

        const reopened = openEventLog(root, cwd, sessionId)
        expect(reopened.readAll()).toEqual(recorded)
        reopened.close()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })

    it('lists Sessions for the project folder newest first with auto names', async () => {
      const adapter = recordings.listedSessions.adapter()
      const sessions = await adapter.listSessions(cwd)
      expect(sessions).toEqual(recordings.listedSessions.expected)
      for (let i = 1; i < sessions.length; i++) {
        expect(sessions[i - 1]!.updatedAt).toBeGreaterThanOrEqual(sessions[i]!.updatedAt)
      }
      adapter.close()
    })

    it('lists the models and effort levels the Agent supports', async () => {
      const adapter = recordings.listedModels.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      await untilTurnEnds(adapter)
      expect(await adapter.listModels()).toEqual(recordings.listedModels.expected)
      adapter.close()
    })

    it('lists the slash commands and skills the Agent supports', async () => {
      const adapter = recordings.listedCommands.adapter()
      await adapter.startSession({ cwd })
      await adapter.startTurn('first')
      await untilTurnEnds(adapter)
      expect(await adapter.listCommands()).toEqual(recordings.listedCommands.expected)
      adapter.close()
    })
  })
}
