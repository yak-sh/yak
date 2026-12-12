type Environment = { BOX: { fetch: (url: string) => Promise<Response> } }

// Draft previews ask the worker about every path. A 404 serves the app file.
export default {
  async fetch(request: Request, env: Environment) {
    if (!new URL(request.url).pathname.endsWith('/work.json')) {
      return new Response(null, { status: 404 })
    }
    if (request.method != 'GET' && request.method != 'HEAD') {
      return new Response(null, {
        status: 405,
        headers: { allow: 'GET, HEAD' },
      })
    }
    // A draft cannot use the live space's connections.
    if (request.headers.get('x-yak-mount')?.includes('/~')) {
      return new Response(null, { status: 204 })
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
