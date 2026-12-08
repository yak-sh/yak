import {
  browserHosts,
  EXTENSION_UNAVAILABLE,
  extensionAddress,
  MACHINE_BROWSER_PROTOCOL,
  MACHINE_CAPACITY,
  packet,
} from './machine-wire.ts'

type Socket = WebSocket & {
  serializeAttachment(value: string): void
  deserializeAttachment(): string | null
}
type State = {
  acceptWebSocket(socket: Socket, tags?: string[]): void
  getWebSockets(tag?: string): Socket[]
}

type Upgrade = (accept: (socket: Socket) => void, protocol?: string) => Response

type MachineRelay = {
  fetch(req: Request): Response
  webSocketMessage(socket: Socket, raw: string | ArrayBuffer): void
  webSocketClose(socket: Socket): void
  webSocketError(socket: Socket): void
}

// This object's routes are private. The door verifies the machine credential
// before passing the attach request. A browser socket carries a single CDP
// session, with both ends dropped together when either goes away.
export let machineRelay = (
  state: State,
  upgrade: Upgrade,
  report: (error: Error) => void,
): MachineRelay => {
  let machine = () =>
    state.getWebSockets('machine')
      .find((socket) => socket.readyState == WebSocket.OPEN)
  let sessions = () => state.getWebSockets('session')
  let tell = (socket: WebSocket, message: string) => {
    try {
      socket.send(message)
    } catch {
      report(new Error('Machine browser relay could not send a frame'))
      socket.close(1011, 'Relay closed')
    }
  }
  let end = (id: string) => {
    for (let socket of state.getWebSockets(id)) {
      socket.close(1000, 'Browser closed')
    }
    let peer = machine()
    if (peer) tell(peer, JSON.stringify({ kind: 'close', id }))
    return new Response(null, { status: 204 })
  }
  return {
    fetch(req: Request) {
      let { pathname, searchParams } = new URL(req.url)
      if (pathname == '/attach') {
        for (let socket of state.getWebSockets()) {
          socket.close(1000, 'Machine reconnected')
        }
        return upgrade(
          (socket) => state.acceptWebSocket(socket, ['machine']),
          MACHINE_BROWSER_PROTOCOL,
        )
      }
      let id = searchParams.get('id')
      if (!id || id.length != 36) return new Response(null, { status: 400 })
      if (pathname == '/close') return end(id)
      let peer = machine()
      if (!peer) return new Response(null, { status: 503 })
      let hosts = searchParams.getAll('host')
      let extension = searchParams.get('extension') ?? undefined
      if (
        pathname != '/open' || !browserHosts(hosts) ||
        extension != null && !extensionAddress(extension)
      ) {
        return new Response(null, { status: 400 })
      }
      if (sessions().length >= MACHINE_CAPACITY) {
        return new Response(null, { status: 429 })
      }
      return upgrade((socket) => {
        state.acceptWebSocket(socket, ['session', id])
        socket.serializeAttachment(id)
        tell(peer, JSON.stringify({ kind: 'open', id, hosts, extension }))
      })
    },
    webSocketMessage(socket: Socket, raw: string | ArrayBuffer) {
      if (socket === machine()) {
        let message = packet(raw)
        if (!message || message.kind == 'open') return
        // A run's socket may already be closing while the machine's frames
        // for it are still in flight.
        for (let target of state.getWebSockets(message.id)) {
          if (target.readyState != WebSocket.OPEN) continue
          if (message.kind == 'data') tell(target, message.data)
          else if (message.reason == 'extension') {
            target.close(EXTENSION_UNAVAILABLE, 'Extension unavailable')
          } else target.close(1000, 'Browser closed')
        }
      } else {
        let id = socket.deserializeAttachment()
        let peer = machine()
        if (id && peer && typeof raw == 'string') {
          tell(peer, JSON.stringify({ kind: 'data', id, data: raw }))
        } else {
          socket.close(1011, 'Machine unavailable')
        }
      }
    },
    webSocketClose(socket: Socket) {
      let id = socket.deserializeAttachment()
      if (id) {
        let peer = machine()
        if (peer) tell(peer, JSON.stringify({ kind: 'close', id }))
      } else if (!machine()) {
        for (let target of sessions()) {
          target.close(1011, 'Machine disconnected')
        }
      }
      socket.close()
    },
    webSocketError(socket: Socket) {
      report(new Error('Machine browser relay socket failed'))
      socket.close(1011, 'Relay closed')
    },
  }
}
