import type { Correspondence } from './senders.ts'
// What plugins lend a host by name, beside what the host lends itself: mail
// senders, texters, chatters, embedders and keepers, which a graph host passes on
// (Host.senders, Host.texters, Host.chatters, Host.embedders, Host.keepers), and a provider's notice and
// arrival readers and a payment provider (./payments.ts), which a host that
// routes mail or takes money itself asks for, such as a Worker naming its
// providers in config. One party per name: a letter or a vector made through a name two
// parties answer to would depend on order.
import { type Kept, sharing } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import type { Config } from './config.ts'
import type { Embedding, Host } from './mod.ts'
import type {
  Arrival,
  Chatter,
  MailDomains,
  Notices,
  Sender,
  Texter,
} from './senders.ts'
import type { Children } from './children.ts'
import type { Workers } from './workers.ts'
import type { Payments } from './payments.ts'
import type { Keeper } from './keepers.ts'
import type { Remote } from './remotes.ts'
import type { Taken } from './words.ts'

/** What each kind of loan is. */
export type Lends = {
  senders: Sender
  texters: Texter
  chatters: Chatter
  embedders: Embedding
  notices: Notices
  arrivals: Arrival
  mailDomains: MailDomains
  payments: Payments
  keepers: Keeper
  remotes: Remote
  correspondence: Correspondence
  children: Children
  workers: Workers
}

/** The loans of one kind the graph facets make, beside the host's own
 * `lent`, or `lent` itself where no plugin makes one. A name lent twice is
 * refused.
 *
 * ```ts
 * import { lending } from '@yaks/host/lending'
 * import { equal, throws } from '@yaks/testing'
 *
 * let sender = { send: () => Promise.resolve({}) }
 * let lends = { senders: () => ({ post: sender }) }
 * equal(Object.keys(lending([[lends, {}, '@a/post']], {}, 'senders')!), ['post'])
 * throws(
 *   () => lending([[lends, {}, '@a/post']], {}, 'senders', { post: sender }),
 *   'the sender post is lent by both the host and @a/post',
 * )
 * ```
 */
export let lending = <K extends keyof Lends>(
  graphs: Taken<'graph'>,
  host: Partial<Host>,
  kind: K,
  lent?: Readonly<Record<string, Lends[K]>>,
): Readonly<Record<string, Lends[K]>> | undefined => {
  let what = kind == 'children' ? kind : kind.slice(0, -1)
  let by = new Map(Object.keys(lent ?? {}).map((name) => [name, 'the host']))
  let all: Record<string, Lends[K]> = { ...lent }
  for (let [r, options, plugin] of graphs) {
    let made = r[kind]?.(host as Host, options) as
      | Record<string, Lends[K]>
      | undefined
    for (let [name, one] of Object.entries(made ?? {})) {
      if (by.has(name)) {
        throw new CallError(
          'config',
          `the ${what} ${name} ${what == kind ? 'are' : 'is'} lent by both ${
            by.get(name)
          } and ${plugin}`,
        )
      }
      by.set(name, plugin)
      all[name] = one
    }
  }
  return by.size ? all : lent
}

/** Borrows what a config's providers lend of one kind (./loans.ts `loans`,
 * bound to a host's loader and environment). */
export type Borrow = <K extends keyof Lends>(
  env: object,
  kind: K,
  config: Config,
) => Promise<Readonly<Record<string, Lends[K]>>>

/**
 * The provider a config chooses of one kind (`via`), or another it names. A
 * config's providers are borrowed once per environment; their options read the
 * environment at each use, so a key set later is used by the next call. Two
 * configs, such as live and sandbox payments, never share a loan. `share`
 * keeps each environment's loans, for a host whose requests may not await
 * each other's reads.
 *
 * ```ts
 * import { type Borrow, lent } from '@yaks/host/lending'
 * import { equal } from '@yaks/testing'
 *
 * let borrowed = 0
 * let borrow = (() => {
 *   borrowed++
 *   return Promise.resolve({ card: { name: 'Card' } })
 * }) as unknown as Borrow
 * let payments = lent('payments', { via: 'card', plugins: [] }, borrow)
 * let env = {}
 * equal((await payments(env)).name, 'Card')
 * equal((await payments(env)).name, 'Card')
 * equal(borrowed, 1)
 * let refused = await payments(env, 'cash').catch((e) => e.message)
 * equal(refused, 'no payments are lent as cash')
 * ```
 */
export let lent = <K extends keyof Lends>(
  kind: K,
  config: Config & { via: string },
  borrow: Borrow,
  share: <T>(
    kept: Kept<object, T>,
    env: object,
    read: () => Promise<T>,
  ) => Promise<T> = sharing,
): (env: object, via?: string) => Promise<Lends[K]> => {
  let held = new WeakMap<object, Readonly<Record<string, Lends[K]>>>()
  return async (env, via = config.via) => {
    let all = await share(held, env, () => borrow(env, kind, config))
    if (!Object.hasOwn(all, via)) {
      throw new Error(`no ${kind} are lent as ${via}`)
    }
    return all[via]
  }
}
