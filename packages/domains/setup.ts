/**
 * What a person sets up for a domain, as pure functions over what the host
 * found: each record's line, what it is for or what to change, in a sentence a
 * person can read, and whether a domain name already sends its visitors to www.
 *
 * @module
 */

import { dnsHostOf, forwardOf, type Rec } from './dns-hosts.ts'
import { plain, type Resolve } from './doh.ts'

/** What a record a person adds is for, in one plain sentence. A TXT record
 * lets `platform` confirm that the person controls `name`; any other record
 * makes `name` show the person's site on `platform`. */
export let purposeOf = (
  platform: string,
  name: string,
  type: string,
): string =>
  type == 'TXT'
    ? `Lets ${platform} confirm that you control ${name}.`
    : `Makes ${name} show your ${platform} site.`

// The value the name of `r` holds where `r` asks for another. A name holds one
// CNAME, so that one has to be changed; a TXT goes beside what is there.
let held = async (resolve: Resolve, r: Rec): Promise<string | undefined> => {
  if (r.type != 'CNAME') return
  let reply = await resolve(r.name, 'CNAME')
  let now = reply.Answer?.find((a) =>
    a.type == 5 && plain(a.name) == plain(r.name)
  )?.data
  // Without the dot DNS ends a name in, which no provider's form shows.
  if (now && plain(now) != plain(r.value)) return now.replace(/[.]$/, '')
}

/** Each of `records` (named in full) for the domain `name`, with its line in
 * the setup step as `purpose`: what it is for (`purposeOf`), or, where its name
 * already holds another value that the record replaces, to change that one.
 * DNS is asked through `resolve`, and not of a record already `found`. */
export let lined = <R extends Rec & { found?: boolean }>(
  records: R[],
  platform: string,
  name: string,
  resolve: Resolve,
): Promise<(R & { purpose: string })[]> =>
  Promise.all(records.map(async (r) => {
    let now = r.found ? undefined : await held(resolve, r)
    return {
      ...r,
      purpose: now
        ? `Change the record for ${plain(r.name)} from ${now} to ${r.value}.`
        : purposeOf(platform, name, r.type),
    }
  }))

// The hops a redirect is followed through while it stays on the domain name,
// as http → https does, and how long one may take to answer.
let HOPS = 3
let PATIENCE = 3_000

/** Whether `http://<bare>/` already sends its visitors to `www.<bare>`: its
 * redirects followed through `get` while they stay on the domain name. A
 * domain that answers nothing is not sending anyone there yet. */
export let forwarded = async (
  bare: string,
  get: typeof fetch = fetch,
): Promise<boolean> => {
  let at = `http://${bare}/`
  for (let hop = 0; hop < HOPS; hop++) {
    // Somebody else's server, asked whether it redirects: no answer is the
    // answer no, not a failure of ours.
    let res = await get(at, {
      redirect: 'manual',
      signal: AbortSignal.timeout(PATIENCE),
    }).catch(() => null)
    await res?.body?.cancel()
    let to = res && res.status >= 300 && res.status < 400 &&
      res.headers.get('location')
    let next = to ? URL.parse(to, at) : null
    if (!next) return false
    if (next.hostname == `www.${bare}`) return true
    if (next.hostname != bare) return false
    at = next.href
  }
  return false
}

/** How a domain name stands at sending its visitors to www, for its setup
 * step: whether it already does, its DNS provider's words for making it, and
 * that provider's page. */
export type Forwarding = {
  done: boolean
  directions: string
  dns?: { title: string; page: string }
}

/** How `bare` stands: the provider its nameservers name (`zoneOf`), and, once
 * `live` says www serves, whether it sends its visitors there (`forwarded`).
 * Until then it is not asked, as there is nowhere yet to send them. */
export let forwardingOf = async (
  bare: string,
  live: boolean,
  zoneOf: (name: string) => Promise<{ ns: string[] } | undefined>,
  get?: typeof fetch,
): Promise<Forwarding> => {
  let [where, done] = await Promise.all([
    zoneOf(bare),
    live ? forwarded(bare, get) : false,
  ])
  let host = where && dnsHostOf(where.ns)
  return {
    done,
    directions: forwardOf(bare, host),
    ...host ? { dns: { title: host.title, page: host.page(bare) } } : {},
  }
}
