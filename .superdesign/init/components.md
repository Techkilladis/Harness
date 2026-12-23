# Shared components
React 19, plain CSS in styles.css, lucide-react icons.

## `src/renderer/components/PermissionCard.tsx`

```tsx
import type { PermissionDecision } from '../../shared/agent'
import type { PermissionRequest } from '../chat'

interface Props {
  agentName: string
  request: PermissionRequest
  onAnswer: (decision: PermissionDecision) => void
}

/** Asks the user whether the Agent may run one tool call. */
export function PermissionCard({ agentName, request, onAnswer }: Props) {
  return (
    <section className="permission-card" aria-label="Permission request">
      <p className="permission-label">{request.subagentName ? `Needs approval · Subagent ${request.subagentName}` : 'Needs approval'}</p>
      <p className="permission-question">{request.title ?? `${request.subagentName ?? agentName} wants to use ${request.toolName}`}</p>
      {request.detail && <pre className="permission-argument">{request.detail}</pre>}
      <div className="permission-actions">
        <button className="pill approve" onClick={() => onAnswer('approve')}>
          Approve
        </button>
        <button className="pill deny" onClick={() => onAnswer('deny')}>
          Deny
        </button>
        <button className="quiet" onClick={() => onAnswer('approve-session')}>
          Approve for this session
        </button>
      </div>
    </section>
  )
}

```

## `src/renderer/components/ToolGroup.tsx`

```tsx
import { Bot, ChevronDown, FileText, Pencil, Search, Terminal, Wrench, type LucideIcon } from 'lucide-react'
import { Fragment } from 'react'
import { subagentStatusLine, type PanelState, type Subagent, type SubagentItem, type ToolCall } from '../chat'
import { toolGroupSummary } from '../tool-labels'

/** The rail icon for a call: what kind of work it did. */
function toolIcon(call: ToolCall): LucideIcon {
  if (call.kind === 'read') return /grep|glob|search|find|list/i.test(call.toolName) ? Search : FileText
  if (call.kind === 'edit') return Pencil
  if (call.kind === 'run') return Terminal
  return Wrench
}

/** What a Subagent's status line reads against: whether the turn runs, and who waits for an answer. */
type Live = Pick<PanelState, 'working' | 'permissions'>

/**
 * Consecutive tool calls, collapsed to one line; each call expands to its output. A call that spawned a
 * Subagent shows as its own block, so the Subagent's status line stays in view while the rest are collapsed.
 */
export function ToolGroup({ calls, live }: { calls: ToolCall[]; live: Live }) {
  const runs: ToolCall[][] = []
  for (const call of calls) {
    const last = runs.at(-1)
    if (call.subagent || !last || last[0]!.subagent) runs.push([call])
    else last.push(call)
  }
  return (
    <>
      {runs.map((run) => {
        const subagent = run[0]!.subagent
        if (subagent) return <SubagentBlock key={run[0]!.id} subagent={subagent} live={live} />
        const running = run.some((call) => call.status === 'running')
        return (
          <details key={run[0]!.id} className="tool-group">
            <summary>
              <span className={running ? 'shimmer' : undefined}>{toolGroupSummary(run)}</span>
              <ChevronDown className="disclosure" aria-hidden="true" />
            </summary>
            <div className="tool-rail">
              {run.map((call) => {
                const Icon = toolIcon(call)
                return (
                  <details key={call.id} className="tool-call" data-status={call.status}>
                    <summary>
                      <Icon aria-hidden="true" />
                      <span className="tool-name">{call.toolName}</span>
                      <code>{call.detail}</code>
                      {call.status === 'failed' && <span className="tool-failed">failed</span>}
                      {call.status === 'running' && <span className="tool-running">running</span>}
                    </summary>
                    <pre className="tool-output">{call.output ?? 'Running…'}</pre>
                  </details>
                )
              })}
            </div>
          </details>
        )
      })}
    </>
  )
}

/** A Subagent nested in the tool call that spawned it: collapsed to its name and live status line. */
function SubagentBlock({ subagent, live }: { subagent: Subagent; live: Live }) {
  return (
    <details className="subagent" aria-label={`Subagent ${subagent.name}`} data-status={subagent.status}>
      <summary>
        <Bot aria-hidden="true" />
        <span className="subagent-tag">Subagent</span>
        <span className="subagent-name">{subagent.name}</span>
        <span className="subagent-status" aria-live="polite">
          {subagentStatusLine(subagent, live)}
        </span>
        <ChevronDown className="disclosure" aria-hidden="true" />
      </summary>
      <div className="tool-rail">
        {subagent.items.length === 0 && <p className="subagent-empty">Nothing yet.</p>}
        {subagent.items.map((item: SubagentItem) => (
          <Fragment key={item.id}>
            {item.kind === 'tools' ? <ToolGroup calls={item.calls} live={live} /> : <p className="subagent-message">{item.text}</p>}
          </Fragment>
        ))}
      </div>
    </details>
  )
}

```

