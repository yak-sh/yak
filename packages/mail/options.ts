// What a config passes to this plugin, in one place, because all four of its
// entry points read it: `./graph` reads the domain, `./effects` reads the
// transport, `./routes` reads the HTTP route settings, `./service` reads the
// edge it pulls from. One options type, one file — putting the type in one of
// those modules would give it fields it never reads.
//
// ```json
// { "use": "@yaks/mail",
//   "with": { "domain": "books.example",
//             "triage": "…",
//             "sender": { "via": "cloudflare" },
//             "door": { "secret": { "secret": "MAIL_DOOR_SECRET" } },
//             "pull": { "url": "https://edge.books.example",
//                       "token": { "secret": "EDGE_TOKEN" } } } }
// ```
//
// The sender is lent by the plugin listed beside it, which holds its
// credentials: `{ "use": "@yaks/cloudflare-mail", "with": { "account": "…",
// "token": { "secret": "CF_EMAIL_TOKEN" } } }`.
//
// Nothing here holds a secret: `{"secret": "NAME"}` anywhere in the object is
// that secret's value at the moment it is read (@yaks/cli, @yaks/secrets), so
// the file is committable and the token is not in it.

import type { Eid } from '@yaks/graph'

/** What a config passes to @yaks/mail. */
export type Options = {
  /** the sender address a host supplies for an app's own mailbox */
  from?: () => string | null
  /** your own mail domain — the addresses this graph canonicalizes on write */
  domain?: string
  /** whether `domain` belongs to this graph rather than to a mail server: a
   * letter to an address there is delivered by writing it, never handed to the
   * transport. True where the addresses at your domain are entities here (an
   * agent, a project); false where somebody reads them in a mail client. */
  local?: boolean
  /** where a letter addressed to nobody this graph knows lands — the triage
   * entity, for letters posted to the door and letters pulled from an edge
   * alike. With none, such a letter is recorded with no target. */
  triage?: Eid
  /** Addresses read by a dedicated consumer. Their letters are recorded
   * without writer attribution or links into ordinary session inboxes. */
  publicAddresses?: string[]
  /** where an entity a letter names opens: an address with `{id}` where its
   * id goes (`https://tasks.yak.sh/{id}`). Each entity a body names then reads
   * as its id linked there; with none, as its id alone. */
  mentions?: string
  /** whom every letter sent to somebody else is Bcc'd to, and sent a copy of
   * each reply to one (./copy.ts): the owner, who then holds every
   * conversation the graph's agents have by mail */
  bcc?: string[]
  /** domains whose addresses are this graph's own side, not outsiders: its
   * own domain, and a platform its agents check by mail. Mail between the
   * graph and one is internal, so `bcc` is neither Bcc'd on it nor copied on
   * its answers: a test account's letters stay in the graph. */
  internal?: string[]
  /** the transport outbound letters go through; with none, none are sent */
  sender?: Transport
  /** where letters arrive, and who may post one to this graph */
  door?: Door
  /** A recipient-scoped, read-only bridge for a trusted correspondence host. */
  sentBridge?: { secret?: string }
  /** the edge this graph pulls arrivals from, where the edge cannot reach the
   * graph to post them; with none, nothing is pulled */
  pull?: Pull
}

/** The sender outbound letters go through, by the name the host lends it
 * under: a provider plugin's (`resend`, `cloudflare`), the host's own, or the
 * built-in `stash`. */
export type Transport = {
  /** a name in Host.senders, or `stash` */
  via: string
  /** the sender for a letter from an address at each of these domains, by
   * name, where a domain is verified at another provider than `via`'s */
  domains?: Record<string, string>
}

/** The arrival endpoint: where a mail edge posts a letter, and what it must
 * present. */
export type Door = {
  /** the path it answers on (default `/mail/inbound`) */
  path?: string
  /** the bearer token the mail edge presents. Set none and the endpoint
   * takes no letter. */
  secret?: string
}

/** The edge arrivals are pulled from (./pull.ts): the letters that came to
 * your domain, and the requests posted to its hook paths, held until this
 * graph takes them. */
export type Pull = {
  /** the edge's API root */
  url: string
  /** the bearer token it asks for — `{"secret": "…"}` in the config */
  token: string
  /** how long to wait between pulls, in milliseconds (default ten seconds) */
  every?: number
}
