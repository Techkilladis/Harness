// The Capture host utilityProcess (P3.1): receives typed requests over a MessagePort and builds Context Packs.
import type { CaptureHostToMain, MainToCaptureHost } from '../shared/recording'
import { buildContextPack } from './context-pack'

function serve(port: Electron.MessagePortMain): void {
  const send = (message: CaptureHostToMain) => port.postMessage(message)

  port.on('message', async ({ data }) => {
    const message = data as MainToCaptureHost
    if (message.type !== 'build-pack') return
    try {
      const pack = await buildContextPack({
        captureId: message.captureId,
        capturesDir: message.capturesDir,
        ...(message.modelsDir ? { modelsDir: message.modelsDir } : {}),
        durationSec: message.durationSec,
        ...(message.url ? { url: message.url } : {}),
        ...(message.videoBytes ? { videoBytes: message.videoBytes } : {}),
        ...(message.wavBytes ? { wavBytes: message.wavBytes } : {}),
        ...(message.stillFrames ? { stillFrames: message.stillFrames } : {}),
        ...(message.events ? { events: message.events } : {}),
        ...(message.transcript ? { transcript: message.transcript } : {}),
        ...(message.hooksFailed ? { hooksFailed: message.hooksFailed } : {}),
        ...(message.physicalTouchesNotCaptured ? { physicalTouchesNotCaptured: message.physicalTouchesNotCaptured } : {}),
      })
      send({ type: 'pack-ready', requestId: message.requestId, pack })
    } catch (error) {
      send({
        type: 'pack-error',
        requestId: message.requestId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
  port.start()
}

process.parentPort.on('message', ({ ports }) => {
  for (const port of ports) serve(port)
})
