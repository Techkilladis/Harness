import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import {
  mapBrowserKeyToAndroidKeyCode,
  type AndroidDeviceInfo,
  type AndroidStageStatus,
} from '../../shared/android-stage'

interface AndroidStageViewportProps {
  device: AndroidDeviceInfo
  status: AndroidStageStatus
  reason: string | null
  videoSize: { width: number; height: number } | null
  canvasRef?: RefObject<HTMLCanvasElement | null>
  hidden?: boolean
}

/**
 * Renders the Android scrcpy H.264 stream onto a canvas using WebCodecs VideoDecoder
 * and forwards pointer/keyboard input back to the device control socket (P2.11).
 */
export function AndroidStageViewport({
  device,
  status,
  reason,
  videoSize,
  canvasRef: externalCanvasRef,
  hidden = false,
}: AndroidStageViewportProps) {
  const internalCanvasRef = useRef<HTMLCanvasElement>(null)
  const canvasRef = externalCanvasRef ?? internalCanvasRef
  const pointerDownRef = useRef(false)
  const sizeRef = useRef({ width: videoSize?.width ?? 1080, height: videoSize?.height ?? 2400 })

  useEffect(() => {
    if (videoSize?.width && videoSize?.height) {
      sizeRef.current = videoSize
    }
  }, [videoSize])

  useEffect(() => {
    if (typeof VideoDecoder === 'undefined') return
    let decoder: VideoDecoder | null = null
    let configured = false
    let configBytes: Uint8Array | null = null

    const ensureConfigured = (dec: VideoDecoder) => {
      if (configured) return
      dec.configure({ codec: 'avc1.42E01F', optimizeForLatency: true })
      configured = true
    }

    const ensureDecoder = () => {
      if (decoder && decoder.state !== 'closed') return decoder
      decoder = new VideoDecoder({
        output: (frame) => {
          const canvas = canvasRef.current
          if (canvas) {
            if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
              canvas.width = frame.displayWidth
              canvas.height = frame.displayHeight
              sizeRef.current = { width: frame.displayWidth, height: frame.displayHeight }
            }
            const ctx = canvas.getContext('2d')
            ctx?.drawImage(frame, 0, 0)
          }
          frame.close()
        },
        error: () => {
          configured = false
        },
      })
      return decoder
    }

    const off = window.harness.androidStage.onVideoPacket((packet) => {
      try {
        const dec = ensureDecoder()
        if (packet.isConfig) {
          // Cache Annex-B SPS/PPS bytes to prepend onto the next keyframe.
          configBytes = packet.data
          configured = false
          ensureConfigured(dec)
          return
        }
        ensureConfigured(dec)
        let payload = packet.data
        if (packet.isKeyFrame && configBytes && configBytes.length > 0) {
          const merged = new Uint8Array(configBytes.length + packet.data.length)
          merged.set(configBytes, 0)
          merged.set(packet.data, configBytes.length)
          payload = merged
        }
        const chunk = new EncodedVideoChunk({
          type: packet.isKeyFrame ? 'key' : 'delta',
          timestamp: Number(packet.pts),
          data: payload,
        })
        dec.decode(chunk)
      } catch {
        // Ignore malformed/unsupported chunks; next keyframe recovers.
      }
    })

    return () => {
      off()
      if (decoder && decoder.state !== 'closed') {
        try {
          decoder.close()
        } catch {
          // already closed
        }
      }
    }
  }, [device.id])

  const emitTouch = (action: 'down' | 'move' | 'up', event: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const nx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const ny = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    window.harness.androidStage.sendInput({
      type: 'touch',
      action,
      nx,
      ny,
      width: sizeRef.current.width,
      height: sizeRef.current.height,
    })
  }

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    pointerDownRef.current = true
    emitTouch('down', event)
  }

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!pointerDownRef.current) return
    emitTouch('move', event)
  }

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!pointerDownRef.current) return
    pointerDownRef.current = false
    emitTouch('up', event)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const keyCode = mapBrowserKeyToAndroidKeyCode(event.key)
    if (keyCode !== null) {
      event.preventDefault()
      window.harness.androidStage.sendInput({ type: 'key', action: 'down', keyCode })
      window.harness.androidStage.sendInput({ type: 'key', action: 'up', keyCode })
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      window.harness.androidStage.sendInput({ type: 'text', text: event.key })
    }
  }

  const statusText =
    status === 'booting'
      ? `Booting ${device.label} headlessly…`
      : status === 'connecting'
        ? `Connecting scrcpy to ${device.label}…`
        : status === 'error'
          ? `Android error: ${reason ?? 'failed to connect'}`
          : status === 'disconnected'
            ? `Disconnected from ${device.label}${reason ? ` (${reason})` : ''}`
            : null

  return (
    <div
      className="android-stage-host"
      data-status={status}
      hidden={hidden}
      style={hidden ? { display: 'none' } : undefined}
    >
      {statusText && (
        <div className="android-stage-notice" role="status">
          {statusText}
        </div>
      )}
      <canvas
        ref={canvasRef}
        className="android-stage-canvas"
        aria-label={`Android screen: ${device.label}`}
        tabIndex={0}
        width={videoSize?.width ?? 360}
        height={videoSize?.height ?? 640}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      />
    </div>
  )
}