## `src/renderer/components/DiffBlock.tsx`

```tsx
import { ChevronDown, FileDiff as FileDiffIcon, Pencil } from 'lucide-react'
import type { FileDiff } from '../../shared/event-log'

function lineClass(line: string): string {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'diff-line add'
  if (line.startsWith('-') && !line.startsWith('---')) return 'diff-line del'
  if (line.startsWith('@@')) return 'diff-line hunk'
  return 'diff-line'
}

function Stats({ added, deleted }: { added: number; deleted: number }) {
  return (
    <span className="diff-stats">
      <span className="diff-add-stat">+{added}</span> <span className="diff-del-stat">−{deleted}</span>
    </span>
  )
}

/**
 * A turn's changes: a centred "n files changed +a −d  Review diff" pill that opens one card per file, each
 * expanding to its read-only unified diff. Opening it counts as reviewing the turn's changes (`onReview`).
 */
export function DiffBlock({ files, onReview }: { files: FileDiff[]; onReview?: () => void }) {
  const totalAdded = files.reduce((sum, file) => sum + file.added, 0)
  const totalDeleted = files.reduce((sum, file) => sum + file.deleted, 0)

  return (
    <details className="diff-block" onToggle={(event) => event.currentTarget.open && onReview?.()}>
      <summary>
        <FileDiffIcon aria-hidden="true" />
        <span>
          {files.length} {files.length === 1 ? 'file' : 'files'} changed
        </span>
        <Stats added={totalAdded} deleted={totalDeleted} />
        <span className="diff-review">Review diff</span>
      </summary>
      <div className="diff-files">
        {files.map((file) => (
          <details key={file.path} className="diff-file">
            <summary>
              <Pencil aria-hidden="true" />
              <code className="diff-path">{file.path}</code>
              <Stats added={file.added} deleted={file.deleted} />
              <ChevronDown className="disclosure" aria-hidden="true" />
            </summary>
            <pre className="diff-patch">
              {file.patch.split('\n').map((line, index) => (
                <div key={index} className={lineClass(line)}>
                  {line}
                </div>
              ))}
            </pre>
          </details>
        ))}
      </div>
    </details>
  )
}

```

## `src/renderer/components/AttachmentChips.tsx`

```tsx
import type { ImageAttachment } from '../../shared/agent'

export const imageSrc = (image: ImageAttachment) => `data:${image.mimeType};base64,${image.data}`

/** Images attached in the composer, each with a remove button, and why any pasted or dropped file was turned away. */
export function AttachmentChips({
  images,
  error,
  onRemove,
}: {
  images: readonly ImageAttachment[]
  error: string | null
  onRemove(index: number): void
}) {
  return (
    <>
      {images.length > 0 && (
        <ul className="attachment-chips" aria-label="Attached images">
          {images.map((image, index) => (
            <li key={index} className="attachment-chip">
              <img src={imageSrc(image)} alt="" />
              <span className="attachment-name">{image.name}</span>
              <button type="button" className="ghost attachment-remove" aria-label={`Remove ${image.name}`} onClick={() => onRemove(index)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="attachment-error" role="status">
          {error}
        </div>
      )}
    </>
  )
}

```

## `src/renderer/components/QueuedPrompts.tsx`

