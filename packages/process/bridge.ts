// A WebSocket carried from a caller to a server on a Unix socket: the server's
// side is opened first, then the caller's, and each frame is passed across.
import { denoUpgrade } from '@yaks/api'
import { Agent, WebSocket } from '#platform/http'

// A close code a peer may send; the rest only report how a socket ended.
let sendable = (code: number) =>
  code == 1000 || (code >= 3000 && code < 5000) ? code : undefined

/** Join `request`'s socket to the server at `path`, calling `done` once either
 * side has closed. */
export let bridge = async (
  path: string,
  request: Request,
  headers: Headers,
  done: () => void,
): Promise<Response> => {
  let url = new URL(request.url)
  url.protocol = 'ws:'
  let given = [...headers].filter(([name]) =>
    !name.startsWith('sec-websocket-')
  )
  let agent = new Agent({ connect: { socketPath: path } })
  let there = new WebSocket(url, {
    dispatcher: agent,
    headers: Object.fromEntries(given),
  })
  there.binaryType = 'arraybuffer'
  // What the server says before the caller's side is open waits for it.
  let early: (string | ArrayBuffer)[] | undefined = []
  let pass = (data: string | ArrayBuffer) => void early!.push(data)
  there.addEventListener('message', (e) => pass(e.data))
  let ended = () => {
    void agent.close()
    done()
  }
  await new Promise<void>((yes, no) => {
    there.addEventListener('open', () => yes(), { once: true })
    there.addEventListener('close', () => {
      no(new Error(`${url.pathname} opened no socket`))
      ended()
    }, { once: true })
  })
  let { socket: here, response } = denoUpgrade(request)
  let open = () => {
    for (let data of early ?? []) here.send(data as string)
    early = undefined
    pass = (data) => {
      if (here.readyState == 1) here.send(data as string)
    }
    if (there.readyState > 1) here.close?.()
  }
  here.addEventListener('open', open)
  here.addEventListener('message', (e) => {
    let { data } = e as MessageEvent
    if (there.readyState == 1) there.send(data)
  })
  here.addEventListener('close', (e) => {
    there.close?.(sendable((e as CloseEvent).code))
  })
  there.addEventListener('close', (e) => {
    if (here.readyState == 1) here.close?.(sendable(e.code))
  })
  return response
}
