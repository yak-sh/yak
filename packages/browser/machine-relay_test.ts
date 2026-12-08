import { equal, test } from '@yaks/testing'
import { machineRelay } from './machine-relay.ts'
import {
  EXTENSION_UNAVAILABLE,
  MACHINE_BROWSER_PROTOCOL,
  packet,
} from './machine-wire.ts'

type Socket = Parameters<ReturnType<typeof machineRelay>['webSocketMessage']>[0]

test('the machine relay keeps CDP in its run and closes it when the controller leaves', () => {
  let sockets = new Map<Socket, string[]>()
  let received = new Map<Socket, string[]>()
  let closed = new Map<Socket, number | undefined>()
  let open: Socket
  let relay = machineRelay({
    acceptWebSocket: (socket, tags = []) => sockets.set(socket, tags),
    getWebSockets: (tag) =>
      [...sockets].flatMap(([socket, tags]) =>
        !tag || tags.includes(tag) ? [socket] : []
      ),
  }, (accept, protocol) => {
    let id: string | null = null
    let inbox: string[] = []
    let socket = {
      readyState: WebSocket.OPEN,
      send: (message: string) => inbox.push(message),
      close: (code?: number) => {
        sockets.delete(socket)
        closed.set(socket, code)
      },
      serializeAttachment: (value: string) => id = value,
      deserializeAttachment: () => id,
    } as unknown as Socket
    received.set(socket, inbox)
    open = socket
    accept(socket)
    return new Response(null, {
      headers: protocol ? { 'sec-websocket-protocol': protocol } : {},
    })
  }, (error) => {
    throw error
  })
  let request = (path: string) =>
    relay.fetch(new Request('https://relay.test' + path))
  let hosts = ['checks.yaks.app']
  let openRun = (id: string) => request('/open?host=' + hosts[0] + '&id=' + id)
  let id = crypto.randomUUID()
  let other = crypto.randomUUID()
  equal(openRun(id).status, 503)
  equal(
    request('/attach').headers.get('sec-websocket-protocol'),
    MACHINE_BROWSER_PROTOCOL,
  )
  let machine = open!
  openRun(id)
  let first = open!
  let build = 'https://checks.yaks.app/extension.zip'
  request(
    `/open?host=${hosts[0]}&extension=${encodeURIComponent(build)}&id=${other}`,
  )
  let second = open!
  equal(openRun(crypto.randomUUID()).status, 429)
  equal(
    request('/open?host=checks.yaks.app&extension=http://a.test/x.zip&id=' + id)
      .status,
    400,
  )
  relay.webSocketMessage(first, '{"id":1,"method":"Browser.getVersion"}')
  relay.webSocketMessage(
    machine,
    JSON.stringify({ kind: 'data', id, data: '{"id":1,"result":{}}' }),
  )
  equal(received.get(first), ['{"id":1,"result":{}}'])
  equal(received.get(second), [])
  ;(second as { readyState: number }).readyState = WebSocket.CLOSING
  relay.webSocketMessage(
    machine,
    JSON.stringify({ kind: 'data', id: other, data: 'late' }),
  )
  equal(received.get(second), [])
  ;(second as { readyState: number }).readyState = WebSocket.OPEN
  relay.webSocketClose(first)
  equal(received.get(machine)!.map(packet), [
    { kind: 'open', id, hosts },
    { kind: 'open', id: other, hosts, extension: build },
    { kind: 'data', id, data: '{"id":1,"method":"Browser.getVersion"}' },
    { kind: 'close', id },
  ])
  relay.webSocketMessage(
    machine,
    JSON.stringify({ kind: 'close', id: other, reason: 'extension' }),
  )
  equal(closed.get(second), EXTENSION_UNAVAILABLE)
  openRun(id)
  let third = open!
  request('/attach')
  equal(sockets.has(third), false)
})
