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
import { AttemptFailure, call, CallFailed, type Options } from '@yaks/outside'

/** A DNS record type a lookup asks for. */
export type Type =
  | 'A'
  | 'AAAA'
  | 'CAA'
  | 'CNAME'
  | 'DS'
  | 'MX'
  | 'NS'
  | 'SRV'
  | 'TXT'

/** One record in an answer: the `name` it is at, its DNS type number (5 a
 * CNAME, 1 an A, 2 an NS, 15 an MX, 16 a TXT, 28 an AAAA, 33 an SRV, 43 a DS,
 * 257 a CAA), and its `data`. */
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
  if (reply.Status == 5) {
    throw Object.assign(
      new Unsent(said, undefined, undefined, options),
      counted.has(reply) ? { counted: true } : {},
    )
  }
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

/** Cloudflare's DNS over HTTPS server, the one a lookup asks first by default. */
export let CLOUDFLARE = 'https://cloudflare-dns.com/dns-query'

/** Google's, asked by default where Cloudflare's does not answer: on
 * 2026-12-30 Cloudflare's refused most lookups of one domain, seconds after
 * answering every lookup of another, and Google's answered them all. */
export let GOOGLE = 'https://dns.google/resolve'

// Google answers a TXT record as its bare text, Cloudflare as quoted strings.
// Every reply is read in the quoted form.
let textQuoted = (reply: Reply): Reply =>
  reply.Answer?.some((a) => a.type == 16)
    ? {
      ...reply,
      Answer: reply.Answer.map((a) =>
        a.type != 16 ||
          /^"(?:[^"\\]|\\.)*"(?:\s+"(?:[^"\\]|\\.)*")*$/.test(a.data)
          ? a
          : { ...a, data: `"${a.data.replace(/["\\]/g, '\\$&')}"` }
      ),
    }
    : reply

/** A DNS name as DNS compares it: lowercase, without its trailing dot. */
export let plain = (name: string): string =>
  name.toLowerCase().replace(/[.]$/, '')

// The REFUSED replies an observer was told of.
let counted = new WeakSet<Reply>()

// One lookup's whole budget, however many times it is asked.
let WAIT = 5000

/** A `Resolve` that asks `api` through `fetch`, again when the server did not
 * answer: a dropped connection, a 5xx or a 429, or REFUSED, all within one
 * lookup's five seconds. Where `api` lists several servers, each ask goes to
 * the next. A lookup never answered is `Unsent`; REFUSED to the last is the
 * reply, for {@link answered} to judge. SERVFAIL is the server's answer about
 * the name, and is taken at once. Any other status, or a body that is not
 * JSON, throws a plain `Error`. A TXT answer is read as quoted strings,
 * whichever server gave it. */
export let doh = (
  fetch: Fetch,
  api: string | string[] = [CLOUDFLARE, GOOGLE],
  options: Pick<Options, 'observe' | 'clock'> = {},
): Resolve =>
async (name, type) => {
  let servers = [api].flat().map((server) => {
    let at = new URL(server)
    at.searchParams.set('name', name)
    at.searchParams.set('type', type)
    return at
  })
  let asked = 0
  let said = `${type} lookup for ${name}`
  let unanswered = new WeakSet<object>()
  try {
    return await call(
      {
        service: 'dns',
        name: 'lookup',
        replay: { kind: 'read' },
        attempts: 3,
        totalTimeout: WAIT,
        transient: ({ response, error }) =>
          !!response || !(error instanceof Mistaken),
        retryDelay: (_, retry) => retry * 200,
      },
      async (signal) => {
        let r = await fetch(servers[asked++ % servers.length], {
          headers: { accept: 'application/dns-json' },
          signal,
        })
        if (!r.ok) {
          await r.body?.cancel()
          let why = `${said} answered ${r.status}`
          throw r.status >= 500 || r.status == 429
            ? new AttemptFailure({ error: new Error(why), response: r })
            : new Mistaken(why)
        }
        let body = await r.text()
        let reply: Reply
        try {
          reply = JSON.parse(body)
        } catch (cause) {
          throw new Mistaken(`${said} answered no JSON`, { cause })
        }
        if (reply.Status == 5) {
          unanswered.add(reply)
          throw new AttemptFailure({ response: reply })
        }
        return textQuoted(reply)
      },
      options,
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    let { raw } = e
    if (raw instanceof Mistaken) throw raw
    if (Object(raw) === raw && unanswered.has(raw as object)) {
      if (e.counted) counted.add(raw as Reply)
      return raw as Reply
    }
    let why = raw instanceof Error ? raw.message : String(raw)
    throw new Unsent(
      why.startsWith(said) ? why : `${said} failed: ${why}`,
      undefined,
      undefined,
      { cause: e },
    )
  }
}

// An answer that would be the same if it were asked for again.
class Mistaken extends Error {}

/// unquoted('"v=spf1 " "-all"') -> 'v=spf1 -all'
/// unquoted('"a \\"b\\" c"') -> 'a "b" c'
/// unquoted('v=spf1 -all') -> 'v=spf1 -all'
/** The text of a TXT record DNS answers as quoted strings. */
export let unquoted = (content: string): string => {
  let parts = content.match(/"(?:[^"\\]|\\.)*"/g)
  if (!parts || parts.join('') != content.replace(/"\s+"/g, '""')) {
    return content
  }
  return parts.map((p) =>
    p.slice(1, -1).replace(
      /\\(?:(\d{3})|(.))/g,
      (_, code, char) => code ? String.fromCharCode(Number(code)) : char,
    )
  ).join('')
}

/** Text as a TXT record's one quoted string. */
export let quoted = (text: string): string =>
  `"${text.replace(/["\\]/g, '\\$&')}"`
