/**
 * The graph plugin: the module a server imports at `@yaks/spend/graph`. A
 * request written after its day ended, as when a transcript is read in after
 * the fact, marks its day's row `untallied`, so the duty (./service.ts) tallies
 * that day again without being asked. Today needs no mark: every pass tallies
 * it.
 *
 * Where no duty stands (the `pooled` option, as in a Durable Object), every
 * day a request is written on is marked, today too, and the mark owes a
 * `tally_days` run (./effects.ts) in the same transaction.
 *
 * @module
 */
import type { Bundle, Comp, Plugin } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { after } from '@yaks/fp'
import { dayEid, dayOf } from './window.ts'

/** The days before `today` the requests in a batch were made on. A batch's
 * stamps ride in bundles of their own, so a request's `created.at` is found by
 * its eid.
 *
 * ```ts
 * import { late } from '@yaks/spend/graph'
 * import { equal } from '@yaks/testing'
 * let asked = { entity: { eid: 'a' }, ask: {}, usage: { input_tokens: 1 } }
 * let made = (at: string) => ({ entity: { eid: 'a' }, created: { at } })
 * equal(late([asked, made('2026-10-20T12:00:00Z')], '2026-10-25'), ['2026-10-20'])
 * equal(late([asked, made('2026-10-25T01:00:00Z')], '2026-10-25'), [])
 * ```
 */
export let late = (bundles: Bundle[], today: string): string[] => {
  let asked = new Set(
    bundles.filter((b) => b.ask && b.usage).map((b) => b.entity.eid),
  )
  let days = new Set<string>()
  for (let b of bundles) {
    let at = (b.created as { at?: unknown } | null | undefined)?.at
    if (!asked.has(b.entity.eid) || typeof at != 'string') continue
    if (dayOf(at) < today) days.add(dayOf(at))
  }
  return [...days]
}

/** Mark each past day a batch adds requests to, inside its transaction, so a
 * day is never read in without being owed a tally. `now` is the clock. */
export let untallied = (now: () => number = Date.now): Plugin => ({
  name: '@yaks/spend',
  hooks: {
    commit: hook(['usage'], (bundles, tx) => {
      let days = late(bundles, dayOf(now()))
      if (!days.length) return bundles
      return after(
        tx.patch(days.map((day) => ({
          entity: { eid: dayEid(day) },
          untallied: { day },
        }))),
        () => bundles,
      )
    }),
  },
})

let part = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | null | undefined

/** Mark each day a batch's requests were asked on. The marks join the batch, so
 * the pool, whose hook comes after, owes each its run. A request's usage can arrive in a later write than its ask, so both are
 * read from the store. A day already waiting is left as it is, so a busy hour
 * writes one mark. */
export let owing = (now: () => number = Date.now): Plugin => ({
  name: '@yaks/spend',
  hooks: {
    commit: hook(['usage', 'cost'], (bundles, tx, _error, context) => {
      let eids = bundles.filter((b) => b.usage || b.cost)
        .map((b) => b.entity.eid)
      if (!eids.length) return bundles
      return after(tx.get(eids, ['ask', 'created']), (rows) => {
        let days = [
          ...new Set(rows.flatMap((b) => {
            let at = part(b, 'created')?.at
            return b?.ask && typeof at == 'string' ? [dayOf(at)] : []
          })),
        ]
        if (!days.length) return bundles
        return after(tx.get(days.map(dayEid), ['untallied']), (marks) => {
          let waiting = new Set(
            marks.filter((b) => part(b, 'untallied')?.at)
              .map((b) => b.entity.eid),
          )
          let fresh = days.filter((day) => !waiting.has(dayEid(day)))
          if (!fresh.length) return bundles
          let at = context?.now?.() ?? new Date(now()).toISOString()
          let owed = fresh.map((day): Bundle => ({
            entity: { eid: dayEid(day) },
            untallied: { day, at },
          }))
          return after(
            tx.patch(owed),
            () => [...bundles, ...owed.map((b) => ({ ...b, $quiet: true }))],
          )
        })
      })
    }),
  },
})

/** What a config can set. */
export type Options = {
  /** tally by effect rather than by the duty, for a host that sleeps */
  pooled?: boolean
}

/** The plugins this package adds to a graph. */
export let plugins = (_host?: unknown, options: Options = {}): Plugin[] => [
  options.pooled ? owing() : untallied(),
]
