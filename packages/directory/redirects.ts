// The door the redirect host (@yaks/redirect) fetches its list from: each bare
// name it sends on, and the www name it goes to.
import { line } from '@yaks/query'
import type { Rec } from '@yaks/domains'
import { refuse } from '@yaks/tools/arguments'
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
 * can only send them on, once their DNS is shown to be ours, and those whose
 * owner adds the records by hand (`redirect_certificate`, ./domains.ts). The
 * latter are here before anyone has shown the domain is theirs, since the
 * certificate's record comes of being listed: a name is only ever sent to its
 * own www, and gets no certificate until its DNS holds that record. */
export let redirectsHeld = async (
  env: Pick<DomainsHost, 'read'>,
): Promise<Record<string, string>> => {
  let names = (await env.read(line`.domain_zone.provider&!trashed`))
    .map((b) => (b.domain_zone as { name: string }).name)
  let rows = (await Promise.all([
    names.length
      ? env.read(line`.hostname.name=${names}&.verified&!trashed`)
      : [],
    env.read(line`.redirect_certificate&.hostname&!trashed`),
  ])).flat()
  return Object.fromEntries(
    rows.map((b) => b.hostname as { name: string; to?: string | null })
      .filter((h) => h.to == `www.${h.name}`)
      .map((h) => [h.name, h.to!]),
  )
}

type Certificate = { record?: Rec | null; ready?: string | null }

// A certificate's record as the host reported it. It goes into the domain's
// DNS, so only an ACME challenge of that domain is taken.
let challenge = (name: string, given: unknown): Rec | null => {
  let r = given as Partial<Rec> | null | undefined
  if (r == null) return null
  if (
    r.type != 'CNAME' || typeof r.content != 'string' ||
    typeof r.name != 'string' || !r.name.startsWith('_acme-challenge') ||
    !r.name.endsWith(`.${name}`)
  ) throw refuse('arguments', `That is no certificate record of ${name}.`)
  return { type: r.type, name: r.name, content: r.content }
}

/** Keep what the redirect host says of each name's certificate, on the names
 * it is sent. The host runs in several regions, each looking for itself, and
 * DNS near one can go on saying a new record is missing for half an hour. So one
 * region's `ready` stands while the record is the same, whatever another says.
 * A name no longer sent on is ready no more, since the host lets its
 * certificate go, so one restored later waits for a new one. */
export let certificatesSaid = async (
  env: Pick<DomainsHost, 'read' | 'stamp' | 'CLOCK'>,
  said: Record<string, { record?: unknown; ready?: unknown }>,
): Promise<void> => {
  let names = Object.keys(said)
  if (!names.length) return
  let held = await redirectsHeld(env)
  let rows = await env.read(
    line`.hostname.name=${names}&?redirect_certificate&!trashed`,
  )
  let at = new Date(env.CLOCK?.now() ?? Date.now()).toISOString()
  let entities = rows.flatMap((row) => {
    let { name } = row.hostname as { name: string }
    if (!Object.hasOwn(held, name)) return []
    let had = row.redirect_certificate as Certificate | undefined
    let record = challenge(name, said[name].record)
    let kept = !!had && token(had.record) == token(record)
    let ready = kept && had!.ready || (said[name].ready === true ? at : null)
    return kept && (had!.ready ?? null) == ready
      ? []
      : [{ entity: row.entity, redirect_certificate: { record, ready } }]
  })
  let gone = (await env.read(
    line`.redirect_certificate.ready&.hostname&?trashed`,
  )).filter((b) => !Object.hasOwn(held, (b.hostname as { name: string }).name))
    .map(({ entity }) => ({ entity, redirect_certificate: { ready: null } }))
  if (entities.length || gone.length) {
    await env.stamp({ entities: [...entities, ...gone] })
  }
}

let token = (r?: Rec | null) => r ? [r.type, r.name, r.content].join(' ') : ''

/** The list, for the bearer of `REDIRECT_KEY`, who posts here how each name's
 * certificate stands. */
export let redirectList = async (
  env: DomainsHost,
  req: Request,
): Promise<Response> => {
  let sent = req.headers.get('authorization') ?? ''
  if (!env.REDIRECT_KEY || !await same(sent, `Bearer ${env.REDIRECT_KEY}`)) {
    return new Response(null, { status: 401 })
  }
  if (req.method == 'POST') {
    await certificatesSaid(env, await req.json())
    return new Response(null, { status: 204 })
  }
  return Response.json(await redirectsHeld(env))
}
