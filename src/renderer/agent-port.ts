import { AGENT_PORT_MESSAGE, type HostToRenderer, type RendererToHost } from '../shared/protocol'

// Main posts the Agent host port once the page has loaded; messages sent before then wait here.
let port: MessagePort | null = null
const pending: RendererToHost[] = []
const listeners = new Set<(message: HostToRenderer) => void>()

window.addEventListener('message', (event) => {
  if (event.data !== AGENT_PORT_MESSAGE || !event.ports[0]) return
  port = event.ports[0]
  port.onmessage = ({ data }) => listeners.forEach((listener) => listener(data as HostToRenderer))
  for (const message of pending.splice(0)) port.postMessage(message)
})

export function sendToHost(message: RendererToHost): void {
  if (port) port.postMessage(message)
  else pending.push(message)
}

export function onHostMessage(listener: (message: HostToRenderer) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
