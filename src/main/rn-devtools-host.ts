// Main-process WebSocket host for React Native `react-devtools-core` on port 8097 (P2.14).
// Uses Node built-ins (node:http + node:crypto) for a minimal RFC 6455 server with zero extra deps.
import { createHash } from 'node:crypto'
import http, { type IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { AndroidElementInfo } from '../shared/android-uia'
import {
  matchRnNodeToAndroidElement,
  parseRnDevtoolsMessage,
  RN_DEVTOOLS_PORT,
  type RnComponentMatch,
  type RnDevtoolsNode,
  type RnDevtoolsTree,
} from '../shared/react-native-devtools'

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024
const MAX_CONTROL_PAYLOAD_BYTES = 125

export interface RnDevtoolsHostOptions {
  port?: number
  host?: string
  onStatusChange?(connected: boolean): void
}

export interface RnDevtoolsHost {
  start(): Promise<{ port: number; listening: boolean }>
  stop(): Promise<void>
  getPort(): number
  isListening(): boolean
  isConnected(): boolean
  getTree(): RnDevtoolsTree | null
  matchElement(element: AndroidElementInfo): RnComponentMatch | null
  reset(): void
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length
  let header: Buffer
  if (len < 126) {
    header = Buffer.alloc(2)
    header[0] = 0x80 | opcode
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | opcode
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | opcode
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

function decodeWsFrames(
  buf: Buffer,
  onFrame: (fin: boolean, opcode: number, payload: Buffer) => void,
): { rest: Buffer; overflow: boolean } {
  let offset = 0
  while (offset + 2 <= buf.length) {
    const first = buf[offset]!
    const second = buf[offset + 1]!
    const fin = (first & 0x80) !== 0
    const opcode = first & 0x0f
    const masked = (second & 0x80) !== 0
    let payloadLen = second & 0x7f
    let headerLen = 2

    if (payloadLen === 126) {
      if (offset + 4 > buf.length) break
      payloadLen = buf.readUInt16BE(offset + 2)
      headerLen = 4
    } else if (payloadLen === 127) {
      if (offset + 10 > buf.length) break
      const bigLen = buf.readBigUInt64BE(offset + 2)
      if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
        return { rest: Buffer.alloc(0), overflow: true }
      }
      payloadLen = Number(bigLen)
      headerLen = 10
    }

    if (payloadLen > MAX_PAYLOAD_BYTES) {
      return { rest: Buffer.alloc(0), overflow: true }
    }

    const maskLen = masked ? 4 : 0
    const frameEnd = offset + headerLen + maskLen + payloadLen
    if (frameEnd > buf.length) break

    const payloadStart = offset + headerLen + maskLen
    const payload = Buffer.from(buf.subarray(payloadStart, frameEnd))
    if (masked) {
      const mask = buf.subarray(offset + headerLen, offset + headerLen + 4)
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] = payload[i]! ^ mask[i & 3]!
      }
    }

    onFrame(fin, opcode, payload)
    offset = frameEnd
  }
  return { rest: buf.subarray(offset), overflow: false }
}

function sendText(socket: Duplex, text: string): void {
  if (socket.destroyed || !socket.writable) return
  try {
    socket.write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')))
  } catch {
    // socket closing
  }
}

