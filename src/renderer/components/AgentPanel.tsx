import { ArrowUp, AtSign, ChevronDown, ChevronRight, Ellipsis, Minus, Pencil, Shield, ShieldAlert, Square, SquareSlash } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AgentId, ImageAttachment, PermissionMode } from '../../shared/agent'
import {
  formatAnnotationsPrompt,
  MAX_ANNOTATION_IMAGES,
  parseAnnotationsPrompt,
  planAnnotationImages,
} from '../../shared/annotations'
import { acceptImages, imageFromDataUrl, removeImage } from '../../shared/attachments'
import {
  buildSlashMenuEntries,
  filterSlashEntries,
  findComposerTrigger,
  fuzzyFilterFiles,
  replaceTrigger,
  type ComposerTrigger,
  type SlashMenuEntry,
} from '../../shared/composer'
import { draftLabel, type ComposerDraft } from '../../shared/drafts'
import { formatManualEditsLabel, formatPromptWithFrames, formatPromptWithManualEdits } from '../../shared/canvas'
import { formatPromptWithLogs } from '../../shared/console'
import { formatPromptWithRecordings, MAX_CONTEXT_PACK_KEYFRAMES, toLoggedRecording, type ContextPack } from '../../shared/recording'
import { RecordingChip } from './RecordingChip'
import { isUntestedVersion, TESTED_VERSIONS, usageNotice } from '../../shared/edge-signals'
import { AGENT_NAMES, formatResetTime } from '../agents'
import type { PanelState } from '../chat'
import { overlapSummary, panelOptionLabel, useHarness } from '../store'
import { cropRegion, markupSnapshot } from '../snapshot-markup'
import { Reconnect } from './AgentCard'
import { AttachmentChips, imageSrc } from './AttachmentChips'
import { DiffBlock } from './DiffBlock'
import { PermissionCard } from './PermissionCard'
import { QueuedPrompts } from './QueuedPrompts'
import { ToolGroup } from './ToolGroup'

const PERMISSION_MODES: { value: PermissionMode; label: string; description: string }[] = [
  { value: 'ask', label: 'Ask', description: 'Ask before edits and commands' },
  { value: 'auto-edit', label: 'Auto-edit', description: 'Allow edits, ask for commands' },
  { value: 'plan', label: 'Plan', description: 'Read-only planning mode' },
  { value: 'full-auto', label: 'Full auto', description: 'Run without asking' },
]

function capitalize(value: string): string {
  return value.length > 0 ? value[0]!.toUpperCase() + value.slice(1) : value
}

const EMPTY_RECORDINGS: ContextPack[] = []

function readImage(file: File): Promise<ImageAttachment | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? imageFromDataUrl(file.name, reader.result) : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
const EMPTY_DRAFT: ComposerDraft = { text: '', images: [] }
const EMPTY_LOGS: readonly import('../../shared/console').AttachedLogChip[] = []
const EMPTY_MANUAL_EDIT_FRAMES: readonly string[] = []
const EMPTY_ATTACHED_FRAMES: readonly string[] = []
const EMPTY_MANUAL_EDIT_CURSOR: Readonly<Record<string, number>> = {}

