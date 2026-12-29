// The hourly receipts the directory keeps of its apps and people: when each was
// last used, when an app's store changed, when its code reported an error, and
// each retired query spelling its code still sends, so a translation in the
// grammar goes only once nothing sends it (T-123000). A receipt records the
// moment of the hour's first and is held until the hour's end, so repeated
// visits need no durable writes. Each colo marks what the store took in its
// cache, so the receipts an app's traffic sends grow with the colos it reaches,
// not with its requests or the isolates they start (T-3847).
//
// `scheduleUse`, `scheduleBy`, `scheduleMark` and `scheduleRetired` send them,
// `taking` answers them in the directory's store, and `using` stamps a use on
// what a person writes there.
import { type Bundle, identityEid, type Plugin } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import { type Built, line, parse, retired, sub } from '@yaks/query'
import { DIRECTORY } from '@yaks/platform/names'
import { storeOf } from '@yaks/store/door'
import { answered, KERNEL } from '@yaks/store/meta'
import { jittered, overloaded } from '@yaks/durable-object/resets'
import {
  background,
  type Bindings,
  defect,
  within,
} from '@yaks/workerd/defects'
import { tallying } from '@yaks/workerd/hops'
import type { Stored } from '@yaks/workerd/cache'
import { type Clock, system, within as inTime } from '@yaks/fp'
import { type Account, testIs } from '@yaks/platform/bots'
import type { Steps } from '@yaks/visits/funnel-step'

/** What a host lends a sender: its child stacks, the directory's among them,
 * where failures are reported, and the colo's cache of what the store took.
 * One with no children sends nothing. */
export type Sender = Bindings & {
  STORE?: Children
  CLOCK?: Clock
  USE_CACHE?: Shelf
}

/** The directory store's path for a use, a change or an error. */
export let USED = '/used'
/** The directory store's path for a retired query spelling. */
export let TRANSLATED = '/translated'

/** The end of the hour `now` is in, which is how long a receipt is held. */
export let useUntil = (now: number = Date.now()): string =>
  new Date((Math.floor(now / 3_600_000) + 1) * 3_600_000).toISOString()

/// stale(undefined, 1794238920000) -> true
/// stale('2026-11-09T14:05:00.000Z', 1794238920000) -> true
/// stale('2026-11-09T15:05:00.000Z', 1794238920000) -> false
/// stale('2026-11-09T16:00:00.000Z', 1794238920000) -> true
/** Whether a receipt at `now` writes its moment: nothing kept since the hour
 * began, or a moment kept ahead of now, which no use can be. A receipt keeps
 * the moment it happened and answers the hour's end (`useUntil`). */
export let stale = (kept: unknown, now: number = Date.now()): boolean =>
  typeof kept != 'string' ||
  !(Date.parse(kept) >= Math.floor(now / 3_600_000) * 3_600_000 &&
    Date.parse(kept) <= now)

/// returned('2026-11-01T10:00:00.000Z', '2026-11-02T11:00:00.000Z') -> true
/// returned('2026-11-01T23:00:00.000Z', '2026-11-02T01:00:00.000Z') -> false
/// returned('2026-11-01T10:00:00.000Z', '2026-11-01T22:00:00.000Z') -> false
/// returned(undefined, '2026-11-02T11:00:00.000Z') -> false
/** Whether a use at `at` is somebody coming back: at least a day after the
 * use before it (@yaks/visits/funnel-step `returned`). A first use is nobody
 * coming back. */
export let returned = (previous: unknown, at: string): boolean =>
  typeof previous == 'string' &&
  Date.parse(at) - Date.parse(previous) >= 86_400_000

