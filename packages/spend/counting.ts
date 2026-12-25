/**
 * Days counted a slice at a time, so counting one again costs what changed.
 * A counter keeps each slice's sum (./tally.ts `gathered`) and reads a slice
 * again only where it no longer holds: a commit it heard touched one of its
 * requests, a model it weighed has another price, or a request bills another
 * account. A count from nothing is the same fold with every slice missing, so
 * both end in the same numbers. Each slice is its own read, so a whole day
 * leaves the thread free between them.
 *
 * What a session carried and worked on is read for each tally and shared over
 * the sums last, so a task claimed late moves a day's split and recounts
 * nothing.
 *
 * @module
 */
import type { Bundle, Eid, Graph } from '@yaks/graph'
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
      }
      for (let b of rows) places.set(b.entity.eid, i)
    }
  }

  let tally = async (day: string): Promise<Spend> => {
    await look()
    let kept = days.get(day)
    if (!kept) {
      kept = { slices: Array(SLICES).fill(undefined), places: new Map() }
      days.set(day, kept)
    }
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
    tally,
  }
}

/** Tally a day from all its requests and keep it on its row. */
export let recompute = (g: Graph, day: string): Promise<Spend> =>
  counter(g).tally(day)
