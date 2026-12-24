// A webhook a service sends for a connection, kept as a `hook` (@yaks/hook):
// the request as it arrived. Where the connection's integration names a
// signature scheme, the connection's key is the secret it is checked against,
// and a request that fails is refused rather than kept. The host says which
// connection an address names and which store keeps what arrives.
import type { Bundle, Comp } from '@yaks/graph'
import { hooked, refusal } from '@yaks/hook'
import { reveal, SECRET, type Vault } from '@yaks/secrets'
import { CONNECTION } from './identity.ts'
import { keyed, known, type Read } from './integrations.ts'

// The biggest body kept, as a store keeps it: one blob.
let ROOM = 1_000_000

/** A webhook's request, and what its host knows of the address it came to. */
export type Webhook = {
  request: Request
  /** the path it is recorded as arriving on */
  path: string
  /** reads the integration the connection goes through */
  read: Read
  vault: Vault
  /** the connection the address names and where its hooks are kept, or null
   * where it names none */
  find: () => Promise<
    | {
      connection: Bundle
      keep: (hook: Bundle[]) => unknown
    }
    | null
  >
}

/** Answer a webhook: 204 once it is kept. */
export let webhook = async (
  { request, path, read, vault, find }: Webhook,
): Promise<Response> => {
  if (request.method != 'POST') {
    return new Response('webhooks are POSTed', { status: 405 })
  }
  let found = await find()
  if (!found) return new Response('not found', { status: 404 })
  let body = await request.text()
  if (body.length > ROOM) return new Response('too large', { status: 413 })
  let source = String((found.connection[CONNECTION] as Comp).integration)
  let i = await known(read, source)
  let verified: boolean | undefined
  if (i?.signature) {
    let name = (found.connection[SECRET] as Comp | undefined)?.name
    let key = keyed(i)
      ? await reveal(vault, String(name), { env: () => undefined })
      : undefined
    let why = key
      ? await refusal(i.signature, key, body, request.headers)
      : 'no key is kept to check it with'
    if (why) return new Response(why, { status: 401 })
    verified = true
  }
  let id = request.headers.get('webhook-id') ??
    request.headers.get('x-github-delivery') ?? crypto.randomUUID()
  await found.keep(hooked({
    id,
    source,
    method: request.method,
    path,
    headers: JSON.stringify(
      Object.fromEntries([...request.headers].filter(([k]) => k != 'cookie')),
    ),
    body,
    ...(verified == null ? {} : { verified }),
  }))
  return new Response(null, { status: 204 })
}
