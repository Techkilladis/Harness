import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { isServing } from './server-probe'

describe('isServing', () => {
  it('is true while a server answers, whatever the status, and false once it stops', async () => {
    const server = createServer((_request, response) => {
      response.statusCode = 404
      response.end()
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`

    expect(await isServing(url)).toBe(true)
    await new Promise((done) => server.close(done))
    expect(await isServing(url)).toBe(false)
  })

  it('is false for something that is not a web URL', async () => {
    expect(await isServing('about:blank')).toBe(false)
  })
})
