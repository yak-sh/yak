import puppeteer, {
  type Browser,
  type ConnectionTransport,
} from '@cloudflare/puppeteer'
import { BrowserActionError } from './mod.ts'
import type { Sessions } from './session.ts'

export type Relay = { fetch(req: Request): Promise<Response> }

export let machineSessions = (
  relay: Relay,
  mint: () => string,
  hosts: string[] = [],
): Sessions<Browser> => {
  let sockets = new Map<string, WebSocket>()
  let call = (path: string, id: string, signal?: AbortSignal) =>
    relay.fetch(
      new Request(
        `https://machine-browser${path}?${new URLSearchParams([
          ['id', id],
          ...path == '/open' ? hosts.map((host) => ['host', host]) : [],
        ])}`,
        { headers: { upgrade: 'websocket' }, signal },
      ),
    )
  let release = async (id: string) => {
    sockets.get(id)?.close(1000, 'Browser closed')
    sockets.delete(id)
    await call('/close', id)
  }
  return {
    acquire: async (signal) => {
      let id = mint()
      let response = await call('/open', id, signal)
      let socket = (response as Response & { webSocket?: WebSocket }).webSocket
      if (!socket) {
        if (response.status == 429) {
          throw new BrowserActionError(
            'The machine’s browsers are busy. Close a run or try again when one is free.',
          )
        }
        throw new Error('The space’s browser machine is offline')
      }
      ;(socket as WebSocket & { accept(): void }).accept()
      sockets.set(id, socket)
      return id
    },
    connect: (id, signal) => {
      let socket = sockets.get(id)!
      let transport: ConnectionTransport = {
        send: (data) => socket.send(data),
        close: () => socket.close(1000, 'Browser closed'),
      }
      let abort = () => transport.close()
      signal.addEventListener('abort', abort, { once: true })
      socket.addEventListener(
        'message',
        (event) => transport.onmessage?.(event.data),
      )
      socket.addEventListener('close', () => transport.onclose?.())
      socket.addEventListener('error', () => transport.onclose?.())
      return puppeteer.connect({
        transport,
        defaultViewport: null,
        protocolTimeout: 5_000,
      })
        .finally(() => signal.removeEventListener('abort', abort))
    },
    release,
  }
}
