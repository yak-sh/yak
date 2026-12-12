import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import { store } from '@yaks/store'
import { root } from '@yaks/store/request'
import { commissions, discard, paid, photo } from './custom.ts'
import { seller } from './request.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
}
let denied = () => new Response(null, { status: 403, headers })

export let commissionDoor = async (request: Request, env: Environment) => {
  let url = new URL(request.url), h = request.headers
  let command = h.has('x-yak-command-call')
  if (
    url.pathname === '/service/custom_paid' ||
    url.pathname === '/service/custom_discard'
  ) {
    let id = h.get('x-yak-command-source')
    if (!command || !id || request.method !== 'POST') return denied()
    if (url.pathname === '/service/custom_paid') await paid(store(env.APP), id)
    else await discard(env.APP, id)
    return Response.json({ id }, { headers })
  }
  if (
    !caller(request).person || h.has('x-yak-visit') ||
    !['owner', 'editor'].includes(h.get('x-yak-role') ?? '')
  ) return denied()
  let id = url.searchParams.get('book') ?? undefined
  let index = ['sheet', 'swatch'].find((key) => url.searchParams.has(key)) ??
    url.searchParams.get('photo')
  if (index !== null) {
    if (request.method !== 'GET' || !id) return denied()
    return await photo(env.APP, id, index) ?? denied()
  }
  let ports = await runtime(env, seller(request))
  if (request.method === 'GET') {
    return Response.json(await commissions(ports, id), { headers })
  }
  // An editor command is dispatched as JSON without a browser origin.
  let tool = url.pathname === '/service/custom_books' &&
    h.get('content-type') === 'application/json' && !h.has('origin')
  if (
    request.method !== 'POST' ||
    (!tool && h.get('origin') !== root(request).origin)
  ) return denied()
  let args = await request.json().catch(() => null)
  if (!args || typeof args !== 'object') {
    return new Response(null, { status: 400 })
  }
  return Response.json(await commissions(ports, id ?? args.id, args.document), {
    headers,
  })
}
