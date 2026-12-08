import puppeteer, {
  type Browser,
  type ConnectionTransport,
} from '@cloudflare/puppeteer'
import { EXTENSION_DOWNLOAD, EXTENSION_UNAVAILABLE } from './machine-wire.ts'
import { BrowserActionError } from './mod.ts'
import type { Sessions } from './session.ts'

export type Relay = { fetch(req: Request): Promise<Response> }

export let machineSessions = (
  relay: Relay,
  mint: () => string,
  hosts: string[] = [],
  extension?: string,
): Sessions<Browser> => {
  let sockets = new Map<string, { socket: WebSocket; ended: Promise<number> }>()
  let call = (path: string, id: string, signal?: AbortSignal) =>
    relay.fetch(
      new Request(
        `https://machine-browser${path}?${new URLSearchParams([
          ['id', id],
          ...path == '/open'
            ? [
              ...hosts.map((host) => ['host', host]),
              ...extension ? [['extension', extension]] : [],
            ]
            : [],
        ])}`,
        { headers: { upgrade: 'websocket' }, signal },
      ),
    )
  let disconnect = (socket?: WebSocket) => {
    if (socket?.readyState == WebSocket.OPEN) {
      socket.close(1000, 'Browser closed')
    }
  }
  let release = async (id: string) => {
    let socket = sockets.get(id)?.socket
    sockets.delete(id)
    try {
      let response = await call('/close', id)
      if (!response.ok) {
        throw new Error(
          `Machine browser release returned HTTP ${response.status}`,
        )
      }
    } catch (error) {
      // The relay owns release. Closing our socket also lets it clean up
      // if it processed the request but the response was cut off.
      await Promise.resolve().then(() => disconnect(socket)).catch(() => {})
      throw error
    }
  }
  return {
    // The extension download and cold Chromium start happen after the relay
    // opens its socket. Give them their own budget without slowing other runs.
    ...extension
      ? {
        opening: {
          connect: EXTENSION_DOWNLOAD + 5_000,
          total: EXTENSION_DOWNLOAD + 8_000,
        },
      }
      : {},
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
      // The machine can fail before connect starts (while the run saves its
      // allocation). Keep the close code even in that case.
      let { promise: ended, resolve } = Promise.withResolvers<number>()
      socket.addEventListener('close', ({ code }) => resolve(code), {
        once: true,
      })
      ;(socket as WebSocket & { accept(): void }).accept()
      sockets.set(id, { socket, ended })
      return id
    },
    connect: (id, signal) => {
      let { socket, ended } = sockets.get(id)!
      let transport: ConnectionTransport = {
        send: (data) => socket.send(data),
        close: () => disconnect(socket),
      }
      let abort = () => transport.close()
      signal.addEventListener('abort', abort, { once: true })
      socket.addEventListener(
        'message',
        (event) => transport.onmessage?.(event.data),
      )
      socket.addEventListener('close', () => transport.onclose?.())
      socket.addEventListener('error', () => transport.onclose?.())
      let closed = ended.then((code) => {
        if (code == EXTENSION_UNAVAILABLE) {
          throw new BrowserActionError(
            'The browser machine could not download or unpack the extension. Give it an HTTPS URL for a ZIP the machine can reach.',
          )
        }
        throw new Error('The browser machine closed the connection')
      })
      let connecting = socket.readyState != WebSocket.OPEN
        ? closed
        : Promise.race([
          closed,
          puppeteer.connect({
            transport,
            defaultViewport: null,
            protocolTimeout: extension ? EXTENSION_DOWNLOAD + 5_000 : 5_000,
          }),
        ])
      return connecting
        .finally(() => signal.removeEventListener('abort', abort))
    },
    release,
  }
}
