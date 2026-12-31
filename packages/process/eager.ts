// A request and its answer over a Unix socket, where the answer leaves as it is
// made. An HTTP server sends a response from its event loop, so one made on a
// busy thread waits for that thread's next turn; a socket write goes at once.
// One exchange a connection, each way a line of JSON.
import { createConnection, createServer } from '#platform'

type Socket = ReturnType<typeof createConnection>

// The first line `socket` sends, or null where it closed before a whole one.
let line = (socket: Socket): Promise<string | null> =>
  new Promise((resolve, reject) => {
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (more: string) => {
      let end = more.indexOf('\n')
      if (end < 0) text += more
      else resolve(text + more.slice(0, end))
    })
    socket.once('close', () => resolve(null))
    socket.on('error', reject)
  })

/** Answer each exchange at `path` with `handler`. What it throws is answered
 * 500, naming the error. */
export let eagerServe = async (
  path: string,
  handler: (request: Request) => Response | Promise<Response>,
): Promise<{ close: () => Promise<void> }> => {
  let open = new Set<Socket>()
  let answer = async (socket: Socket) => {
    let said = await line(socket)
    if (said == null) return
    let status = 500, body: string
    try {
      let { url, headers, body: sent } = JSON.parse(said)
      let response = await handler(
        new Request(url, { method: 'POST', headers, body: sent }),
      )
      body = await response.text()
      status = response.status
    } catch (error) {
      let { name, message } = error as Error
      body = JSON.stringify({ error: name, message })
    }
    socket.end(JSON.stringify({ status, body }) + '\n')
  }
  let server = createServer((socket: Socket) => {
    open.add(socket)
    socket.once('close', () => open.delete(socket))
    // The other end going is no failure: nobody is left to tell.
    void answer(socket).catch(() => socket.destroy())
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(path, () => resolve())
  })
  return {
    close: () =>
      new Promise((done) => {
        server.close(() => done())
        for (let socket of open) socket.destroy()
      }),
  }
}

/** POST a request to the {@link eagerServe} at `path`. Where nobody is there to
 * answer it fails as a fetch does (@yaks/process/http `unreachable`). */
export let eagerFetch =
  (path: string) => async (request: Request): Promise<Response> => {
    let body = await request.text()
    request.signal.throwIfAborted()
    let socket = createConnection({ path })
    let abort = () => socket.destroy()
    request.signal.addEventListener('abort', abort, { once: true })
    let gone = (code?: unknown) =>
      new TypeError(`nobody answered at ${path}`, {
        cause: { code: code ?? 'UND_ERR_SOCKET' },
      })
    try {
      let { url, headers } = request
      socket.write(
        JSON.stringify({ url, headers: [...headers], body }) + '\n',
      )
      let said = await line(socket).catch((error) => {
        throw gone((error as { code?: unknown }).code)
      })
      request.signal.throwIfAborted()
      if (said == null) throw gone()
      let answer = JSON.parse(said)
      return new Response(answer.body, { status: answer.status })
    } finally {
      request.signal.removeEventListener('abort', abort)
      socket.destroy()
    }
  }
