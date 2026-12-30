// The door the redirect host (@yaks/redirect) fetches its list from: each bare
// name it sends on, and the www name it goes to.
import { line } from '@yaks/query'
import type { DomainsHost } from './domains-host.ts'

// Compared as digests, so how long it takes says nothing of the key.
let same = async (a: string, b: string): Promise<boolean> => {
  let [x, y] = await Promise.all([a, b].map(async (s) =>
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)),
    )
  ))
  return x.every((byte, i) => byte == y[i])
}

/** The names sent on: the bare names of connected domains whose DNS provider
 * can only send them on, once their DNS is shown to be ours. */
export let redirectsHeld = async (
  env: Pick<DomainsHost, 'read'>,
): Promise<Record<string, string>> => {
  let names = (await env.read(line`.domain_zone.provider&!trashed`))
    .map((b) => (b.domain_zone as { name: string }).name)
  if (!names.length) return {}
  let rows = await env.read(line`.hostname.name=${names}&.verified&!trashed`)
  return Object.fromEntries(
    rows.map((b) => b.hostname as { name: string; to?: string | null })
      .filter((h) => h.to == `www.${h.name}`)
      .map((h) => [h.name, h.to!]),
  )
}

/** The list, for the bearer of `REDIRECT_KEY`. */
export let redirectList = async (
  env: DomainsHost,
  req: Request,
): Promise<Response> => {
  let sent = req.headers.get('authorization') ?? ''
  if (!env.REDIRECT_KEY || !await same(sent, `Bearer ${env.REDIRECT_KEY}`)) {
    return new Response(null, { status: 401 })
  }
  return Response.json(await redirectsHeld(env))
}