```tsx
import { useState } from 'react'
import type { QueuedPrompt } from '../../shared/prompt-queue'

/** Prompts sent during a turn, pending until it ends; each can be edited or cancelled until it goes out. */
export function QueuedPrompts({
  queue,
  held,
  onEdit,
  onCancel,
}: {
  queue: readonly QueuedPrompt[]
  /** The last turn failed: pending prompts wait for a turn to succeed. */
  held: boolean
  onEdit(id: string, text: string): void
  onCancel(id: string): void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')

  function save(id: string) {
    onEdit(id, editingText)
    setEditingId(null)
  }

  return (
    <ol className="queued-prompts" aria-label="Pending prompts">
      {held && <li className="queued-prompts-held">Held because the last turn failed. They go out after the next turn succeeds.</li>}
      {queue.map((prompt) => (
        <li key={prompt.id} className="queued-prompt">
          {editingId === prompt.id ? (
            <form
              className="queued-prompt-edit"
              onSubmit={(event) => {
                event.preventDefault()
                save(prompt.id)
              }}
            >
              <textarea
                aria-label="Edit pending prompt"
                value={editingText}
                rows={2}
                autoFocus
                onChange={(event) => setEditingText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    save(prompt.id)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    setEditingId(null)
                  }
                }}
              />
              <button type="submit" className="ghost">
                Save
              </button>
            </form>
          ) : (
            <>
              <span className="queued-prompt-label">{held ? 'Held' : 'Pending'}</span>
              <span className="queued-prompt-text">
                {prompt.text}
                {prompt.images?.length ? (
                  <span className="queued-prompt-images">
                    {prompt.images.length === 1 ? '1 image' : `${prompt.images.length} images`}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                className="ghost"
                aria-label={`Edit pending prompt: ${prompt.text}`}
                onClick={() => {
                  setEditingId(prompt.id)
                  setEditingText(prompt.text)
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="ghost"
                aria-label={`Cancel pending prompt: ${prompt.text}`}
                onClick={() => onCancel(prompt.id)}
              >
                Cancel
              </button>
            </>
          )}
        </li>
      ))}
    </ol>
  )
}

```

## `src/renderer/components/RecordingChip.tsx`

```tsx
import { useEffect, useRef, useState } from 'react'
import {
  formatRecordingPreview,
  formatRecordingTimer,
  formatTimelineClock,
  type ContextPack,
} from '../../shared/recording'

interface RecordingChipProps {
  pack: ContextPack
  /** Extra label text for the chip when processing & queued to send. */
  queued?: boolean
  /** Optional custom remove button aria-label. */
  removeLabel?: string
  /** When true, hides the remove (×) button (e.g. for Event Log replay). */
  readOnly?: boolean
  /** Called when the chip's read-only popover opens or closes (e.g. so the Stage pauses its native view). */
  onPopoverChange?: (open: boolean) => void
  /** Called when the user toggles Keep to hold raw video/audio against retention deletion. */
  onToggleKeep?: () => void
  onRemove?: () => void
}

/** Recording Context Pack chip with a read-only preview popover (duration, first keyframes, transcript start). */
export function RecordingChip({
  pack,
  queued = false,
  removeLabel,
  readOnly = false,
  onPopoverChange,
  onToggleKeep,
  onRemove,
}: RecordingChipProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const isProcessing = pack.status === 'processing'
  const preview = formatRecordingPreview(pack)

  const setOpenNotify = (next: boolean) => {
    if (open === next) return
    setOpen(next)
    onPopoverChange?.(next)
  }

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpenNotify(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpenNotify(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    return () => {
      onPopoverChange?.(false)
    }
  }, [])

  const label = isProcessing
    ? queued
      ? 'Processing… (queued to send)'
      : 'Processing…'
    : `Recording · ${formatRecordingTimer(pack.durationSec * 1000)} (${pack.keyframes.length} ${pack.keyframes.length === 1 ? 'keyframe' : 'keyframes'})`

  return (
    <div ref={rootRef} className={`recording-chip${isProcessing ? ' processing' : ''}`}>
      <button
        type="button"
        className="recording-chip-trigger"
        disabled={isProcessing}
        aria-expanded={!isProcessing && open}
        aria-label={isProcessing ? label : `Preview ${label}`}
        onClick={() => setOpenNotify(!open)}
      >
        {pack.keyframes[0]?.dataUrl && (
          <img className="recording-chip-thumb" src={pack.keyframes[0].dataUrl} alt="" />
        )}
        <span className="recording-chip-label">{label}</span>
      </button>
      {onToggleKeep && !isProcessing && (
        <button
          type="button"
          className={`ghost recording-chip-keep${pack.kept ? ' kept' : ''}`}
          aria-pressed={Boolean(pack.kept)}
          aria-label={`${pack.kept ? 'Release keep for' : 'Keep'} recording ${pack.id}`}
          onClick={onToggleKeep}
        >
          {pack.kept ? 'Kept' : 'Keep'}
        </button>
      )}
      {!readOnly && onRemove && (
        <button
          type="button"
          className="ghost attachment-remove"
          aria-label={removeLabel ?? `Remove recording ${pack.id}`}
          onClick={() => {
            setOpenNotify(false)
            onRemove()
          }}
        >
          ×
        </button>
      )}
      {open && !isProcessing && (
        <div className="recording-chip-popover" role="region" aria-label="Recording preview">
          <div className="recording-preview-header">
            <span className="recording-preview-title">Recording preview</span>
            <span className="recording-preview-duration">{preview.durationLabel}</span>
          </div>
          {preview.keyframes.length > 0 ? (
            <div className="recording-preview-keyframes">
              {preview.keyframes.map((kf) => (
                <figure key={kf.filename} className="recording-preview-frame">
                  {kf.dataUrl ? (
                    <img src={kf.dataUrl} alt={`${kf.reason} keyframe at ${formatTimelineClock(kf.timeSec)}`} />
                  ) : (
                    <div className="recording-preview-frame-empty" aria-hidden="true" />
                  )}
                  <figcaption>{formatTimelineClock(kf.timeSec)}</figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <p className="recording-preview-empty">No keyframes captured.</p>
          )}
          <div className="recording-preview-transcript">
            <span className="recording-preview-section">Transcript</span>
            {preview.transcriptLines.length > 0 ? (
              <ul className="recording-preview-lines">
                {preview.transcriptLines.map((line, i) => (
                  <li key={`${line.startSec}-${i}`}>
                    <span className="recording-preview-time">{formatTimelineClock(line.startSec)}</span>
                    <span>{line.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="recording-preview-empty">No transcript captured.</p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

```

