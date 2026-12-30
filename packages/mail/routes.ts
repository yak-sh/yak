// The arrival endpoint: the `@yaks/mail/routes` entry point — the one HTTP
// route a mail edge posts a letter to this graph on.
//
// Mail lands at the edge of the world, in front of a domain, and the graph is
// usually somewhere that edge cannot reach back into. So the letter is posted
// here, as the message itself: the envelope, the headers exactly as they
// arrived, and the body as text once something upstream has parsed the MIME.
// The subject, the Message-ID, the date and the DKIM verdict are read out of
// those headers (./inbound.ts) rather than repeated in the request body — two
// copies of one fact is how they come to disagree.
//
// Who may post is this plugin's option, not a server-wide setting: which
// edge a mailbox trusts is a fact about the mailbox. The edge presents the
// bearer token `door.secret` names, and its word on who wrote a letter
// (`vouched`) is taken because only it can present that token. With no secret
// configured the door takes no letter: a letter's caller would otherwise say
// who wrote it.
//
// Nothing here decides what a letter means. It records one, as the configured
// packages read it (./readings.ts), responds with its id, and the effects
// registered on `mail` do the rest — which is why posting the same letter
// twice needs no lock: the Message-ID already identifies which letter this is
// (./arrive.ts).

import type { Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Host } from '@yaks/host'
import { json, refuse, type Route, Unauthorized } from '@yaks/api'
import { arrived } from './arrive.ts'
import type { Head } from './inbound.ts'
import type { Options } from './options.ts'
import { readings } from './readings.ts'
import { boxHistory, PATH as SENT_PATH } from './sent-box.ts'

/** The path a letter arrives on, unless the config sets another. */
export let PATH = '/mail/inbound'

/** A letter as it is posted: the message, and what only the poster knows. */
export type Posted = {
  /** the envelope sender — SMTP plumbing; the author is the `From:` header */
  from: string
  /** the address it was delivered to */
  to: string
  /** its headers, as they arrived */
  headers?: Record<string, string>
  /** the body as text, once something has parsed the MIME */
  text?: string
  /** whether the sending domain signed for it, where the receiving MTA told
   * the caller and left no `Authentication-Results` header to read */
  verified?: boolean
  /** whether the edge authenticated the From address (`Arrival.vouched`) */
  vouched?: boolean
}

// Headers as a plain object, read the way a `Headers` is read. A caller sends
// them with whatever capitalization its runtime used, so the lookup is
// case-insensitive.
let head = (said: Record<string, string> = {}): Head => {
  let by = new Map(
    Object.entries(said).map(([k, v]) => [k.toLowerCase(), String(v)]),
  )
  return { get: (name) => by.get(name.toLowerCase()) ?? null }
}

// A constant-time comparison: a secret checked with `==` tells anyone willing
// to time the request how long a prefix they got right. The length still
// leaks, which is why the secret is a token rather than a password.
let same = (a: string, b: string): boolean => {
  if (a.length != b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff == 0
}

let bearer = (request: Request): string =>
  (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')

let said = (body: unknown): Posted => {
  let m = body as Posted | null
  if (!m || typeof m != 'object' || !m.from || !m.to) {
    throw new Refused('a letter arrives as {from, to, headers?, text?}')
  }
  return m
}

/** `POST /mail/inbound` — one letter, as it arrived. */
export let routes = (
  host: { graph: Graph } & Partial<Pick<Host, 'config' | 'load'>>,
  options: Options = {},
): Route[] => {
  let { path = PATH, secret } = options.door ?? {}
  // Asked at the first letter, not at start-up: a host serving no letter
  // imports no other package's reading.
  let read: ReturnType<typeof readings> | undefined
  return [
    {
      method: 'POST',
      path,
      handle: async (request) => {
        try {
          if (!secret || !same(secret, bearer(request))) {
            throw new Unauthorized('the arrival endpoint needs a bearer token')
          }
          let { from, to, headers, text, verified, vouched } = said(
            await request.json(),
          )
          let receive = arrived({
            graph: host.graph,
            domain: options.domain,
            triage: options.triage,
            publicAddresses: options.publicAddresses,
            readings: await (read ??= readings(host)),
          })
          let bundles = await receive({ from, to, headers: head(headers) }, {
            text,
            ...(verified == null ? {} : { verified }),
            vouched: vouched === true,
          })
          // No bundles: this Message-ID is already here. A caller that cannot
          // tell "recorded" from "recorded earlier" would post it again.
          // `arrived` built these, so they may say what only a server says
          // (`mail.sign_in`).
          let landed = bundles.length
            ? await host.graph.apply(bundles, { trusted: true })
            : []
          return json({ eid: landed[0]?.entity.eid ?? null })
        } catch (err) {
          return refuse(err, request)
        }
      },
    },
    ...(options.sentBridge
      ? [{
        method: 'GET' as const,
        path: SENT_PATH,
        handle: boxHistory(host.graph, () => options.sentBridge?.secret),
      }]
      : []),
  ]
}
