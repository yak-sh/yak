/**
 * Days counted a slice at a time, so counting one again costs what changed.
 * A counter keeps each slice's sum (./tally.ts `gathered`) and reads a slice
 * again only where it no longer holds: a commit it heard touched one of its
 * requests, a model it weighed has another price, or a request bills another
 * account. A count from nothing is the same fold with every slice missing, so
 * both end in the same numbers. Each slice is its own read, so a whole day
 * leaves the thread free between them.
 *
 * The slices are kept as `spend_slice` rows, and how far into the store's feed
 * they are true as `spend_heard`, so a counter in a later process takes them up
 * and hears what was committed since. Slices are written before the place
 * moves: a process that ends between leaves slices newer than their place,
 * which costs a slice counted twice and never a wrong one.
 *
 * What a session carried and worked on is read for each tally and shared over
 * the sums last, so a task claimed late moves a day's split and recounts
 * nothing.
 *
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Stale, token } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { Price } from '@yaks/model'
import { sleep } from '@yaks/fp'
import {
  listed,
  nextRequest,
  payers,
  pricing,
  requests,
  signedFor,
  workOf,
} from './day.ts'
import {
  gathered,
  join,
  modelsOf,
  nothing,
  settled,
  sharing,
  type Spend,
  type Sum,
} from './tally.ts'
import { dayEid, dayOf, midnight } from './window.ts'

/** How long a slice of a day is, in milliseconds. */
export let SLICE = 10 * 60 * 1000

let SLICES = 864e5 / SLICE

/** The version of what a slice holds: raise it when a request is added up
 * another way (./tally.ts `gathered`), so kept slices are counted again. */
export let VERSION = 1

let KEPT = 'spend_slice'
let HEARD = 'spend_heard'
let HEARD_EID = identityEid(HEARD, ['tally'])
// How many slices one read or write carries, each up to about 30 KB.
let BATCH = 4
let GET = 500

// What a commit writes that can make a request, or change what one cost.
let WEIGHED = [
  'ask',
  'usage',
  'cost',
  'context_parts',
  'using',
  'tombstone',
  '$delete',
]

type Slice = {
  sum: Sum
  /** each model its requests may be weighed at, and its price then */
  prices: Map<Eid, string>
  /** the requests that do not say who paid, and who was found to */
  payers: [Bundle, Eid | undefined][]
  /** the requests it counts */
  requests: Eid[]
}

type Day = {
  slices: (Slice | undefined)[]
  /** the slice each request was counted in */
  places: Map<Eid, number>
}

/** Days counted, and what has been heard of them since. */
export type Counter = {
  /** take note of what a commit wrote */
  hear: (bundles: Bundle[]) => void
  /** commits went unheard: count everything again */
  miss: () => void
  /** let go of the days before this one */
  forget: (before: string) => void
  /** whether a day counted before has changed since */
  owes: (day: string) => Promise<boolean>
  /** take up the slices an earlier process kept: the feed's place to hear
   * from, or none where there is nothing to take up */
  load: () => Promise<number | undefined>
  /** keep what is counted, true up to this place in the feed */
  save: (seq: number, signal?: AbortSignal) => Promise<void>
  /** a day's tally, kept on its row */
  tally: (day: string) => Promise<Spend>
}

// How long adding up may hold the thread before other work gets a turn, in ms.
let HOLD = 10

// Take every step, letting the thread go whenever they have held it a while,
// and once they are done, so what follows starts a turn of its own.
let eased = async (steps: Iterable<unknown>) => {
  let from = performance.now()
  for (let _ of steps) {
    if (performance.now() - from < HOLD) continue
    await sleep(0)
    from = performance.now()
  }
  await sleep(0)
}

let joining = function* (to: Sum, slices: Iterable<Slice | undefined>) {
  for (let s of slices) yield join(to, s!.sum)
}

let said = (price?: Price) => JSON.stringify(price ?? null)

/** A counter over a graph. It hears nothing by itself: whoever holds it past
 * one tally hands it every commit, or says some were missed. */
