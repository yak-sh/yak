/**
 * `@yaks/workerd/purge` — taking answers out of Cloudflare's cache by their
 * tags (the `cache-tag` they were kept with).
 *
 * A purge reaches the entrypoint that called it and no other
 * (developers.cloudflare.com/workers/cache/purge/), so the entrypoint behind
 * the cache answers a `purge(tags)` RPC itself, which never goes through its
 * cache (`@yaks/workerd/cache` `purging`), and every purge is sent there.
 *
 * Cloudflare holds a whole account to its free tier's purge rate whatever the
 * plan: a bucket of 25, a token back every twelve seconds, shared by every
 * Worker on the account (a refusal is error 1134). So every purge goes
 * through one Durable Object, the {@link Purger}, which keeps the account's
 * bucket: a purge waits for a token rather than spend a refusal, and every tag
 * owed while it waits rides with it, up to 100 a purge.
 *
 * Deployments on one account that each keep a Purger, such as production and
 * staging, cannot see each other's purges, so each is given a `share` of the
 * bucket, the shares adding up to no more than one. Without that a busy one
 * takes every token as it comes back and the other is refused each time it
 * tries (bug 43459f09).
 *
 * An acknowledged purge has not reached every cache yet. Cloudflare
 * acknowledges one in about 60 ms, and it is gone from most colos within
 * 200 ms of that, but in about one purge in twenty a colo answers the page a
 * second or two longer: four times in about ninety deploys measured from one
 * machine (T-124483), and once in 21 purges watched from a colo in each of
 * nine regions, where two colos sharing an upper tier answered it 2.4 s after
 * it was sent (T-150618). Cloudflare says nothing of when a purge has spread,
 * so a purge that must be gone everywhere before its caller answers waits
 * until {@link SPREAD} past when it was sent (T-124694). Any other purge's
 * answer keeps its own short lifetime as the bound.
 *
 * A caller can ask to hear when the bucket holds its purge back (`held`).
 * App pages kept at the edge live only seconds (@yaks/serving/kept
 * `SHORT`), and a wait for the bucket keeps them serving for every visitor
 * whatever the caller does, so a caller that would only wait to answer
 * answers once it hears that, and the purge goes on behind it
 * ({@link promptly}).
 *
 * A purge refused past the last try rejects. One that must land is its
 * caller's to keep as stored work and purge again until it does (yaks.app's
 * directory, @yaks/directory/pages-effects).
 *
 * @module
 */
import { Durable, type State } from '@yaks/durable-object/object'
import { jittered, retried, unserved } from '@yaks/durable-object/resets'

/** What Cloudflare answers a purge with. */
export type Purged = {
  success: boolean
  errors: { code: number; message: string }[]
}

/** How long past when it was sent a purge waits to have reached every colo,
 * where its caller asks it to: past the longest seen (T-150618). */
export let SPREAD = 2_500

/** An entrypoint behind Cloudflare's cache, as far as purging asks of it. */
export type Purges = { purge(tags: string[]): Promise<Purged> }

/** Told once that a purge waits for the account's bucket. */
export type Held = () => unknown

// One purge's tags at most (Cloudflare's operations per request).
let BATCH = 100
// The account's bucket, as Cloudflare keeps it.
let BUCKET = 25
let REFILL = 12_000
// The refusal that means "too many, wait".
let LIMITED = 1134
// How many refusals a tag takes before this purge rejects. A refusal means
// the bucket is emptier than the Purger knew (a new Purger starts it full),
// and it waits a token out before trying again; past the last, the caller
// hears it, and one whose purge must land tries again later.
let TRIES = 3

let sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** A purge refused, and why. */
export class Unpurged extends Error {}

// Tags owed together, the writers waiting on them, when the purge that took
// the last of them was sent, and whether it waits for the bucket, with the
// writers to tell once it does.
type Round = {
  tags: Set<string>
  done: PromiseWithResolvers<void>
  refused: number
  sent: number
  waiting: boolean
  held: Held[]
}
let round = (): Round => ({
  tags: new Set(),
  done: Promise.withResolvers(),
  refused: 0,
  sent: 0,
  waiting: false,
  held: [],
})
// Tell a writer its round waits for the bucket. Its caller may have gone.
let tell = (held: Held) => {
  try {
    Promise.resolve(held()).catch(() => {})
  } catch {
    // A caller gone is nobody to tell.
  }
}
// A round waits for the bucket: every writer on it hears it, once.
let hold = (r: Round) => {
  r.waiting = true
  r.held.splice(0).forEach(tell)
}
// A round going again takes in the one owed since, and settles it with its own.
let merge = (r: Round, later: Round | null) => {
  if (!later) return r
  for (let tag of later.tags) r.tags.add(tag)
  r.held.push(...later.held)
  r.waiting = false
  r.done.promise.then(() => {
    later.sent = r.sent
    later.done.resolve()
  }, later.done.reject)
  return r
}

