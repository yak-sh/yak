// The platform tracker's letters: one daily digest to the recipient MAIL_TO
// names (@yaks/tracker/digest). A trace wake never asks for this setup.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { GraphFacet } from '@yaks/host'
import {
  type Config,
  configured,
  holding,
  type Options,
} from '@yaks/host/config'
import { lending, type Lends } from '@yaks/host/lending'
import { post as select } from '@yaks/mail'
import { platform } from './core.ts'

/** The mail providers a Worker lends its trackers: the plugins its letters
 * leave through, each one's graph facet, and the sender they take where the
 * deploy's MAIL_VIA names none. */
export type Post = Config & {
  via: string
  facets: Record<string, GraphFacet>
}
/** No provider: a tracker that writes no letters. */
export let none: Post = { via: 'binding', plugins: [], facets: {} }

export type Mailbox = {
  MAIL?: object
  MAIL_VIA?: string
  RESEND_WEBHOOK_SECRET?: string
  RESEND_TOKEN?: string
  RESEND_API?: string
  MAIL_FETCH?: (url: string, init: RequestInit) => Promise<Response>
  MAIL_FROM?: string
  MAIL_TO?: string
}

/** What the providers `post` names lend of one kind, by name, their
 * options read from `env` with `add` beside them. */
export let lent = <K extends keyof Lends>(
  env: Mailbox,
  post: Post,
  kind: K,
  add: Options = {},
): Readonly<Record<string, Lends[K]>> =>
  lending(
    configured(post, holding(env)).map(([plugin, options]) =>
      [post.facets[plugin], { ...options, ...add }, plugin] as const
    ),
    {},
    kind,
  ) ?? {}

/** The sender MAIL_VIA selects, else the binding, its letters tagged with
 * the tracker scope a provider's notice about them is routed back to. */
export let sender = (env: Mailbox, post: Post = none, scope = platform) =>
  select({ via: env.MAIL_VIA ?? post.via }, {
    senders: lent(env, post, 'senders', { tags: { yak_tracker: scope } }),
  }).sender

let enabled = (env: Mailbox, post: Post) =>
  !!(sender(env, post) && env.MAIL_FROM && env.MAIL_TO)

/** Where the tracker's letters go: the recipient `MAIL_TO` names, as the
 * platform's entity, and the sender, once the deploy can send. */
export let activation = (
  env: Mailbox,
  post: Post = none,
): { recipient?: Bundle; to?: string; from?: string } => ({
  ...env.MAIL_TO
    ? {
      recipient: {
        entity: { eid: platform },
        email: { address: env.MAIL_TO },
      },
    }
    : {},
  ...enabled(env, post) ? { to: platform, from: env.MAIL_FROM } : {},
})

export let activate = async (
  graph: Pick<Graph, 'apply' | 'get'>,
  env: Mailbox,
  post: Post = none,
) => {
  let { recipient, ...config } = activation(env, post)
  if (recipient) {
    let [held] = await graph.get([recipient.entity.eid], ['email'])
    if ((held?.email as Comp | undefined)?.address != env.MAIL_TO) {
      await graph.apply([recipient], { trusted: true })
    }
  }
  return config
}