export let counter = (g: Graph): Counter => {
  let days = new Map<string, Day>()
  let heard = new Set<Eid>()
  // What each kept row holds, and whether the place has a row.
  let saved = new Map<Eid, Slice | undefined>()
  let placed = false

  // Drop each slice a heard commit touched: the one that counted the row, and
  // the one its date puts it in now. What is heard from here on waits for the
  // next look, since the reads that follow may not see it.
  let look = async () => {
    let news = [...heard]
    heard.clear()
    if (!days.size) return
    try {
      for (let i = 0; i < news.length; i += GET) {
        let some = news.slice(i, i + GET)
        for (let { slices, places } of days.values()) {
          for (let eid of some) {
            let at = places.get(eid)
            if (at != null) slices[at] = undefined
          }
        }
        for (let b of await g.get(some, ['created'])) {
          let at = Date.parse(
            String((b?.created as { at?: string } | undefined)?.at),
          )
          if (!Number.isFinite(at)) continue
          let day = days.get(dayOf(at))
          if (day) day.slices[Math.floor(at % 864e5 / SLICE)] = undefined
        }
      }
    } catch (e) {
      days.clear()
      throw e
    }
  }

  // Count the slices that are missing, or were weighed at a price or billed
  // to an account that is another now.
  let count = async (day: string, { slices, places }: Day) => {
    let prices = await pricing(g)
    let paying = await payers(g)
    let kept = slices.flatMap((s) => s?.payers.map(([b]) => b) ?? [])
    let payer = await paying(kept)
    let start = Date.parse(midnight(day))
    let at = (n: number) => new Date(start + n * SLICE).toISOString()
    // The first slice from here on that can hold a request, once one was empty.
    let next = 0
    for (let i = 0; i < SLICES; i++) {
      let s = slices[i]
      if (
        s && [...s.prices].every(([m, was]) => was == said(prices.get(m))) &&
        s.payers.every(([b, was]) => was == payer(b))
      ) continue
      let rows = i < next ? [] : await requests(g, at(i), at(i + 1))
      if (!rows.length && i >= next) {
        let found = await nextRequest(g, at(i + 1), at(SLICES))
        next = found ? Math.floor((Date.parse(found) - start) / SLICE) : SLICES
      }
      let of = rows.length ? await paying(rows) : () => undefined
      let paid = rows.map((b) => [b, of(b)] as [Bundle, Eid | undefined])
      slices[i] = {
        sum: gathered(nothing(day), rows, {
          prices,
          plans: new Map(
            paid.flatMap(([b, p]): [Eid, Eid][] =>
              p ? [[b.entity.eid, p]] : []
            ),
          ),
        }),
        prices: new Map(
          rows.flatMap(modelsOf).map((m) => [m, said(prices.get(m))]),
        ),
        // Only what finds the payer is kept of a request.
        payers: paid.filter(([b]) => !signedFor(b)).map((
          [{ entity, using, lines, entry }, p],
        ) => [{ entity, using, lines, entry } as Bundle, p]),
        requests: rows.map((b) => b.entity.eid),
      }
      for (let b of rows) places.set(b.entity.eid, i)
    }
  }

  let dayAt = (day: string): Day => {
    let at = days.get(day)
    if (!at) {
      at = { slices: Array(SLICES).fill(undefined), places: new Map() }
      days.set(day, at)
    }
    return at
  }

  // Learn which rows stand, holding what is not yet known.
  let standing = async () => {
    let rows = await g.read('.spend_slice .fields=spend_slice.n')
    saved = new Map(rows.map((b) => [b.entity.eid, undefined]))
    let [row] = await g.get([HEARD_EID], [HEARD])
    let at = row?.[HEARD] as { seq: number; version: number } | undefined
    placed = !!at
    return at
  }

  let load = async (): Promise<number | undefined> => {
    if (!g.vocab.comp(HEARD)) return
    let at = await standing()
    let eids = [...saved.keys()]
    if (at?.version != VERSION) {
      // The place goes first: without it no slice is taken for a true one.
      if (at) await g.book([{ entity: { eid: HEARD_EID }, $delete: true }])
      placed = false
      return
    }
    for (let i = 0; i < eids.length; i += BATCH) {
      for (let b of await g.get(eids.slice(i, i + BATCH), [KEPT])) {
        let k = b[KEPT] as Comp & { day: string; n: number }
        let s: Slice = {
          sum: k.sum as Sum,
          prices: new Map(Object.entries(k.prices as Record<Eid, string>)),
          payers: k.payers as Slice['payers'],
          requests: k.requests as Eid[],
        }
        let { slices, places } = dayAt(k.day)
        slices[k.n] = s
        for (let eid of s.requests) places.set(eid, k.n)
        saved.set(b.entity.eid, s)
      }
      await sleep(0)
    }
    return at.seq
  }

  let save = async (seq: number, signal?: AbortSignal) => {
    if (!g.vocab.comp(HEARD)) return
    try {
      await write(seq, signal)
    } catch (e) {
      // Another process wrote a row this one never read: the next save
      // writes over what stands.
      if (e instanceof Stale) await standing()
      throw e
    }
  }

  let write = async (seq: number, signal?: AbortSignal) => {
    await look()
    let now = new Map<Eid, [string, number, Slice]>()
    for (let [day, { slices }] of days) {
      slices.forEach((s, n) =>
        s && now.set(identityEid(KEPT, [day, String(n)]), [day, n, s])
      )
    }
    let fresh = { $was: { entity: { eid: token(null) } } }
    let writes: Bundle[] = [
      ...[...saved.keys()].filter((eid) => !now.has(eid))
        .map((eid) => ({ entity: { eid }, $delete: true as const })),
      ...[...now].filter(([eid, [, , s]]) => saved.get(eid) != s)
        .map(([eid, [day, n, s]]) => ({
          entity: { eid },
          [KEPT]: { day, n, ...s, prices: Object.fromEntries(s.prices) },
          ...saved.has(eid) ? {} : fresh,
        })),
    ]
    for (let i = 0; i < writes.length; i += BATCH) {
      // A process told to stop may have a successor writing these already.
      if (signal?.aborted) return
      let some = writes.slice(i, i + BATCH)
      await g.book(some)
      for (let { entity: { eid } } of some) {
        let s = now.get(eid)?.[2]
        if (s) saved.set(eid, s)
        else saved.delete(eid)
      }
      await sleep(0)
    }
    if (signal?.aborted) return
    await g.book([{
      entity: { eid: HEARD_EID },
      [HEARD]: { by: 'tally', seq, version: VERSION },
      ...placed ? {} : fresh,
    }])
    placed = true
  }

  let tally = async (day: string): Promise<Spend> => {
    await look()
    let kept = dayAt(day)
    await count(day, kept)
    // A model met with no price takes its list price, and the slices that met
    // it are counted again, so only a model the table lacks is left unpriced.
    let bare = new Set(kept.slices.flatMap((s) => s!.sum.spend.unpriced))
    if (bare.size && await listed(g, [...bare])) await count(day, kept)
    let sum = nothing(day)
    await eased(joining(sum, kept.slices))
    let sessions = Object.keys(sum.spend.sessions).filter(Boolean)
    await eased(sharing(sum, await workOf(g, day, sessions)))
    let spend = settled(sum.spend)
    // Saving a busy day's row takes tens of milliseconds by itself.
    await sleep(0)
    await g.apply([{ entity: { eid: dayEid(day) }, spend }], { trusted: true })
    return spend
  }

  return {
    hear: (bundles) => {
      for (let b of bundles) {
        let { eid } = b.entity
        if (
          WEIGHED.some((c) => c in b) ||
          [...days.values()].some((d) => d.places.has(eid))
        ) heard.add(eid)
      }
    },
    miss: () => days.clear(),
    forget: (before) => {
      for (let day of [...days.keys()]) if (day < before) days.delete(day)
    },
    owes: async (day) => {
      await look()
      return !!days.get(day)?.slices.some((s) => !s)
    },
    load,
    save,
    tally,
  }
}

/** Tally a day from all its requests and keep it on its row. */
export let recompute = (g: Graph, day: string): Promise<Spend> =>
  counter(g).tally(day)