/** A bucket of purges: `take` one, waiting for it when there is none, and
 * `limited` once Cloudflare says there is none after all. */
export type Quota = {
  take(waiting?: () => void): Promise<void>
  limited(): void
}

/** The account's bucket, or the `share` of it one Purger may spend: that much
 * of its size, refilled that much as fast. */
export let quota = (
  wait: (ms: number) => Promise<void>,
  now: () => number,
  share = 1,
): Quota => {
  let size = BUCKET * share, refill = REFILL / share
  let tokens = size, at = now()
  let take = async (waiting?: () => void) => {
    for (;;) {
      let t = now()
      tokens = Math.min(size, tokens + (t - at) / refill)
      at = t
      if (tokens >= 1) return void tokens--
      waiting?.()
      // Whole milliseconds: a remainder too small to move the clock would be
      // waited for again and again.
      await wait(Math.ceil((1 - tokens) * refill))
    }
  }
  return {
    take,
    limited: () => {
      tokens = 0
    },
  }
}

/**
 * Purges for one cached entrypoint: `purge(tags)` resolves once those tags
 * are gone from the cache, sharing a purge with every tag owed beside them,
 * or with `spread`, once they are gone from every colo's: `SPREAD` past when
 * that purge was sent, its acknowledgement inside the wait. One purge is in
 * flight at a time, each spends a token of the bucket, and with none left the
 * next waits for one, telling `held` of each writer on it that it does.
 *
 * ```ts
 * import { purger } from '@yaks/workerd/purge'
 * import { assertEquals } from '@std/assert'
 * let sent: string[][] = []
 * let started = Promise.withResolvers<void>()
 * let slow = Promise.withResolvers<void>()
 * let site = {
 *   purge: async (tags: string[]) => {
 *     sent.push(tags)
 *     started.resolve()
 *     await slow.promise
 *     return { success: true, errors: [] }
 *   },
 * }
 * let purge = purger(site)
 * let first = purge(['app:a'])
 * await started.promise
 * let then = [purge(['app:b']), purge(['app:c', 'app:b'])]
 * slow.resolve()
 * await Promise.all([first, ...then])
 * assertEquals(sent, [['app:a'], ['app:b', 'app:c']])
 * ```
 */
export let purger = (
  site: Purges,
  wait: (ms: number) => Promise<void> = sleep,
  now: () => number = Date.now,
  account: Quota = quota(wait, now),
): (tags: string[], spread?: boolean, held?: Held) => Promise<void> => {
  let owed: Round | null = null
  let flying = false
  let send = async (r: Round) => {
    let batch = [...r.tags].slice(0, BATCH)
    r.sent = now()
    let said = await site.purge(batch)
    if (said.success) { for (let tag of batch) r.tags.delete(tag) }
    else {
      let limited = said.errors.some((e) => e.code == LIMITED)
      if (limited) account.limited()
      if (!limited || ++r.refused == TRIES) {
        throw new Unpurged(
          `purge of ${batch.length} tags refused: ${
            said.errors.map((e) => `${e.code} ${e.message}`).join('; ')
          }`,
        )
      }
    }
    if (r.tags.size) owed = merge(r, owed)
    else r.done.resolve()
  }
  // Writers in one turn share the first purge, and everything owed while a
  // purge flies or waits for its token shares the next.
  let fly = async () => {
    await null
    while (owed) {
      let next = owed
      await account.take(() => hold(next))
      let r = owed
      owed = null
      await send(r).catch((e) => r.done.reject(e))
    }
    flying = false
  }
  return (tags: string[], spread = false, held?: Held): Promise<void> => {
    if (!tags.length) return Promise.resolve()
    owed ??= round()
    for (let tag of tags) owed.tags.add(tag)
    if (held) owed.waiting ? tell(held) : owed.held.push(held)
    if (!flying) {
      flying = true
      void fly()
    }
    let r = owed
    return spread
      ? r.done.promise.then(() => wait(Math.max(0, r.sent + SPREAD - now())))
      : r.done.promise
  }
}