// What an isolate holds for each key: the answer it may give again without
// asking, until when. A receipt the store took holds its hour's end. One an
// overloaded store refused through every resend (as a deploy restarts it, bug
// dbe06394) holds nothing for `REST`, so that store is asked once a minute
// from each colo, not once for every request behind the refusal. The colo's
// cache holds the same, for every isolate there.
type Held = { at: string | null; until: number }
let receipts = new WeakMap<Children, Map<string, Held>>()
// When this isolate began asking for each receipt it is asking for: a value,
// never the asking's promise, which settles only in the request that made it
// (@yaks/fp `Scope`). A request that finds one under way leaves it to that
// one; one whose request ended without an answer is asked again after
// `ASKING`.
let asking = new WeakMap<Children, Map<string, number>>()
let ASKING = 30_000

/** How long a colo holds back a receipt an overloaded store refused. */
export let REST: number = 60_000

/** The colo's cache of what the store took ({@link Sender} `USE_CACHE`). */
export type Shelf = () => Promise<Stored>

// How long a receipt waits on the colo's cache before it asks the store
// itself: a match takes a few milliseconds, and now and then seconds (T-1112).
let GLANCE = 500

let markAt = (r: Receipt) =>
  new Request(`https://uses.invalid${r.door}/${encodeURIComponent(r.key)}`)

// What the colo holds for a receipt, or null when it holds nothing or its
// cache can't say in time. A cache that fails is reported and asked around.
let glance = async (
  shelf: Shelf,
  r: Receipt,
  clock: Clock,
): Promise<Held | null> => {
  try {
    let held = await inTime(
      shelf().then((c) => c.match(markAt(r))).then((res) =>
        res?.json() as Promise<Held> | undefined
      ),
      GLANCE,
      clock,
    )
    return held && held.until > clock.now() ? held : null
  } catch (error) {
    defect(error, { request: 'read a use receipt mark', app: r.app })
    return null
  }
}

let mark = async (shelf: Shelf, r: Receipt, held: Held, clock: Clock) => {
  let seconds = Math.ceil((held.until - clock.now()) / 1000)
  if (seconds <= 0) return
  try {
    await (await shelf()).put(
      markAt(r),
      Response.json(held, {
        headers: { 'cache-control': `public, max-age=${seconds}` },
      }),
    )
  } catch (error) {
    defect(error, { request: 'mark a use receipt', app: r.app })
  }
}

// A receipt the platform store keeps until the hour it answers: one POST to
// `door` per `key` an hour, from this isolate, whatever the traffic.
type Receipt = {
  door: string
  key: string
  body: Record<string, string>
  request: string
  app: string
}

let schedule = (
  env: Sender,
  r: Receipt,
  retain?: (work: Promise<void>) => void,
): void => {
  if (!env.STORE) return
  let work = tallying(new Map(), () =>
    within(
      env,
      { request: r.request, app: r.app },
      () => receipt(env.STORE!, r, env.CLOCK, env.USE_CACHE),
      undefined,
      { retain },
    )).then(() => {})
  ;(retain ?? background)(work)
}

let receipt = (
  children: Children,
  r: Receipt,
  clock: Clock = system,
  shelf?: Shelf,
): Promise<string | null> => {
  let held = receipts.get(children)
  if (!held) receipts.set(children, held = new Map())
  let kept = held.get(r.key)
  if (kept && kept.until > clock.now()) return Promise.resolve(kept.at)
  let under = asking.get(children)
  if (!under) asking.set(children, under = new Map())
  let began = under.get(r.key)
  if (began != null && clock.now() - began < ASKING) {
    return Promise.resolve(null)
  }
  if (under.size >= 1000) {
    for (let [key, at] of under) {
      if (clock.now() - at >= ASKING) under.delete(key)
    }
  }
  under.set(r.key, clock.now())
  let hold = (at: string | null, until: number) => {
    if (held.size >= 1000) {
      for (let [key, h] of held) if (h.until <= clock.now()) held.delete(key)
      if (held.size >= 1000) held.delete(held.keys().next().value!)
    }
    held.set(r.key, { at, until })
    return at
  }
  // What the store said, held here and marked for the colo.
  let took = async (at: string | null, until: number) => {
    if (shelf) await mark(shelf, r, { at, until }, clock)
    return hold(at, until)
  }
  return (async () => {
    let colo = shelf && await glance(shelf, r, clock)
    if (colo) return hold(colo.at, colo.until)
    try {
      let at = await storeOf(children, DIRECTORY, undefined, jittered(clock))
        .consume(
          r.door,
          async (response) => {
            if (!response.ok) throw await answered(response)
            return (await response.json() as { at: string }).at
          },
          {
            method: 'POST',
            body: JSON.stringify(r.body),
          },
          KERNEL,
        )
      return await took(at, Date.parse(at))
    } catch (error) {
      defect(error, { request: r.request, app: r.app })
      return overloaded(error) ? await took(null, clock.now() + REST) : null
    }
  })().finally(() => under.delete(r.key))
}