/** Creates a local WebSocket server hosting the React Native devtools protocol on port 8097. */
export function createRnDevtoolsHost(options: RnDevtoolsHostOptions = {}): RnDevtoolsHost {
  const configuredPort = options.port ?? RN_DEVTOOLS_PORT
  const host = options.host ?? '127.0.0.1'

  let actualPort = configuredPort
  let server: http.Server | null = null
  let listening = false
  let startPromise: Promise<{ port: number; listening: boolean }> | null = null
  const sockets = new Set<Duplex>()
  const nodesById = new Map<number, RnDevtoolsNode>()
  const pathOverrides = new Map<number, string[]>()
  let tree: RnDevtoolsTree | null = null

  const emitConnectedIfChanged = (prevConnected: boolean) => {
    const nextConnected = sockets.size > 0
    if (nextConnected !== prevConnected) options.onStatusChange?.(nextConnected)
  }

  const handleMessage = (socket: Duplex, raw: string) => {
    const parsed = parseRnDevtoolsMessage(raw)
    if (!parsed) return
    if (parsed.type === 'tree') {
      nodesById.clear()
      pathOverrides.clear()
      for (const node of parsed.nodes) {
        nodesById.set(node.id, node)
      }
      tree = { nodes: parsed.nodes, updatedAt: Date.now() }
      return
    }
    if (parsed.type === 'operations') {
      for (const removedId of parsed.removedIds) {
        nodesById.delete(removedId)
        pathOverrides.delete(removedId)
      }
      for (const node of parsed.added) {
        nodesById.set(node.id, node)
        sendText(
          socket,
          JSON.stringify({
            event: 'inspectElement',
            payload: {
              id: node.id,
              rendererID: node.rendererId ?? parsed.rendererId,
              forceFullData: true,
              requestID: node.id,
            },
          }),
        )
      }
      tree = { nodes: [...nodesById.values()], updatedAt: Date.now() }
      return
    }
    if (parsed.type === 'inspected') {
      const prev = nodesById.get(parsed.node.id)
      nodesById.set(parsed.node.id, {
        ...prev,
        ...parsed.node,
        parentId: prev ? prev.parentId : parsed.node.parentId,
        displayName: parsed.node.displayName || prev?.displayName || '',
        ...(parsed.node.source || prev?.source ? { source: parsed.node.source ?? prev?.source } : {}),
        ...(parsed.node.testId || prev?.testId ? { testId: parsed.node.testId ?? prev?.testId } : {}),
        ...(parsed.node.bounds || prev?.bounds ? { bounds: parsed.node.bounds ?? prev?.bounds } : {}),
      })
      if (parsed.componentPath.length > 0) {
        pathOverrides.set(parsed.node.id, parsed.componentPath)
      }
      tree = { nodes: [...nodesById.values()], updatedAt: Date.now() }
    }
  }

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const key = req.headers['sec-websocket-key']
    if (typeof key !== 'string' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }

    const accept = createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )

    const prevConnected = sockets.size > 0
    sockets.add(socket)
    emitConnectedIfChanged(prevConnected)

    let pending: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0)
    let fragChunks: Buffer[] = []
    let fragBytes = 0

    const cleanup = () => {
      if (!sockets.has(socket)) return
      const wasConnected = sockets.size > 0
      sockets.delete(socket)
      emitConnectedIfChanged(wasConnected)
    }

    const onChunk = (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk])
      let shouldDestroy = false
      const { rest, overflow } = decodeWsFrames(pending, (fin, opcode, payload) => {
        if (shouldDestroy) return
        if (opcode === 0x1 || opcode === 0x0) {
          if (opcode === 0x1) {
            fragChunks = []
            fragBytes = 0
          }
          fragBytes += payload.length
          if (fragBytes > MAX_PAYLOAD_BYTES) {
            shouldDestroy = true
            return
          }
          fragChunks.push(payload)
          if (fin) {
            const full = fragChunks.length === 1 ? fragChunks[0]! : Buffer.concat(fragChunks)
            fragChunks = []
            fragBytes = 0
            handleMessage(socket, full.toString('utf8'))
          }
        } else if (opcode === 0x8) {
          try {
            socket.write(encodeWsFrame(0x8, Buffer.alloc(0)))
          } catch {
            // socket already closing
          }
          socket.end()
        } else if (opcode === 0x9) {
          if (payload.length > MAX_CONTROL_PAYLOAD_BYTES) {
            shouldDestroy = true
            return
          }
          try {
            socket.write(encodeWsFrame(0xa, payload))
          } catch {
            // socket already closing
          }
        }
      })
      if (overflow || shouldDestroy) {
        socket.destroy()
        return
      }
      pending = rest
    }

    socket.on('data', onChunk)
    socket.on('error', () => {
      socket.destroy()
      cleanup()
    })
    socket.on('close', cleanup)
    if (pending.length > 0) {
      onChunk(Buffer.alloc(0))
    }
  }

  return {
    start() {
      if (listening) return Promise.resolve({ port: actualPort, listening: true })
      if (startPromise) return startPromise

      startPromise = new Promise((resolve) => {
        const srv = http.createServer((_req, res) => {
          res.writeHead(200, { 'Content-Type': 'text/plain' })
          res.end('Harness React Native DevTools Host')
        })
        srv.on('upgrade', handleUpgrade)
        srv.once('error', () => {
          // Port 8097 may already be held by Metro/standalone DevTools; degrade gracefully.
          listening = false
          server = null
          startPromise = null
          resolve({ port: configuredPort, listening: false })
        })
        srv.listen(configuredPort, host, () => {
          const addr = srv.address()
          if (addr && typeof addr === 'object') {
            actualPort = addr.port
          }
          server = srv
          listening = true
          resolve({ port: actualPort, listening: true })
        })
      })

      return startPromise
    },

    async stop() {
      for (const socket of sockets) {
        socket.destroy()
      }
      const hadClients = sockets.size > 0
      sockets.clear()
      emitConnectedIfChanged(hadClients)

      const srv = server
      server = null
      listening = false
      startPromise = null
      if (!srv) return
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    },

    getPort: () => actualPort,
    isListening: () => listening,
    isConnected: () => sockets.size > 0,
    getTree: () => tree,
    matchElement: (element) => matchRnNodeToAndroidElement(tree, element, pathOverrides),

    reset() {
      nodesById.clear()
      pathOverrides.clear()
      tree = null
    },
  }
}