## `src/renderer/components/UpdateCard.tsx`

```tsx
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import type { UpdateAction, UpdatePhase, UpdateView } from '../../shared/update'

const TITLES: Record<UpdatePhase, (version: string) => string> = {
  available: (version) => `Update ${version} is available`,
  downloading: (version) => `Downloading ${version}…`,
  failed: () => 'The update didn’t download',
  ready: () => 'Restart to finish updating',
  updated: (version) => `Updated to ${version}`,
}

const act = (action: UpdateAction) => () => window.harness.update.act(action)

/** The whole page of the update card's view, which main stacks above the Stage. */
export function UpdateCard() {
  const [view, setView] = useState<UpdateView | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => window.harness.update.onView(setView), [])
  // Main sizes the view to the card. Measured on each change, because observers don't run while the view is
  // hidden; the observer catches later shifts, such as the fonts loading.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const report = () => window.harness.update.setCardHeight(element.offsetHeight)
    report()
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view])

  return (
    <div ref={ref} className="update-card-frame">
      {view && <Card {...view} />}
    </div>
  )
}

function Card({ phase, version, notes, percent }: UpdateView) {
  const showNotes = (phase === 'available' || phase === 'updated') && notes !== ''
  return (
    <section className="update-card" aria-label="Harness update">
      <h2 role="status">{TITLES[phase](version)}</h2>
      {showNotes && (
        <div className="update-notes" role="group" aria-label="What changed" tabIndex={0}>
          <Markdown components={{ a: ({ children }) => <>{children}</>, img: () => null }}>{notes}</Markdown>
        </div>
      )}
      {phase === 'downloading' && <progress max={100} value={percent} aria-label="Download progress" />}
      {phase === 'failed' && <p>Check your connection, then try again.</p>}
      {phase === 'ready' && <p>Harness {version} has been downloaded. Restarting stops your Run Commands.</p>}
      <div className="update-actions">
        {phase === 'downloading' && (
          <button type="button" className="pill" onClick={act('hide')}>
            Hide
          </button>
        )}
        {phase === 'updated' && (
          <button type="button" className="pill primary" onClick={act('later')}>
            Got it
          </button>
        )}
        {(phase === 'available' || phase === 'failed' || phase === 'ready') && (
          <>
            <button type="button" className="pill" onClick={act('later')}>
              Later
            </button>
            <button type="button" className="pill primary" onClick={act(phase === 'ready' ? 'restart' : 'install')}>
              {phase === 'ready' ? 'Restart now' : phase === 'failed' ? 'Try again' : 'Install'}
            </button>
          </>
        )}
      </div>
    </section>
  )
}

```