let used = (eid: string): Receipt => ({
  door: USED,
  key: eid,
  body: { eid },
  request: 'record app use',
  app: eid,
})

// What an app's row keeps beside its use (@yaks/directory/directory-vocab). The
// platform store's `/used` answers it, and a store on the previous code hears
// only a use, so no deploy order refuses a receipt.
type Mark = 'changed' | 'errored'

let marked = (eid: string, word: Mark): Receipt => ({
  door: USED,
  key: `${word} ${eid}`,
  body: { eid, word },
  request: `record app ${word}`,
  app: eid,
})

let spoke = (eid: string, spelling: string): Receipt => ({
  door: TRANSLATED,
  key: `${eid} ${spelling}`,
  body: { eid, spelling },
  request: 'record a retired query spelling',
  app: eid,
})

/** This app or person was used. */
export let scheduleUse = (
  env: Sender,
  eid: string,
  retain?: (work: Promise<void>) => void,
): void => schedule(env, used(eid), retain)

/** A write changed this app's store, or its code reported an error. */
export let scheduleMark = (
  env: Sender,
  eid: string,
  word: Mark,
  retain?: (work: Promise<void>) => void,
): void => schedule(env, marked(eid, word), retain)

/** The person who did it is active too: their calls and page views count. */
export let scheduleBy = (
  env: Sender,
  who: { person: string | null; administrative?: boolean },
  eid: string,
  retain?: (work: Promise<void>) => void,
): void => {
  if (who.administrative) return
  scheduleUse(env, eid, retain)
  if (who.person) scheduleUse(env, who.person, retain)
}

/** Send a use and answer what holds it: the hour's end, or null where the store
 * could not say or another request is asking. */
export let recordUse = (
  children: Children,
  eid: string,
  clock?: Clock,
  shelf?: Shelf,
): Promise<string | null> => receipt(children, used(eid), clock, shelf)

/// retiredIn('.drill!&.doc?') -> ['.drill!', '.doc?']
/// retiredIn('.drill ?doc') -> []
/// retiredIn('.a!=') -> []
/** The retired spellings in a query line. One that does not parse is the door's
 * to refuse, and has none here. */
export let retiredIn = (query: string): string[] => {
  try {
    return retired(parse(query))
  } catch {
    return []
  }
}

/// isRetired('.drill!') -> true
/// isRetired('.drill') -> false
/// isRetired('.a! .b?') -> false
/// isRetired('.a!=') -> false
/** Whether `s` is one retired query spelling, as {@link retiredIn} says them. */
export let isRetired = (s: string): boolean => {
  let old = retiredIn(s)
  return old.length == 1 && old[0] == s
}

/** That app's code sent these retired query spellings (T-123000). */
export let scheduleRetired = (
  env: Sender,
  eid: string,
  spellings: string[],
  retain?: (work: Promise<void>) => void,
): void => {
  for (let s of new Set(spellings)) schedule(env, spoke(eid, s), retain)
}

/** What the directory's store lends the door its receipts arrive at. `write` is
 * the kernel's own, unstamped, since a receipt is nobody's edit. */