export function AgentPanel({ panel }: { panel: PanelState }) {
  const focusedPanelId = useHarness((s) => s.focusedPanelId)
  const sessionNames = useHarness((s) => s.sessionNames)
  const sessions = useHarness((s) => s.sessions[panel.agent])
  const sessionsLoading = useHarness((s) => s.sessionsLoading)
  const sessionsError = useHarness((s) => s.sessionsError)
  const settings = useHarness((s) => s.agentSettings[panel.agent])
  const modelsLoading = useHarness((s) => s.modelsLoading)
  const projectFiles = useHarness((s) => s.projectFiles)
  const focusPanel = useHarness((s) => s.focusPanel)
  const sendPrompt = useHarness((s) => s.sendPrompt)
  const interruptTurn = useHarness((s) => s.interruptTurn)
  const editQueuedPrompt = useHarness((s) => s.editQueuedPrompt)
  const cancelQueuedPrompt = useHarness((s) => s.cancelQueuedPrompt)
  const minimizePanel = useHarness((s) => s.minimizePanel)
  const closePanel = useHarness((s) => s.closePanel)
  const newSession = useHarness((s) => s.newSession)
  const resumeSession = useHarness((s) => s.resumeSession)
  const listSessions = useHarness((s) => s.listSessions)
  const renameSession = useHarness((s) => s.renameSession)
  const listModels = useHarness((s) => s.listModels)
  const listCommands = useHarness((s) => s.listCommands)
  const loadProjectFiles = useHarness((s) => s.loadProjectFiles)
  const setModel = useHarness((s) => s.setModel)
  const setEffort = useHarness((s) => s.setEffort)
  const setPermissionMode = useHarness((s) => s.setPermissionMode)
  const respondToPermission = useHarness((s) => s.respondToPermission)
  const reviewDiff = useHarness((s) => s.reviewDiff)
  const overlap = useHarness((s) => overlapSummary(s, panel.id))
  const allAnnotations = useHarness((s) => s.annotations)
  const detachedPinIds = useHarness((s) => s.detachedPinIds)
  const allPanels = useHarness((s) => s.panels)
  const allSessions = useHarness((s) => s.sessions)
  const dockHidden = useHarness((s) => s.dock.hidden)
  const minimizedPanelIds = useHarness((s) => s.dock.minimizedPanelIds)
  const removeAnnotation = useHarness((s) => s.removeAnnotation)
  const markAnnotationsSent = useHarness((s) => s.markAnnotationsSent)
  const resolveAnnotation = useHarness((s) => s.resolveAnnotation)
  const resolveAllAnnotations = useHarness((s) => s.resolveAllAnnotations)
  const moveAnnotation = useHarness((s) => s.moveAnnotation)
  const moveAllAnnotations = useHarness((s) => s.moveAllAnnotations)
  const sendAnnotationsToNewSession = useHarness((s) => s.sendAnnotationsToNewSession)
  const crashOffer = useHarness((s) => s.crashOffers[panel.id] ?? null)
  const panelLogs = useHarness((s) => s.attachedLogs[panel.id] ?? EMPTY_LOGS)
  const attachCrashOffer = useHarness((s) => s.attachCrashOffer)
  const dismissCrashOffer = useHarness((s) => s.dismissCrashOffer)
  const removeAttachedLog = useHarness((s) => s.removeAttachedLog)
  const clearAttachedLogs = useHarness((s) => s.clearAttachedLogs)
  const panelRecordings = useHarness((s) => s.attachedRecordings[panel.id] ?? EMPTY_RECORDINGS)
  const discardRecording = useHarness((s) => s.discardRecording)
  const setRecordingKept = useHarness((s) => s.setRecordingKept)
  const clearAttachedRecordings = useHarness((s) => s.clearAttachedRecordings)
  const manualCanvasEdits = useHarness((s) => s.manualCanvasEdits)
  const manualEditCursor = useHarness((s) => s.manualEditCursor[panel.id] ?? EMPTY_MANUAL_EDIT_CURSOR)
  const attachedManualFrames = useHarness((s) => s.attachedManualEdits[panel.id] ?? EMPTY_MANUAL_EDIT_FRAMES)
  const attachManualEdits = useHarness((s) => s.attachManualEdits)
  const detachManualEdits = useHarness((s) => s.detachManualEdits)
  const resetManualCanvasEdits = useHarness((s) => s.resetManualCanvasEdits)
  const panelFrames = useHarness((s) => s.attachedFrames[panel.id] ?? EMPTY_ATTACHED_FRAMES)
  const detachFrame = useHarness((s) => s.detachFrame)
  const clearAttachedFrames = useHarness((s) => s.clearAttachedFrames)
  const project = useHarness((s) => s.project)
  const pendingEditsByFrame = new Map(
    Object.entries(manualCanvasEdits)
      .map(([frame, edits]) => [frame, edits.slice(manualEditCursor[frame] ?? 0)] as const)
      .filter(([, edits]) => edits.length > 0),
  )
  const manualEditFrames = [...pendingEditsByFrame.keys()]
  const offeredManualEditFrames = manualEditFrames.filter((frame) => !attachedManualFrames.includes(frame))
  const attachedActiveManualFrames = manualEditFrames.filter((frame) => attachedManualFrames.includes(frame))
  const attachedManualEditsList = attachedActiveManualFrames.flatMap((frame) => pendingEditsByFrame.get(frame) ?? [])
  const panelAnnotations = allAnnotations.filter(
    (annotation) => annotation.panelId === panel.id && annotation.status !== 'sent',
  )
  const sentPins = allAnnotations.filter((annotation) => annotation.panelId === panel.id && annotation.status === 'sent')
  const otherPanels = allPanels.filter((other) => other.id !== panel.id)
  const labelState = { sessionNames, sessions: allSessions }
  // The draft lives in the store, so it outlasts this component: another tab, the Tray, another Session, a restart.
  const { text: draft, images } = useHarness((s) => s.drafts[panel.id]) ?? EMPTY_DRAFT
  const updateDraft = useHarness((s) => s.updateDraft)
  const setDraft = (text: string) => updateDraft(panel.id, (current) => ({ ...current, text }))
  const setImages = (update: (images: readonly ImageAttachment[]) => readonly ImageAttachment[]) =>
    updateDraft(panel.id, (current) => ({ ...current, images: update(current.images) }))
  const parkedChats = useHarness((s) => s.parkedChats)
  const drafts = useHarness((s) => s.drafts)
  const openDraft = useHarness((s) => s.openDraft)
  const unsentChats = parkedChats.filter((chat) => chat.agent === panel.agent && chat.sessionId === null)
  const [attachError, setAttachError] = useState<string | null>(null)
  const [queuedForRecording, setQueuedForRecording] = useState(false)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null)
  /** The Skills button opened the `/` menu, so it lists skills only. */
  const [skillsOnly, setSkillsOnly] = useState(false)
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [terminalHint, setTerminalHint] = useState<{ name: string; command: string } | null>(null)
  const [hintCopied, setHintCopied] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null)
  const [modeMenuOpen, setModeMenuOpen] = useState(false)
  const [confirmFullAuto, setConfirmFullAuto] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const messagesEnd = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const suggestionsRef = useRef<HTMLDivElement>(null)

  const focused = focusedPanelId === panel.id
  const currentAutoName = panel.sessionId ? sessions.find((s) => s.sessionId === panel.sessionId)?.name : undefined
  const headerTitle = (panel.sessionId && (sessionNames[panel.sessionId] ?? currentAutoName)) || 'New session'
  const selectedModel =
    panel.models.find((m) => m.id === settings.model) ?? panel.models.find((m) => m.isDefault) ?? panel.models[0]
  const activeEffort =
    settings.effort ?? selectedModel?.defaultEffort ?? (selectedModel?.efforts.length ? selectedModel.efforts[0] : undefined)
  const modelLabel = selectedModel?.label ?? settings.model ?? 'Model'
  const modelButtonText = activeEffort ? `${modelLabel} · ${capitalize(activeEffort)}` : modelLabel
  const currentMode = PERMISSION_MODES.find((m) => m.value === settings.permissionMode) ?? PERMISSION_MODES[0]!
  const triggerKey = trigger ? `${trigger.kind}:${trigger.start}:${trigger.query}` : null
  const activeTrigger = trigger && triggerKey !== dismissedTriggerKey ? trigger : null
  const fileMatches = activeTrigger?.kind === 'file' ? fuzzyFilterFiles(projectFiles, activeTrigger.query) : []
  const allCommands = buildSlashMenuEntries(panel.agent, panel.commands)
  const menuCommands = skillsOnly ? allCommands.filter((entry) => entry.kind === 'skill') : allCommands
  const commandMatches = activeTrigger?.kind === 'command' ? filterSlashEntries(menuCommands, activeTrigger.query) : []
  const menuCount = activeTrigger?.kind === 'file' ? fileMatches.length : commandMatches.length
  const safeActiveIndex = menuCount > 0 ? Math.min(activeIndex, menuCount - 1) : 0

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: 'end' })
  }, [panel.items, panel.permissions])

  useEffect(() => {
    suggestionsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [safeActiveIndex, triggerKey])

  useEffect(() => {
    listModels(panel.id)
    listCommands(panel.id)
  }, [listModels, listCommands, panel.id])

  function updateTrigger(value: string, cursor: number) {
    const next = findComposerTrigger(value, cursor)
    if (next && (!trigger || next.kind !== trigger.kind || next.query !== trigger.query)) {
      setActiveIndex(0)
      if (next.kind === 'file') void loadProjectFiles()
      if (next.kind === 'command') listCommands(panel.id)
    }
    if (!next) {
      setDismissedTriggerKey(null)
      setSkillsOnly(false)
    }
    setTrigger(next)
  }

  function applyFile(file: string) {
    if (!activeTrigger) return
    const { value, cursor } = replaceTrigger(draft, activeTrigger, `@${file} `)
    setDraft(value)
    setTrigger(null)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  function runMappedTarget(target: NonNullable<SlashMenuEntry['target']>) {
    if (target === 'model' || target === 'effort') {
      setModelMenuOpen(true)
      setModeMenuOpen(false)
      setPickerOpen(false)
      if (panel.models.length === 0) listModels(panel.id)
    } else if (target === 'permissions') {
      setModeMenuOpen(true)
      setModelMenuOpen(false)
      setPickerOpen(false)
    } else if (target === 'sessions') {
      setPickerOpen(true)
      setModelMenuOpen(false)
      setModeMenuOpen(false)
      listSessions(panel.agent)
    } else if (target === 'new-session') {
      newSession(panel.id)
    }
  }

  function applyCommand(entry: SlashMenuEntry) {
    setTrigger(null)
    if (entry.action === 'map' && entry.target) {
      setDraft('')
      setTerminalHint(null)
      runMappedTarget(entry.target)
      return
    }
    if (entry.action === 'hint' && entry.terminalCommand) {
      setDraft('')
      setHintCopied(false)
      setTerminalHint({ name: entry.name, command: entry.terminalCommand })
      return
    }
    if (!activeTrigger) return
    const spaced = draft[activeTrigger.end] === ' '
    const { value, cursor } = replaceTrigger(draft, activeTrigger, spaced ? `/${entry.name}` : `/${entry.name} `)
    setSkillsOnly(false)
    setDraft(value)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  /** The composer's `@` button: types an `@` at the cursor, which opens the file picker. */
  function mentionFile() {
    const textarea = textareaRef.current
    const at = textarea?.selectionStart ?? draft.length
    const spaced = at > 0 && !/\s/.test(draft[at - 1]!) ? ' @' : '@'
    const value = draft.slice(0, at) + spaced + draft.slice(textarea?.selectionEnd ?? at)
    const cursor = at + spaced.length
    setDraft(value)
    updateTrigger(value, cursor)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  /** The composer's skills button: opens the skill list. A skill must open the prompt, so what is typed follows it. */
  function pickSkill() {
    const existing = /^\s*\/\S*/.exec(draft)
    const value = existing ? draft : draft.trim() ? `/ ${draft.trimStart()}` : '/'
    const cursor = existing ? existing[0].length : 1
    setDraft(value)
    updateTrigger(value, cursor)
    setDismissedTriggerKey(null)
    setSkillsOnly(true)
    setActiveIndex(0)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(cursor, cursor)
    })
  }

  function copyTerminalHint() {
    if (!terminalHint) return
    void navigator.clipboard?.writeText(terminalHint.command).then(() => setHintCopied(true))
  }

  function toggleModelMenu() {
    const next = !modelMenuOpen
    setModelMenuOpen(next)
    setModeMenuOpen(false)
    setConfirmFullAuto(false)
    if (next && panel.models.length === 0) listModels(panel.id)
  }

  function toggleModeMenu() {
    setModeMenuOpen((open) => !open)
    setModelMenuOpen(false)
    setConfirmFullAuto(false)
  }

  function pickMode(mode: PermissionMode) {
    if (mode === 'full-auto') {
      setConfirmFullAuto(true)
      return
    }
    setPermissionMode(panel.id, mode)
    setModeMenuOpen(false)
    setConfirmFullAuto(false)
  }

  function togglePicker() {
    const next = !pickerOpen
    setPickerOpen(next)
    setEditingId(null)
    if (next) listSessions(panel.agent)
  }

  function startRename(sessionId: string, currentName: string) {
    setEditingId(sessionId)
    setEditingName(currentName)
  }

  function commitRename(sessionId: string) {
    renameSession(sessionId, editingName)
    setEditingId(null)
  }

  /** Attaches pasted or dropped image files as chips; anything else is turned away with a reason. */
  function attachFiles(files: File[]) {
    if (files.length === 0) return
    if (panel.capabilities?.images === false) {
      setAttachError(`${AGENT_NAMES[panel.agent]} doesn't accept images.`)
      return
    }
    const { accepted, rejected } = acceptImages(files)
    setAttachError(rejected.length > 0 ? rejected.join(' ') : null)
    void Promise.all(accepted.map(readImage)).then((read) => {
      const added = read.filter((image): image is ImageAttachment => image !== null)
      if (added.length > 0) setImages((current) => [...current, ...added])
    })
  }

  const hasProcessingRecording = panelRecordings.some((pack) => pack.status === 'processing')

  useEffect(() => {
    if (!queuedForRecording || hasProcessingRecording) return
    setQueuedForRecording(false)
    // Only auto-send if a recording actually became ready (discard/error cancels the queue).
    if (panelRecordings.some((pack) => pack.status === 'ready')) {
      void send()
    }
  }, [queuedForRecording, hasProcessingRecording, panelRecordings])

  const hasAttachments =
    images.length > 0 ||
    panelAnnotations.length > 0 ||
    panelLogs.length > 0 ||
    panelRecordings.length > 0 ||
    attachedManualEditsList.length > 0 ||
    panelFrames.length > 0

  async function send() {
    const prompt = draft.trim()
    if (!prompt && !hasAttachments) return
    if (hasProcessingRecording) {
      setQueuedForRecording(true)
      return
    }
    const bareCommand = !hasAttachments ? /^\/([^\s]+)$/.exec(prompt) : null
    if (bareCommand) {
      const entry = allCommands.find((c) => c.name === bareCommand[1])
      if (entry && (entry.action === 'map' || entry.action === 'hint')) {
        applyCommand(entry)
        return
      }
    }
    let promptBody = formatPromptWithLogs(prompt, panelLogs)
    promptBody = formatPromptWithManualEdits(promptBody, attachedManualEditsList)
    promptBody = formatPromptWithFrames(promptBody, panelFrames)
    const recordingImages: ImageAttachment[] = []
    if (panelRecordings.length > 0) {
      const isAgy = panel.agent === 'antigravity'
      const mentionPaths: Record<string, string> = {}
      for (const pack of panelRecordings) {
        if (isAgy) {
          if (project) mentionPaths[pack.id] = await window.harness.recording.prepareAgy(project, pack.id)
        } else {
          // Claude receives inline base64 image blocks; Codex writes them for `localImage`.
          for (const kf of pack.keyframes) {
            if (recordingImages.length >= MAX_CONTEXT_PACK_KEYFRAMES) break
            if (!kf.dataUrl) continue
            const converted = imageFromDataUrl(`${pack.id}-${kf.filename}`, kf.dataUrl)
            if (converted) recordingImages.push(converted)
          }
        }
      }
      promptBody = formatPromptWithRecordings(promptBody, panelRecordings, {
        mentionPaths,
        includePaths: isAgy,
      })
    }
    const loggedRecordings = panelRecordings.map(toLoggedRecording)
    const baseImages = [...images, ...recordingImages]
    if (panelAnnotations.length > 0) {
      const budget = Math.max(0, MAX_ANNOTATION_IMAGES - baseImages.length)
      const { snapshotGroups, cropAnnotations } = planAnnotationImages(panelAnnotations, budget)
      const snapshots: ImageAttachment[] = []
      for (const group of snapshotGroups) {
        const marked = await markupSnapshot(group.snapshot, group.annotations)
        if (marked) snapshots.push(marked)
      }
      for (const annotation of cropAnnotations) {
        const crop = await cropRegion(
          annotation.snapshot,
          annotation.rect,
          annotation.viewport,
          `annotation-${annotation.id}-crop.png`,
        )
        if (crop) snapshots.push(crop)
      }
      const batch = panelAnnotations.map(({ panelId: _panelId, status: _status, ...rest }) => rest)
      sendPrompt(
        panel.id,
        formatAnnotationsPrompt(promptBody, panelAnnotations),
        [...baseImages, ...snapshots],
        batch,
        loggedRecordings,
      )
      markAnnotationsSent(panelAnnotations.map((annotation) => annotation.id))
    } else {
      sendPrompt(panel.id, promptBody, baseImages, [], loggedRecordings)
    }
    setDraft('')
    setImages(() => [])
    if (panelLogs.length > 0) clearAttachedLogs(panel.id)
    if (panelRecordings.length > 0) clearAttachedRecordings(panel.id)
    if (attachedActiveManualFrames.length > 0) resetManualCanvasEdits(panel.id, attachedActiveManualFrames)
    if (panelFrames.length > 0) clearAttachedFrames(panel.id)
    setAttachError(null)
    setTrigger(null)
    setTerminalHint(null)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (activeTrigger && menuCount > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((safeActiveIndex + 1) % menuCount)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((safeActiveIndex - 1 + menuCount) % menuCount)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setDismissedTriggerKey(triggerKey)
        return
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault()
        if (activeTrigger.kind === 'file') {
          const picked = fileMatches[safeActiveIndex]
          if (picked) applyFile(picked)
        } else {
          const picked = commandMatches[safeActiveIndex]
          if (picked) applyCommand(picked)
        }
        return
      }
    } else if (activeTrigger && event.key === 'Escape') {
      event.preventDefault()
      setDismissedTriggerKey(triggerKey)
      return
    }
    if (event.key === 'Escape' && panel.working) {
      event.preventDefault()
      interruptTurn(panel.id)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <section
      className="agent-panel"
      aria-label={`${AGENT_NAMES[panel.agent]} Agent Panel`}
      data-focused={focused}
      onMouseDown={() => focusPanel(panel.id)}
      onKeyDown={(event) => {
        // Esc anywhere in the panel stops the turn, unless a field or menu takes it first.
        if (event.key !== 'Escape' || event.defaultPrevented || !panel.working) return
        if ((event.target as HTMLElement).closest('input, textarea, [role="menu"]')) return
        event.preventDefault()
        interruptTurn(panel.id)
      }}
    >
      <header className="panel-header">
        <button
          className="session-trigger"
          aria-haspopup="menu"
          aria-expanded={pickerOpen}
          title="Switch Session"
          onClick={togglePicker}
        >
          <span className="session-title">{headerTitle}</span>
          <ChevronDown aria-hidden="true" />
        </button>
        <div className="panel-badges">
          {overlap && (
            <span className="panel-badge overlap" role="status" aria-label={`Overlap: ${overlap}`} title={overlap}>
              Overlap
            </span>
          )}
          {panel.capabilities && isUntestedVersion(panel.agent, panel.capabilities.version) && (
            <span
              className="panel-badge"
              role="status"
              title={`${panel.capabilities.agentName} ${panel.capabilities.version ?? '(no version reported)'} hasn't been tested with Harness. Tested: ${TESTED_VERSIONS[panel.agent].join(', ')}.`}
            >
              Untested version
            </span>
          )}
        </div>
        <div className="panel-header-actions">
          <div className="popover-anchor">
            <button
              type="button"
              className="icon-button"
              aria-label="More actions"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              title="More"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <Ellipsis aria-hidden="true" />
            </button>
            {moreOpen && (
              <div
                className="menu menu-right panel-more-menu"
                role="menu"
                aria-label="More actions"
                onKeyDown={(event) => event.key === 'Escape' && setMoreOpen(false)}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    newSession(panel.id)
                    setMoreOpen(false)
                  }}
                >
                  New session
                </button>
                <button type="button" role="menuitem" className="menu-item" onClick={() => closePanel(panel.id)}>
                  Close panel
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Minimize panel"
            title="Minimize to Tray"
            onClick={() => minimizePanel(panel.id)}
          >
            <Minus aria-hidden="true" />
          </button>
        </div>
      </header>
      {pickerOpen && (
        <div className="session-picker" role="menu" aria-label="Sessions">
          <button
            className="session-new"
            role="menuitem"
            onClick={() => {
              newSession(panel.id)
              setPickerOpen(false)
            }}
          >
            New session
          </button>
          {unsentChats.length > 0 && (
            <ul className="session-list" aria-label="Drafts">
              {unsentChats.map((chat) => (
                <li key={chat.panelId} className="session-item">
                  <button
                    type="button"
                    className="session-row"
                    role="menuitem"
                    onClick={() => {
                      openDraft(panel.id, chat.panelId)
                      setPickerOpen(false)
                    }}
                  >
                    <span className="session-name">
                      <span className="session-draft-tag">Draft</span>
                      {draftLabel(
                        drafts[chat.panelId],
                        allAnnotations.filter((a) => a.panelId === chat.panelId && a.status !== 'sent').length,
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {sessionsLoading && <div className="session-status">Loading sessions…</div>}
          {sessionsError && <div className="session-status error">{sessionsError}</div>}
          {!sessionsLoading && !sessionsError && sessions.length === 0 && (
            <div className="session-status">No previous sessions in this folder.</div>
          )}
          <ul className="session-list">
            {sessions.map((session) => {
              const displayName = sessionNames[session.sessionId] ?? session.name
              const isEditing = editingId === session.sessionId
              return (
                <li key={session.sessionId} className="session-item">
                  {isEditing ? (
                    <form
                      className="session-rename-form"
                      onSubmit={(event) => {
                        event.preventDefault()
                        commitRename(session.sessionId)
                      }}
                    >
                      <input
                        aria-label="Session name"
                        value={editingName}
                        autoFocus
                        onChange={(event) => setEditingName(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') setEditingId(null)
                        }}
                      />
                      <button type="submit" className="ghost">
                        Save
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        className={`session-row${panel.sessionId === session.sessionId ? ' current' : ''}`}
                        role="menuitem"
                        onClick={() => {
                          resumeSession(panel.id, session.sessionId)
                          setPickerOpen(false)
                        }}
                      >
                        <span className="session-name">{displayName}</span>
                      </button>
                      <button
                        className="icon-button session-rename"
                        aria-label={`Rename ${displayName}`}
                        title="Rename"
                        onClick={() => startRename(session.sessionId, displayName)}
                      >
                        <Pencil aria-hidden="true" />
                      </button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <div className="messages" aria-live="polite">
        {panel.items.map((item) => {
          switch (item.kind) {
            case 'user': {
              const parsed = parseAnnotationsPrompt(item.text)
              return (
                <div key={item.id} className="message user">
                  {item.images && (
                    <div className="message-images">
                      {item.images.map((image, index) => (
                        <img key={index} src={imageSrc(image)} alt={image.name} />
                      ))}
                    </div>
                  )}
                  {parsed.annotations.length > 0 && (
                    <ul className="message-annotations" aria-label="Sent annotations">
                      {parsed.annotations.map((annotation) => (
                        <li key={annotation.id} className="message-annotation-pill" tabIndex={0}>
                          <span className="annotation-badge">#{annotation.id}</span>
                          <span className="message-annotation-popover" role="tooltip">
                            <span className="message-annotation-selector">{annotation.selector}</span>
                            {annotation.source && <span className="message-annotation-source">{annotation.source}</span>}
                            <span className="message-annotation-comment">{annotation.comment}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {parsed.prompt && <div className="message-user-text">{parsed.prompt}</div>}
                </div>
              )
            }
            case 'recordings':
              return (
                <ul key={item.id} className="recording-chips message-recordings" aria-label="Sent clips">
                  {item.recordings.map((pack) => (
                    <li key={pack.id}>
                      <RecordingChip
                        pack={pack}
                        readOnly
                        onToggleKeep={() => void setRecordingKept(pack.id, !pack.kept)}
                      />
                    </li>
                  ))}
                </ul>
              )
            case 'assistant':
              return (
                <div key={item.id} className="message assistant" data-streaming={item.streaming}>
                  <Markdown remarkPlugins={[remarkGfm]}>{item.text}</Markdown>
                </div>
              )
            case 'tools':
              return <ToolGroup key={item.id} calls={item.calls} live={panel} />
            case 'diff':
              return <DiffBlock key={item.id} files={item.files} onReview={() => !item.reviewed && reviewDiff(panel.id, item.id)} />
            case 'usage':
              return (
                <div key={item.id} className="message usage" role="status" data-level={item.level}>
                  {usageNotice(AGENT_NAMES[panel.agent], item.level, item.resetsAt, formatResetTime)}
                </div>
              )
            case 'error':
              return (
                <div key={item.id} className="message error" role="alert">
                  {item.text}
                  {item.needsSignIn && <Reconnect agent={panel.agent} />}
                </div>
              )
            case 'interrupted':
              return (
                <div key={item.id} className="message interrupted">
                  Interrupted
                </div>
              )
          }
        })}
        {panel.permissions.map((request) => (
          <PermissionCard
            key={request.requestId}
            agentName={AGENT_NAMES[panel.agent]}
            request={request}
            onAnswer={(decision) => respondToPermission(panel.id, request.requestId, decision)}
          />
        ))}
        {panel.working && panel.permissions.length === 0 && (
          <div className="working shimmer">{panel.interrupting ? 'Stopping…' : 'Working…'}</div>
        )}
        <div ref={messagesEnd} />
      </div>

      <div
        className="composer"
        data-dragging={draggingFiles}
        onDragOver={(event) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setDraggingFiles(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDraggingFiles(false)
        }}
        onDrop={(event) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          setDraggingFiles(false)
          attachFiles([...event.dataTransfer.files])
        }}
      >
        {panel.queue.length > 0 && (
          <QueuedPrompts
            queue={panel.queue}
            held={panel.queueHeld}
            onEdit={(id, text) => editQueuedPrompt(panel.id, id, text)}
            onCancel={(id) => cancelQueuedPrompt(panel.id, id)}
          />
        )}
        {terminalHint && (
          <div className="terminal-hint" role="status">
            <span className="terminal-hint-text">
              Run <code>/{terminalHint.name}</code> in your terminal: <code>{terminalHint.command}</code>
            </span>
            <div className="terminal-hint-actions">
              <button type="button" className="ghost" onClick={copyTerminalHint}>
                {hintCopied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" className="ghost" aria-label="Dismiss hint" onClick={() => setTerminalHint(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}
        {activeTrigger?.kind === 'file' && (
          <div ref={suggestionsRef} className="composer-suggestions" role="listbox" aria-label="Files">
            {fileMatches.length === 0 ? (
              <div className="session-status">No matching files.</div>
            ) : (
              fileMatches.map((file, index) => (
                <button
                  key={file}
                  type="button"
                  role="option"
                  aria-selected={index === safeActiveIndex}
                  className={`composer-suggestion-item${index === safeActiveIndex ? ' active' : ''}`}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    applyFile(file)
                  }}
                >
                  <span className="suggestion-path">{file}</span>
                </button>
              ))
            )}
          </div>
        )}
        {activeTrigger?.kind === 'command' && (
          <div ref={suggestionsRef} className="composer-suggestions" role="listbox" aria-label={skillsOnly ? 'Skills' : 'Commands'}>
            {commandMatches.length === 0 ? (
              <div className="session-status">
                {!panel.commandsListed
                  ? `Loading ${skillsOnly ? 'skills' : 'commands'}…`
                  : `No matching ${skillsOnly ? 'skills' : 'commands'}.`}
              </div>
            ) : (
              commandMatches.map((entry, index) => (
                <button
                  key={entry.name}
                  type="button"
                  role="option"
                  aria-selected={index === safeActiveIndex}
                  className={`composer-suggestion-item${index === safeActiveIndex ? ' active' : ''}`}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    applyCommand(entry)
                  }}
                >
                  <span className="suggestion-row">
                    <span className="suggestion-name">/{entry.name}</span>
                    {entry.action === 'map' && <span className="suggestion-badge">Harness</span>}
                    {entry.action === 'hint' && <span className="suggestion-badge">terminal</span>}
                    {entry.action === 'pass' && entry.kind === 'skill' && <span className="suggestion-badge">skill</span>}
                  </span>
                  {entry.description && <span className="suggestion-desc">{entry.description}</span>}
                </button>
              ))
            )}
          </div>
        )}
        <AttachmentChips images={images} error={attachError} onRemove={(index) => setImages((current) => removeImage(current, index))} />
        {sentPins.length > 0 && (
          <div className="sent-pins-wrap" role="region" aria-label="Sent pins">
            <div className="sent-pins-header">
              <span className="sent-pins-title">
                {sentPins.length} sent {sentPins.length === 1 ? 'pin' : 'pins'}
              </span>
              <button type="button" className="ghost sent-pins-resolve-all" onClick={() => resolveAllAnnotations(panel.id)}>
                Resolve all
              </button>
            </div>
            <ul className="annotation-chips" aria-label="Unresolved pins">
              {sentPins.map((pin) => {
                const detached = Boolean(detachedPinIds[pin.id])
                return (
                  <li key={pin.id} className={`annotation-chip sent${detached ? ' detached' : ''}`}>
                    <span className="annotation-badge">#{pin.id}</span>
                    {detached && (
                      <span className="panel-badge detached-badge" title="Anchor element no longer exists">
                        Detached
                      </span>
                    )}
                    <span
                      className="annotation-selector"
                      title={pin.kind === 'element' && pin.source ? `${pin.selector} (${pin.source})` : pin.selector}
                    >
                      {pin.selector}
                    </span>
                    <button
                      type="button"
                      className="ghost sent-pin-resolve"
                      aria-label={`Resolve annotation ${pin.id}`}
                      onClick={() => resolveAnnotation(pin.id)}
                    >
                      Resolve
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {panelAnnotations.length > 0 && (
          <div className="annotation-chips-wrap">
            <ul className="annotation-chips" aria-label="Annotations">
              {panelAnnotations.map((annotation) => (
                <li key={annotation.id} className="annotation-chip">
                  <span className="annotation-badge">#{annotation.id}</span>
                  <span
                    className="annotation-selector"
                    title={annotation.kind === 'element' && annotation.source ? `${annotation.selector} (${annotation.source})` : annotation.selector}
                  >
                    {annotation.selector}
                  </span>
                  <span className="annotation-comment" title={annotation.comment}>
                    {annotation.comment}
                  </span>
                  {otherPanels.length > 0 && (
                    <select
                      className="annotation-chip-move"
                      aria-label={`Move annotation ${annotation.id} to`}
                      value=""
                      onChange={(event) => {
                        if (event.target.value) moveAnnotation(annotation.id, event.target.value)
                      }}
                    >
                      <option value="">Move…</option>
                      {otherPanels.map((other) => (
                        <option key={other.id} value={other.id}>
                          {panelOptionLabel(labelState, other, dockHidden || minimizedPanelIds.includes(other.id))}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="ghost attachment-remove"
                    aria-label={`Remove annotation ${annotation.id}`}
                    onClick={() => removeAnnotation(annotation.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="annotation-delivery-actions">
              {otherPanels.length > 0 && panelAnnotations.length > 1 && (
                <select
                  className="annotation-delivery-select"
                  aria-label="Move all annotations to"
                  value=""
                  onChange={(event) => {
                    if (event.target.value) moveAllAnnotations(panel.id, event.target.value)
                  }}
                >
                  <option value="">Move all to…</option>
                  {otherPanels.map((other) => (
                    <option key={other.id} value={other.id}>
                      {panelOptionLabel(labelState, other, dockHidden || minimizedPanelIds.includes(other.id))}
                    </option>
                  ))}
                </select>
              )}
              <select
                className="annotation-delivery-select"
                aria-label="Send to new Session"
                value=""
                onChange={(event) => {
                  const agent = event.target.value as AgentId | ''
                  if (agent) sendAnnotationsToNewSession(panel.id, agent)
                }}
              >
                <option value="">Send to new Session…</option>
                {(Object.keys(AGENT_NAMES) as AgentId[]).map((id) => (
                  <option key={id} value={id}>
                    {AGENT_NAMES[id]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        {crashOffer && (
          <div className="crash-offer-chip" role="alert">
            <button type="button" className="crash-offer-action" onClick={() => attachCrashOffer(panel.id)}>
              <span className="error-dot" aria-hidden="true" />
              <span>App crashed: attach?</span>
            </button>
            <button
              type="button"
              className="ghost attachment-remove"
              aria-label="Dismiss crash offer"
              onClick={() => dismissCrashOffer(panel.id)}
            >
              ×
            </button>
          </div>
        )}
        {panelRecordings.length > 0 && (
          <ul className="recording-chips" aria-label="Recordings">
            {panelRecordings.map((pack) => (
              <li key={pack.id}>
                <RecordingChip
                  pack={pack}
                  queued={queuedForRecording}
                  onToggleKeep={() => void setRecordingKept(pack.id, !pack.kept)}
                  onRemove={() => {
                    if (pack.status === 'processing') setQueuedForRecording(false)
                    void discardRecording(panel.id, pack.id)
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {panelLogs.length > 0 && (
          <ul className="log-chips" aria-label="Attached logs">
            {panelLogs.map((chip) => (
              <li key={chip.id} className={`log-chip${chip.isCrash ? ' crash' : ''}`}>
                <span className="log-chip-label" title={chip.text}>
                  {chip.label}
                </span>
                <button
                  type="button"
                  className="ghost attachment-remove"
                  aria-label={`Remove ${chip.label}`}
                  onClick={() => removeAttachedLog(panel.id, chip.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {panelFrames.length > 0 && (
          <ul className="frame-chips" aria-label="Attached frames">
            {panelFrames.map((file) => {
              const name = file.replace(/^design\//, '')
              return (
                <li key={file} className="frame-chip">
                  <span className="frame-chip-label" title={file}>
                    Frame: {name}
                  </span>
                  <button
                    type="button"
                    className="ghost attachment-remove"
                    aria-label={`Detach frame ${name}`}
                    onClick={() => detachFrame(panel.id, file)}
                  >
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {(offeredManualEditFrames.length > 0 || attachedActiveManualFrames.length > 0) && (
          <ul className="manual-edit-chips" aria-label="Manual Canvas edits">
            {offeredManualEditFrames.map((frame) => {
              const count = pendingEditsByFrame.get(frame)?.length ?? 0
              const label = formatManualEditsLabel(frame, count)
              return (
                <li key={frame} className="manual-edit-chip">
                  <button
                    type="button"
                    className="manual-edit-chip-action"
                    onClick={() => attachManualEdits(panel.id, frame)}
                    title="Click to attach manual edits to your next prompt"
                  >
                    {label}
                  </button>
                </li>
              )
            })}
            {attachedActiveManualFrames.map((frame) => {
              const count = pendingEditsByFrame.get(frame)?.length ?? 0
              const label = formatManualEditsLabel(frame, count)
              return (
                <li key={frame} className="manual-edit-chip attached">
                  <span className="manual-edit-chip-label">{label}</span>
                  <button
                    type="button"
                    className="ghost attachment-remove"
                    aria-label={`Detach manual edits for ${frame}`}
                    onClick={() => detachManualEdits(panel.id, frame)}
                  >
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <textarea
          ref={textareaRef}
          aria-label="Prompt"
          placeholder={`Ask ${AGENT_NAMES[panel.agent]}…`}
          value={draft}
          rows={3}
          onChange={(event) => {
            const next = event.target.value
            setDraft(next)
            updateTrigger(next, event.target.selectionStart ?? next.length)
          }}
          onClick={(event) => updateTrigger(event.currentTarget.value, event.currentTarget.selectionStart ?? event.currentTarget.value.length)}
          onKeyDown={onKeyDown}
          onPaste={(event) => {
            const files = [...event.clipboardData.files]
            if (files.length === 0) return
            event.preventDefault()
            attachFiles(files)
          }}
        />
        <div className="composer-controls">
          <div className="composer-left">
            <button
              type="button"
              className="composer-icon mention-trigger"
              aria-label="Mention a file"
              title="Mention a file (@)"
              onClick={mentionFile}
            >
              <AtSign aria-hidden="true" />
            </button>
            <button
              type="button"
              className="composer-icon"
              aria-label="Use a skill"
              title={`Use a ${AGENT_NAMES[panel.agent]} skill (/)`}
              onClick={pickSkill}
            >
              <SquareSlash aria-hidden="true" />
            </button>
          </div>
          <div className="composer-right">
            <div className="composer-popover-anchor">
              <button
                type="button"
                className="model-trigger"
                aria-haspopup="menu"
                aria-expanded={modelMenuOpen}
                title="Model and effort"
                onClick={toggleModelMenu}
              >
                {modelButtonText}
              </button>
              {modelMenuOpen && (
                <div
                  className="composer-menu composer-menu-right"
                  role="menu"
                  aria-label="Model and effort"
                  onMouseLeave={() => setHoveredModelId(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setModelMenuOpen(false)
                      setHoveredModelId(null)
                    }
                  }}
                >
                  {modelsLoading && panel.models.length === 0 && <div className="session-status">Loading models…</div>}
                  {!modelsLoading && panel.models.length === 0 && (
                    <div className="session-status">Using Agent default model.</div>
                  )}
                  {panel.models.map((m) => {
                    const isCurrent = selectedModel?.id === m.id
                    const showEfforts = hoveredModelId === m.id && m.efforts.length > 0
                    const currentModelEffort = isCurrent ? activeEffort : (m.defaultEffort ?? m.efforts[0])
                    return (
                      <div
                        key={m.id}
                        className="model-menu-row"
                        onMouseEnter={() => setHoveredModelId(m.id)}
                        onFocus={() => setHoveredModelId(m.id)}
                      >
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          className={`composer-menu-item model-row-button${isCurrent ? ' current' : ''}`}
                          onClick={() => {
                            setModel(panel.id, m.id)
                            if (m.efforts.length === 0) setModelMenuOpen(false)
                          }}
                        >
                          <span className="model-row-label">{m.label}</span>
                          {m.efforts.length > 0 && <ChevronRight className="model-row-chevron" aria-hidden="true" />}
                        </button>
                        {showEfforts && (
                          <div className="effort-submenu" role="menu" aria-label={`${m.label} effort`}>
                            {m.efforts.map((level) => (
                              <button
                                key={level}
                                type="button"
                                role="menuitemradio"
                                aria-checked={currentModelEffort === level}
                                className={`composer-menu-item${currentModelEffort === level ? ' current' : ''}`}
                                onClick={() => {
                                  setModel(panel.id, m.id)
                                  setEffort(panel.id, level)
                                  setModelMenuOpen(false)
                                  setHoveredModelId(null)
                                }}
                              >
                                {capitalize(level)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="composer-popover-anchor">
              <button
                type="button"
                className={`composer-icon mode-trigger${settings.permissionMode === 'full-auto' ? ' danger' : ''}`}
                aria-label={`Permission mode: ${currentMode.label}`}
                aria-haspopup="menu"
                aria-expanded={modeMenuOpen}
                title={`Permission mode: ${currentMode.label}`}
                onClick={toggleModeMenu}
              >
                {settings.permissionMode === 'full-auto' ? <ShieldAlert aria-hidden="true" /> : <Shield aria-hidden="true" />}
              </button>
              {modeMenuOpen && (
                <div
                  className="composer-menu composer-menu-right"
                  role="menu"
                  aria-label="Permission mode"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setModeMenuOpen(false)
                      setConfirmFullAuto(false)
                    }
                  }}
                >
                  {confirmFullAuto ? (
                    <div className="full-auto-confirm">
                      <p>Enable Full auto? {AGENT_NAMES[panel.agent]} will run edits and commands without asking.</p>
                      <div className="full-auto-actions">
                        <button type="button" className="pill" onClick={() => setConfirmFullAuto(false)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="pill primary"
                          onClick={() => {
                            setPermissionMode(panel.id, 'full-auto')
                            setModeMenuOpen(false)
                            setConfirmFullAuto(false)
                          }}
                        >
                          Enable Full auto
                        </button>
                      </div>
                    </div>
                  ) : (
                    PERMISSION_MODES.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={settings.permissionMode === m.value}
                        className={`composer-menu-item${settings.permissionMode === m.value ? ' current' : ''}`}
                        onClick={() => pickMode(m.value)}
                      >
                        <span className="mode-item-label">{m.label}</span>
                        <span className="mode-item-desc">{m.description}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            {panel.working && (
              <button
                type="button"
                className="round-button stop"
                aria-label="Stop"
                title={panel.interrupting ? 'Stopping…' : 'Stop (Esc)'}
                onClick={() => interruptTurn(panel.id)}
                disabled={panel.interrupting}
              >
                <Square aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              className="round-button send"
              aria-label="Send"
              onClick={send}
              disabled={!draft.trim() && !hasAttachments}
              title={panel.working ? 'Queues until the current turn ends' : 'Send (Enter)'}
            >
              <ArrowUp aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
