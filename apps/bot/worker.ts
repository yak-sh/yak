type Environment = { BOX: { fetch: (url: string) => Promise<Response> } }

// /work.json is the only path routed here. A visitor supplies no part of
// the machine request, and tunnel diagnostics stay on the server.
export default {
  async fetch(request: Request, env: Environment) {
    if (request.method != 'GET' && request.method != 'HEAD') {
      return new Response(null, {
        status: 405,
        headers: { allow: 'GET, HEAD' },
      })
    }
    let work = await env.BOX.fetch('http://localhost/bot/work')
    if (!work.ok) throw new Error(`Work feed unavailable (${work.status})`)
    return new Response(request.method == 'HEAD' ? null : work.body, {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    })
  },
}