export type Taker = {
  read: (query: Built) => Bundle[] | Promise<Bundle[]>
  write: (bundles: Bundle[]) => unknown
  /** where somebody coming back is counted */
  steps?: Steps
  clock?: Clock
}

let refused = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status })

let named = (eid: unknown): eid is string =>
  typeof eid == 'string' && /^[a-zA-Z0-9_-]+$/.test(eid)

// The hour's first use says when it happened; the answer names the hour's end,
// which is how long a caller holds its receipt.
let takeUse = async (
  { eid, word }: Record<string, unknown>,
  { read, write, steps, clock = system }: Taker,
): Promise<Response> => {
  if (!named(eid)) return refused(400, 'Refused', 'an entity id is required')
  let mark: Mark | null = word === 'changed' || word === 'errored' ? word : null
  let [row] = await read(
    line`.entity.eid=${eid} ${
      sub(
        mark
          ? line`?${mark}`
          : line`?used ?person ?email ?phone ?test ?newcomer`,
      )
    }`,
  )
  if (!row) return refused(404, 'NotFound', 'no such entity')
  let kept = mark ?? 'used', now = clock.now()
  let previous = (row[kept] as { at?: unknown } | undefined)?.at
  if (stale(previous, now)) {
    let at = new Date(now).toISOString()
    await write([{ entity: { eid }, [kept]: { at } }])
    if (steps && !mark && row.person && returned(previous, at)) {
      let who = (row.email as { address?: string } | undefined)?.address
      let funnel = await import('@yaks/visits/funnel-step')
      funnel.step(steps, 'returned', undefined, {
        who: who ?? null,
        person: testIs(row as Account) ? undefined : eid,
        at,
      })
    }
  }
  return Response.json({ at: useUntil(clock.now()) })
}

// The hour an app's code last sent a retired spelling, one row per app and
// spelling, for whoever means to drop the grammar's translation of it
// (M-37853).
let takeRetired = async (
  { eid, spelling }: Record<string, unknown>,
  { read, write, clock = system }: Taker,
): Promise<Response> => {
  if (
    !named(eid) || typeof spelling != 'string' || spelling.length > 200 ||
    !isRetired(spelling)
  ) {
    return refused(
      400,
      'Refused',
      'an app id and one retired spelling are required',
    )
  }
  let [app] = await read(line`.entity.eid=${eid}`)
  if (!app) return refused(404, 'NotFound', 'no such entity')
  let row = identityEid('translated', [eid, spelling])
  let [held] = await read(line`.entity.eid=${row} ?translated`)
  let at = useUntil(clock.now())
  let previous = (held?.translated as { at?: unknown } | undefined)?.at
  if (typeof previous == 'string' && previous >= at) at = previous
  else {
    await write([{
      entity: { eid: '$translated' },
      translated: { app: eid, spelling, at },
    }])
  }
  return Response.json({ at })
}

/** Take a receipt sent to {@link USED} or {@link TRANSLATED}, answering how long
 * its sender holds it. The host lets only its kernel reach this. */
export let taking = async (
  request: Request,
  taker: Taker,
): Promise<Response> => {
  let take = { [USED]: takeUse, [TRANSLATED]: takeRetired }[
    new URL(request.url).pathname
  ]
  if (!take || request.method != 'POST') {
    return refused(404, 'NotFound', 'no route')
  }
  return await take(await request.json() as Record<string, unknown>, taker)
}

/** Whoever writes one of the directory's rows has used it, where `allowed` says
 * the write under way counts. */
export let using = (allowed: () => boolean): Plugin => ({
  name: '@yaks/directory/used',
  rules: [{
    name: 'used',
    phase: 'stamp',
    match: '.entity, #Actor, #Now',
    run: (row) => {
      let actor = row.$actor ?? row.Actor
      return allowed() && (actor.by || actor.via)
        ? { used: { at: row.Now.at } }
        : undefined
    },
  }],
})
