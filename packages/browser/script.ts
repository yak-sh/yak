type Fetch = (req: Request) => Promise<Response>

let BASE = '/v1/devtools/browser'

/** A script opens browsers and drives only the sessions this binding opened
 * for it. A provider session id from another run has no authority here. */
export let scriptBrowser = (fetch: Fetch): Fetch => {
  let held = new Set<string>()
  return async (req) => {
    let url = new URL(req.url)
    if (url.origin != 'https://fake.host') {
      return new Response(null, { status: 404 })
    }
    if (url.pathname == BASE && req.method == 'POST') {
      let reply = await fetch(req)
      if (reply.ok) {
        let { sessionId } = await reply.clone().json() as {
          sessionId?: unknown
        }
        if (typeof sessionId == 'string' && /^[\w-]+$/.test(sessionId)) {
          held.add(sessionId)
        }
      }
      return reply
    }
    if (
      req.method == 'GET' &&
      req.headers.get('upgrade')?.toLowerCase() == 'websocket'
    ) {
      if (
        url.pathname == BASE && url.searchParams.size == 1 &&
        url.searchParams.has('browser')
      ) {
        return await fetch(req)
      }
      if (
        !url.search && url.pathname.startsWith(BASE + '/') &&
        held.has(url.pathname.slice(BASE.length + 1))
      ) return await fetch(req)
    }
    return new Response(null, { status: 404 })
  }
}
