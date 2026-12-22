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
