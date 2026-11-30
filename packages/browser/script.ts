type Fetch = (req: Request) => Promise<Response>

type Sessions = {
  issue(id: string): Promise<string>
  open(ref: string): Promise<string | undefined>
}

let BASE = '/v1/devtools/browser'
let sessionId = (id: unknown): id is string =>
  typeof id == 'string' && /^[\w-]+$/.test(id)

/** A script opens browsers and drives only the sessions this binding opened
 * for it. A reference can be verified even when a later fetch reaches a
 * different service isolate. */
export let scriptBrowser =
  (fetch: Fetch, sessions: Sessions): Fetch => async (req) => {
    let url = new URL(req.url)
    let lost = () => new Response(null, { status: 404 })
    if (url.origin != 'https://fake.host') return lost()
    if (url.pathname == BASE && req.method == 'POST') {
      let reply = await fetch(req)
      if (!reply.ok) return reply
      let body = await reply.json() as { sessionId?: unknown }
      if (!sessionId(body.sessionId)) {
        throw new Error('Browser Run returned no session')
      }
      let headers = new Headers(reply.headers)
      headers.delete('content-length')
      headers.delete('content-encoding')
      return Response.json({
        ...body,
        sessionId: await sessions.issue(body.sessionId),
      }, {
        status: reply.status,
        headers,
      })
    }
    if (
      req.method != 'GET' ||
      req.headers.get('upgrade')?.toLowerCase() != 'websocket'
    ) {
      return lost()
    }
    if (
      url.pathname == BASE && url.searchParams.size == 1 &&
      url.searchParams.has('browser')
    ) {
      return await fetch(req)
    }
    if (url.search || !url.pathname.startsWith(BASE + '/')) return lost()
    let ref = url.pathname.slice(BASE.length + 1)
    if (!/^[\w.-]{1,512}$/.test(ref)) return lost()
    let id = await sessions.open(ref)
    if (!sessionId(id)) return lost()
    url.pathname = BASE + '/' + id
    return await fetch(new Request(url, req))
  }
