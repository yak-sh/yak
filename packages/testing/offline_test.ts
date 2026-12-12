import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import { ok, test } from './mod.ts'
import { offline } from './offline.ts'

test('offline refuses outside hosts and passes this machine', async () => {
  let sent: string[] = []
  class Socket {
    constructor(public url: string | URL) {}
  }
  let scope = {
    fetch: (input: RequestInfo | URL) => {
      sent.push(String(input instanceof Request ? input.url : input))
      return Promise.resolve(new Response('ok'))
    },
    WebSocket: Socket as unknown as typeof WebSocket,
  }
  let restore = offline(scope)
  await scope.fetch('http://127.0.0.1:9/a')
  await scope.fetch(new Request('https://shop.test/b'))
  await assertRejects(
    () => scope.fetch('https://api.openai.com/v1/images'),
    TypeError,
    'api.openai.com',
  )
  assertThrows(() => new scope.WebSocket('wss://api.openai.com/v1'), TypeError)
  ok(new scope.WebSocket('ws://localhost:1/') instanceof Socket)
  ok(new Socket('wss://other.test/') instanceof scope.WebSocket)
  restore()
  await scope.fetch('https://api.openai.com/')
  assertEquals(sent, [
    'http://127.0.0.1:9/a',
    'https://shop.test/b',
    'https://api.openai.com/',
  ])
})