## `src/renderer/components/ThemeToggle.tsx`

```tsx
import { Moon, Sun } from 'lucide-react'
import { useTheme } from '../theme-store'

/** Flips light/dark; flipping back to what Windows shows follows Windows again. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme((s) => s.theme)
  const preference = useTheme((s) => s.preference)
  const toggle = useTheme((s) => s.toggle)
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className={className}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme${preference === 'system' ? ' (now following Windows)' : ''}`}
      onClick={toggle}
    >
      {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  )
}

```

## `src/renderer/components/AgentCard.tsx`

```tsx
import { useState } from 'react'
import type { AgentId } from '../../shared/agent'
import { INSTALL_COMMANDS, SIGN_IN_COMMANDS, type AgentStatus } from '../../shared/agent-setup'
import { AGENT_NAMES } from '../agents'
import { useSetup } from '../setup'

function statusLabel(status: AgentStatus | null, busy: string | null): string {
  if (busy === 'install') return 'Installing…'
  if (busy === 'connect' || busy === 'sign-in' || busy === 'switch-account') return 'Signing in…'
  if (busy === 'log-out') return 'Logging out…'
  if (!status) return 'Checking…'
  if (!status.installed) return 'Not installed'
  return status.signedIn ? 'Signed in' : 'Not signed in'
}

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="setup-command">
      <code>{command}</code>
      <button
        type="button"
        className="pill"
        onClick={() => {
          void navigator.clipboard.writeText(command)
          setCopied(true)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

function BinaryField({ agent, status }: { agent: AgentId; status: AgentStatus }) {
  const setBinary = useSetup((s) => s.setBinary)
  const [editing, setEditing] = useState(false)
  const [path, setPath] = useState(status.binaryPath)
  if (!editing) {
    return (
      <div className="setup-binary">
        <span className="setup-label">Binary</span>
        <span className="setup-path" title={status.binaryPath}>
          {status.binaryPath}
        </span>
        {status.overridden && <span className="setup-tag">Override</span>}
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setPath(status.binaryPath)
            setEditing(true)
          }}
        >
          Change…
        </button>
        {status.overridden && (
          <button type="button" className="quiet" onClick={() => setBinary(agent, null)}>
            Use default
          </button>
        )}
      </div>
    )
  }
  return (
    <form
      className="setup-binary"
      onSubmit={(event) => {
        event.preventDefault()
        setBinary(agent, path)
        setEditing(false)
      }}
    >
      <input aria-label={`${AGENT_NAMES[agent]} binary path`} value={path} onChange={(e) => setPath(e.target.value)} autoFocus />
      <button type="submit" className="pill primary">
        Save
      </button>
      <button type="button" className="quiet" onClick={() => setEditing(false)}>
        Cancel
      </button>
    </form>
  )
}

/**
 * One Agent's card: installed or not, signed in or not, account and plan, with install (after a confirm) and
 * sign-in. The first-run screen adds Skip; Settings → Agents adds the binary, Reconnect, Switch account and Log out.
 */
