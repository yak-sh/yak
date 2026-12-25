/**
 * DNS over HTTPS: what DNS says for one name and type, asked of a DoH server
 * and read back in its JSON form. `doh` is the one place a lookup reaches the
 * network. The caller passes the `fetch` and the API address in at the call
 * that looks up, so a stub of `fetch` is heard and `env.DNS_API` names the
 * server (Cloudflare's by default).
 *
 * @module
 */

import { Unsent } from '@yaks/host/senders'

/** A DNS record type a lookup asks for. */
export type Type =
  | 'A'
  | 'AAAA'
  | 'CAA'
  | 'CNAME'
  | 'DS'
  | 'MX'
  | 'NS'
  | 'TXT'

/** One record in an answer: the `name` it is at, its DNS type number (5 a
 * CNAME, 1 an A, 2 an NS, 15 an MX, 16 a TXT, 28 an AAAA, 43 a DS, 257 a
 * CAA), and its `data`. */
export type Answer = { name: string; type: number; data: string }

/** What DNS says for one name and type: `Status` is the response code (0 an
 * answer, perhaps empty; 3 no such name), and `Answer` the records. */
export type Reply = { Status: number; Answer?: Answer[] }

/** What the setup asks DNS: the reply for a name and a type. */
export type Resolve = (name: string, type: Type) => Promise<Reply>

/** Whether a reply to an MX lookup names a mail server. */
export let hasMx = (reply: Reply): boolean =>
  (reply.Answer ?? []).some((a) => a.type == 15)

/** A lookup answered SERVFAIL, as when the name's own nameservers do not
 * answer. What failed is that name's DNS, not the lookup, so a host asks again
 * later and files no bug (@yaks/graph `unheard`). */
export class ServFail extends Error {
  override name = 'ServFail'
}

/** `reply`, when DNS answered: records (status 0) or no such name (3). Any
 * other status throws, so a failed lookup is never read as a name with no
 * records: {@link ServFail} for SERVFAIL (2), `Unsent` (@yaks/host/senders) for
 * REFUSED (5), a plain `Error` for the rest. Each keeps the `reply` it failed on
 * as its `cause`.
 *
 * REFUSED is the DNS server declining the lookup: when a name's own nameservers
 * refuse, Cloudflare's answers SERVFAIL. So it is a service of ours not
 * answering for now, a warning that opens a bug once it lasts.
 *
 * ```ts
 * import { unheard } from '@yaks/graph/errors'
 * import { equal, throws } from '@yaks/testing'
 * import { answered } from './doh.ts'
 *
 * let failed = await throws(() => answered({ Status: 2 }, 'ada.com', 'MX'))
 * equal(unheard(failed), true)
 * ```
 */
export let answered = (reply: Reply, name: string, type: Type): Reply => {
  if (reply.Status == 0 || reply.Status == 3) return reply
  let said = `${type} lookup for ${name} answered DNS status ${reply.Status}`
  let options = { cause: reply }
  if (reply.Status == 2) throw new ServFail(said, options)
  if (reply.Status == 5) throw new Unsent(said, undefined, undefined, options)
  throw new Error(said, options)
}

/** The nearest of `names` (each a name and the ones above it, nearest first)
 * whose NS reply names nameservers: its zone and those nameservers. `replies`
 * are the NS replies in the same order. Undefined when none names any. Throws
 * when a reply it had to read failed (`answered`). */
export let nearestZone = (
  names: string[],
  replies: Reply[],
): { zone: string; ns: string[] } | undefined => {
  for (let [i, reply] of replies.entries()) {
    let ns = (answered(reply, names[i], 'NS').Answer ?? [])
      .filter((a) => a.type == 2 && plain(a.name) == names[i])
      .map((a) => plain(a.data))
    if (ns.length) return { zone: names[i], ns }
  }
  return undefined
}

/** The `fetch` a lookup goes through. */
export type Fetch = (url: URL, init: RequestInit) => Promise<Response>

/** Cloudflare's DNS over HTTPS server, the one a lookup asks by default. */
export let CLOUDFLARE = 'https://cloudflare-dns.com/dns-query'

/** A DNS name as DNS compares it: lowercase, without its trailing dot. */
export let plain = (name: string): string =>
  name.toLowerCase().replace(/[.]$/, '')

/** A `Resolve` that asks `api` through `fetch`. It throws when the server
 * answers anything but 2xx: a failure the host reports, not an answer. */
export let doh =
  (fetch: Fetch, api: string = CLOUDFLARE): Resolve => async (name, type) => {
    let at = new URL(api)
    at.searchParams.set('name', name)
    at.searchParams.set('type', type)
    let r = await fetch(at, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) {
      await r.body?.cancel()
      throw new Error(`${type} lookup for ${name} answered ${r.status}`)
    }
    return await r.json() as Reply
  }
