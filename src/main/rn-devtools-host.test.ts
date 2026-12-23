import { randomBytes } from 'node:crypto'
import http from 'node:http'
import type { Duplex } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createRnDevtoolsHost } from './rn-devtools-host'

function sendMaskedFrame(socket: Duplex, fin: boolean, opcode: number, payload: Buffer): void {
  const mask = randomBytes(4)
  const masked = Buffer.from(payload)
  for (let i = 0; i < masked.length; i += 1) {
    masked[i] = masked[i]! ^ mask[i & 3]!
  }
  const first = (fin ? 0x80 : 0x00) | (opcode & 0x0f)
  let header: Buffer
  if (payload.length < 126) {
    header = Buffer.alloc(2)
    header[0] = first
    header[1] = 0x80 | payload.length
  } else {
    header = Buffer.alloc(4)
    header[0] = first
    header[1] = 0x80 | 126
    header.writeUInt16BE(payload.length, 2)
  }
  socket.write(Buffer.concat([header, mask, masked]))
}

function sendMaskedText(socket: Duplex, text: string): void {
  sendMaskedFrame(socket, true, 0x1, Buffer.from(text, 'utf8'))
}

function connectWs(port: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        'Sec-WebSocket-Version': '13',
      },
    })
    req.on('upgrade', (_res, socket) => resolve(socket))
    req.on('error', reject)
    req.end()
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('Timed out waiting for condition')
}

describe('createRnDevtoolsHost', () => {
  it('accepts a WebSocket client, stores RN tree and inspectedElement, and matches Android elements', async () => {
    const statuses: boolean[] = []
    const host = createRnDevtoolsHost({
      port: 0,
      onStatusChange: (connected) => statuses.push(connected),
    })
    const started = await host.start()
    expect(started.listening).toBe(true)
    expect(started.port).toBeGreaterThan(0)

    const socket = await connectWs(started.port)
    try {
      await waitFor(() => host.isConnected())
      expect(statuses).toEqual([true])

      sendMaskedText(
        socket,
        JSON.stringify({
          event: 'harness:rnTree',
          payload: {
            nodes: [
              { id: 1, parentId: null, displayName: 'App' },
              {
                id: 2,
                parentId: 1,
                displayName: 'Pressable',
                testID: 'increment-button',
                source: { fileName: 'test/fixtures/android-rn/App.tsx', lineNumber: 17 },
              },
            ],
          },
        }),
      )

      await waitFor(() => host.getTree()?.nodes.length === 2)
      const match = host.matchElement({
        resourceId: 'com.harness.fixture:id/increment-button',
        className: 'android.widget.Button',
        text: 'Increment',
        rect: { x: 100, y: 200, width: 200, height: 80 },
        ancestorPath: [],
      })
      expect(match).toEqual({
        componentPath: ['App', 'Pressable'],
        componentName: 'Pressable',
        source: 'test/fixtures/android-rn/App.tsx:17',
        testId: 'increment-button',
      })

      sendMaskedText(
        socket,
        JSON.stringify({
          event: 'inspectedElement',
          payload: {
            value: {
              id: 2,
              displayName: 'Pressable',
              owners: [{ displayName: 'Card' }, { displayName: 'App' }],
              props: { data: { testID: 'increment-button' } },
              source: { fileName: 'test/fixtures/android-rn/App.tsx', lineNumber: 20 },
            },
          },
        }),
      )
      await waitFor(() => host.matchElement({
        resourceId: 'com.harness.fixture:id/increment-button',
        className: 'android.widget.Button',
        text: 'Increment',
        rect: { x: 100, y: 200, width: 200, height: 80 },
        ancestorPath: [],
      })?.source === 'test/fixtures/android-rn/App.tsx:20')

      const updated = host.matchElement({
        resourceId: 'com.harness.fixture:id/increment-button',
        className: 'android.widget.Button',
        text: 'Increment',
        rect: { x: 100, y: 200, width: 200, height: 80 },
        ancestorPath: [],
      })
      expect(updated?.componentPath).toEqual(['App', 'Card', 'Pressable'])
    } finally {
      socket.destroy()
      await host.stop()
    }
  })

  it('degrades gracefully when the port is already in use', async () => {
    const first = createRnDevtoolsHost({ port: 0 })
    const started = await first.start()
    expect(started.listening).toBe(true)

    const second = createRnDevtoolsHost({ port: started.port })
    const secondStarted = await second.start()
    expect(secondStarted.listening).toBe(false)

    await second.stop()
    await first.stop()
  })

  it('reassembles fragmented text frames, parses operations, sends inspectElement, and preserves parentId', async () => {
    const host = createRnDevtoolsHost({ port: 0 })
    const started = await host.start()
    const socket = await connectWs(started.port)
    const serverMessages: string[] = []
    socket.on('data', (chunk: Buffer) => {
      if (chunk.length >= 2 && (chunk[0]! & 0x0f) === 0x1) {
        let len = chunk[1]! & 0x7f
        let offset = 2
        if (len === 126) {
          len = chunk.readUInt16BE(2)
          offset = 4
        }
        serverMessages.push(chunk.subarray(offset, offset + len).toString('utf8'))
      }
    })

    try {
      const encode = (s: string) => [s.length, ...[...s].map((ch) => ch.codePointAt(0)!)]
      const table = encode('App')
      const opsPayload = JSON.stringify({
        event: 'operations',
        payload: [1, 1, table.length, ...table, 1, 1, 11, 1, 0, 1, 0, 1, 2, 5, 1, 0, 1, 0],
      })
      const mid = Math.floor(opsPayload.length / 2)
      sendMaskedFrame(socket, false, 0x1, Buffer.from(opsPayload.slice(0, mid), 'utf8'))
      sendMaskedFrame(socket, true, 0x0, Buffer.from(opsPayload.slice(mid), 'utf8'))

      await waitFor(() => host.getTree()?.nodes.some((n) => n.id === 2) === true)
      await waitFor(() => serverMessages.some((m) => m.includes('"event":"inspectElement"')))

      sendMaskedText(
        socket,
        JSON.stringify({
          event: 'inspectedElement',
          payload: {
            value: {
              id: 2,
              displayName: 'App',
              source: { fileName: 'App.tsx', lineNumber: 4 },
            },
          },
        }),
      )
      await waitFor(() => host.getTree()?.nodes.find((n) => n.id === 2)?.source?.lineNumber === 4)
      expect(host.getTree()?.nodes.find((n) => n.id === 2)?.parentId).toBe(1)
    } finally {
      socket.destroy()
      await host.stop()
    }
  })
})