export function AgentCard({ agent, variant, onSkip }: { agent: AgentId; variant: 'first-run' | 'settings'; onSkip?: () => void }) {
  const card = useSetup((s) => s.agents[agent])
  const run = useSetup((s) => s.run)
  const [confirmingInstall, setConfirmingInstall] = useState(false)
  const { status, busy, output, failed } = card
  const name = AGENT_NAMES[agent]
  const idle = busy === null || busy === 'status'

  return (
    <section className="agent-card" aria-label={`${name} setup`} data-busy={busy ?? undefined}>
      <header className="agent-card-header">
        <span className={`agent-dot ${agent}`} />
        <h3>{name}</h3>
        <span className="agent-card-status" role="status">
          {statusLabel(status, busy)}
        </span>
      </header>

      {status?.installed && (
        <dl className="agent-card-facts">
          {status.signedIn && status.account && (
            <>
              <dt>Account</dt>
              <dd>{status.account}</dd>
            </>
          )}
          {status.signedIn && status.plan && (
            <>
              <dt>Plan</dt>
              <dd>{status.plan}</dd>
            </>
          )}
          {status.version && (
            <>
              <dt>Version</dt>
              <dd>{status.version}</dd>
            </>
          )}
        </dl>
      )}
      {status?.error && <p className="setup-error">{status.error}</p>}
      {variant === 'settings' && status && <BinaryField key={status.binaryPath} agent={agent} status={status} />}

      {confirmingInstall && idle && (
        <div className="setup-confirm" role="group" aria-label={`Install ${name}`}>
          <p>Harness will run the official installer in PowerShell:</p>
          <code>{INSTALL_COMMANDS[agent]}</code>
          {agent === 'claude' && <p className="setup-note">It also adds Claude Code’s folder to your PATH.</p>}
          <div className="setup-actions">
            <button
              type="button"
              className="pill primary"
              onClick={() => {
                setConfirmingInstall(false)
                run(agent, 'install')
              }}
            >
              Run installer
            </button>
            <button type="button" className="quiet" onClick={() => setConfirmingInstall(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {output && (
        <pre className="setup-output" aria-label={`${name} output`}>
          {output}
        </pre>
      )}

      {failed?.action === 'install' && (
        <div className="setup-failure" role="alert">
          <p>The install didn’t finish: {failed.error}</p>
          <p>Run this yourself in PowerShell, then check again:</p>
          <CopyCommand command={INSTALL_COMMANDS[agent]} />
        </div>
      )}
      {(failed?.action === 'connect' || failed?.action === 'sign-in' || failed?.action === 'switch-account') && (
        <div className="setup-failure" role="alert">
          <p>Still not signed in. Run this yourself in a terminal, then check again:</p>
          <CopyCommand command={SIGN_IN_COMMANDS[agent]} />
        </div>
      )}
      {failed?.action === 'log-out' && (
        <p className="setup-error" role="alert">
          {failed.error}
        </p>
      )}

      {!confirmingInstall && status && (
        <div className="setup-actions">
          {!status.installed && (
            <button type="button" className="pill primary" disabled={!idle} onClick={() => setConfirmingInstall(true)}>
              Install…
            </button>
          )}
          {status.installed && !status.signedIn && (
            <button type="button" className="pill primary" disabled={!idle} onClick={() => run(agent, 'sign-in')}>
              Sign in
            </button>
          )}
          {variant === 'settings' && status.installed && status.signedIn && (
            <>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'connect')}>
                Reconnect
              </button>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'switch-account')}>
                Switch account
              </button>
              <button type="button" className="pill" disabled={!idle} onClick={() => run(agent, 'log-out')}>
                Log out
              </button>
            </>
          )}
          {failed && (
            <button type="button" className="quiet" disabled={!idle} onClick={() => run(agent, 'status')}>
              Check again
            </button>
          )}
          {variant === 'first-run' && onSkip && (
            <button type="button" className="quiet" onClick={onSkip}>
              Skip
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** A failed turn's Reconnect: checks status, signs in if needed, then says to send the prompt again. */
export function Reconnect({ agent }: { agent: AgentId }) {
  const card = useSetup((s) => s.agents[agent])
  const run = useSetup((s) => s.run)
  const [started, setStarted] = useState(false)
  const { status, busy, failed } = card
  if (!started || busy === null) {
    if (started && status?.signedIn && !failed) {
      return (
        <p className="reconnect-result" role="status">
          Signed in{status.account ? ` as ${status.account}` : ''}. Send your prompt again.
        </p>
      )
    }
    return (
      <div className="reconnect">
        <button
          type="button"
          className="pill primary"
          onClick={() => {
            setStarted(true)
            run(agent, 'connect')
          }}
        >
          Reconnect
        </button>
        {started && failed && (
          <div className="setup-failure">
            <p>Still not signed in. Run this yourself in a terminal, then reconnect:</p>
            <CopyCommand command={SIGN_IN_COMMANDS[agent]} />
          </div>
        )}
      </div>
    )
  }
  return (
    <p className="reconnect-result" role="status">
      Signing in…
    </p>
  )
}

```