/**
 * The one Durable Object every purge goes through: it holds no graph and no
 * storage, only its `share` of the account's bucket in memory, which a new
 * instance starts full. It purges through `site`, the binding of the
 * entrypoint whose cache it empties. `purge` is its entry, held open while it
 * waits for a token. A purge refused is its caller's to hear and report; the
 * object says it on the console.
 */
export class Purger extends Durable {
  #purge: (tags: string[], spread?: boolean, held?: Held) => Promise<void>
  constructor(
    ctx: State,
    site?: Partial<Purges>,
    extra?: Partial<Purges>,
    share?: number,
  ) {
    super(ctx, { report: (e, entry) => console.error('Purger', entry, e) })
    let account = quota(sleep, Date.now, share)
    let sites = [site, ...extra ? [extra] : []].map((entry) =>
      purger({ purge: (tags) => entry!.purge!(tags) }, sleep, Date.now, account)
    )
    this.#purge = async (tags, spread, held) => {
      let told = held && once(held)
      let results = await Promise.allSettled(
        sites.map((send) => send(tags, spread, told)),
      )
      for (let result of results) {
        if (result.status == 'rejected') throw result.reason
      }
    }
  }
  purge(tags: string[], spread = false, held?: Held): Promise<void> {
    return this.enter('purge', () => this.#purge(tags, spread, held))
  }
}

let once = (held: Held): Held => {
  let told = false
  return () => told ? undefined : (told = true, held())
}

/** The {@link Purger}'s binding. */
export type Purgers = {
  idFromName(name: string): unknown
  get(id: unknown): {
    purge(tags: string[], spread?: boolean, held?: Held): Promise<void>
  }
}

/** Purge `tags` from the cache through the {@link Purger} bound as
 * `purgers`, and with `spread`, wait until they are gone from every colo's;
 * `held` hears once that the purge waits for the account's bucket. Where
 * there is no cache (a test run, `wrangler dev`) none is bound, so there is
 * nothing to do.
 *
 * The runtime can cut the call to the Purger off (`Network connection
 * lost.`, `retryable`) or drop it from a busy Purger's queue. Purging a tag
 * twice takes nothing more out of the cache, so the call is sent again on a
 * fresh stub with the backoff a store's call takes (@yaks/durable-object
 * `retried`), each pause waited out as `wait` waits one. */
export let purge = (
  purgers: Purgers | undefined,
  tags: string[],
  spread = false,
  held?: Held,
  wait: (ms: number) => Promise<void> = jittered(),
): Promise<void> => {
  if (!purgers || !tags.length) return Promise.resolve()
  let send = () =>
    purgers.get(purgers.idFromName('purger')).purge(tags, spread, held)
  return retried(send, true, unserved, wait)
}

/**
 * A purge for a caller that would wait only to answer: `landed` is true once
 * the purge has landed (with `spread`, everywhere), and false as soon as it
 * waits for the account's bucket, while `whole` goes on to land it. `whole`
 * is the caller's to keep alive and to hear fail; `landed` follows it.
 *
 * ```ts
 * import { promptly, type Purgers } from '@yaks/workerd/purge'
 * import { assertEquals } from '@std/assert'
 * let tokens = 1
 * let late = Promise.withResolvers<void>()
 * let purgers: Purgers = {
 *   idFromName: () => 'purger',
 *   get: () => ({
 *     purge: async (_tags, _spread, held) => {
 *       if (tokens-- > 0) return
 *       held?.()
 *       await late.promise
 *     },
 *   }),
 * }
 * assertEquals(await promptly(purgers, ['app:a'], true).landed, true)
 * let waiting = promptly(purgers, ['app:a'], true)
 * assertEquals(await waiting.landed, false)
 * late.resolve()
 * await waiting.whole
 * ```
 */
export let promptly = (
  purgers: Purgers | undefined,
  tags: string[],
  spread = false,
): { whole: Promise<void>; landed: Promise<boolean> } => {
  let held = Promise.withResolvers<boolean>()
  let whole = purge(purgers, tags, spread, () => held.resolve(false))
  return {
    whole,
    landed: Promise.race([whole.then(() => true), held.promise]),
  }
}
