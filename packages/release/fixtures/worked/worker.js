import { said } from './said.js'

let kept = (door, label) =>
  door.fetch('apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{ entity: { eid: '$tally' }, tally: { label } }]),
  })

export default {
  async fetch(req, env) {
    let pathname = new URL(req.url).pathname.replace(/^\/worked/, '')
    if (pathname == '/hello') return new Response(said(env.GREETING, 'you'))
    if (pathname == '/front') return env.FILES.fetch('index.html')
    if (pathname == '/visit') return kept(env.STORE, 'visitor')
    if (pathname == '/own') return kept(env.APP, 'app')
    if (pathname == '/count') {
      let { label } = await req.json()
      let res = await kept(env.APP, label)
      return Response.json({ label, ok: res.ok })
    }
    return new Response('Not found', { status: 404 })
  },
}
