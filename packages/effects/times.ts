// How long runs waited and ran, kept after their rows are gone: one row a
// handler an hour.
//
//   effect_hour{handler, hour, waited, ran}
//
// Counts are held here and saved together, so a pass over many runs writes
// one row a handler. What a process killed before a save held is lost: these
// are for seeing where time goes, never for deciding what is owed.
import type { Access, Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { eidOf } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { and, fields, limit, lt } from '@yaks/query'
import { effectDoc } from './docs.ts'

/** The component the counts are kept in, as ./vocab.json declares it. */
export let HOURS = 'effect_hour'

/** How long an hour's counts are kept (ms). */
export let KEPT = 14 * 86_400_000

/** How long a run a person waits on may wait before it is reported (ms). */
export let LONG = 5_000

let HOUR = 3_600_000

// Each bucket's name and the time it ends below.
let BUCKETS: [string, number][] = [
  ['10ms', 10],
  ['100ms', 100],
  ['1s', 1_000],
  ['5s', 5_000],
  ['30s', 30_000],
  ['2m', 120_000],
  ['10m', 600_000],
  ['1h', HOUR],
]

/** Runs counted by how long they took, each under the bucket it fell in. */
export type Buckets = Record<string, number>

/** The bucket a time falls in: the first it is under, else `over`. */
/// bucket(0) -> '10ms'
/// bucket(1_000) -> '5s'
/// bucket(2 * 3_600_000) -> 'over'
export let bucket = (ms: number): string =>
  BUCKETS.find(([, end]) => ms < end)?.[0] ?? 'over'

/** Two counts as one, shortest bucket first. */
/// sum({ over: 1, '1s': 2 }, { '10ms': 1, '1s': 1 }) -> { '10ms': 1, '1s': 3, over: 1 }
export let sum = (a: Buckets, b: Buckets): Buckets =>
  Object.fromEntries(
    [...BUCKETS.map(([name]) => name), 'over']
      .map((k): [string, number] => [k, (a[k] ?? 0) + (b[k] ?? 0)])
      .filter(([, n]) => n),
  )

/** How long a run has waited since it fell due: since its `next` where a
 * backoff, a deferral or a retry set one, else since it was recorded. */
/// late({ at: '2026-01-01T00:00:00Z' }, Date.parse('2026-01-01T00:00:07Z')) -> 7000
/// late({ at: '2026-01-01T00:00:00Z', next: '2026-01-01T00:00:05Z' }, Date.parse('2026-01-01T00:00:07Z')) -> 2000
export let late = (row: Comp, now: number): number =>
  Math.max(0, now - Date.parse(String(row.next ?? row.at))) || 0

type Held = { handler: string; hour: string; waited: Buckets; ran: Buckets }

/** One process's counts, on their way to the graph. */
export type Times = {
  count: (what: 'waited' | 'ran', handler: string, ms: number) => void
  /** Add what was counted to the graph's rows. It never throws: what could
   * not be written is kept for the next save, and reported. */
  save: (g: Access) => Promise<void>
}

let eid = eidOf(effectDoc, HOURS)

/** Counts by the hour `now` is in. */
export let times = (o: {
  now: () => number
  report: (err: unknown) => void
  /** how the write is made (`PoolOpts.free`) */
  free?: <T>(write: () => Promise<T>) => Promise<T>
}): Times => {
  let held = new Map<string, Held>()
  let free = o.free ?? (<T>(write: () => Promise<T>) => write())
  let add = (h: Held) => {
    let key = eid(h.handler, h.hour), was = held.get(key)
    held.set(key, {
      ...h,
      waited: sum(was?.waited ?? {}, h.waited),
      ran: sum(was?.ran ?? {}, h.ran),
    })
  }
  let write = async (g: Access, mine: Map<string, Held>) => {
    let found = new Map(
      (await g.get([...mine.keys()], [HOURS]))
        .map((b) => [b.entity.eid, b[HOURS] as Comp]),
    )
    let rows = [...mine].map(([eid, h]): Bundle => {
      let was = found.get(eid)
      return {
        entity: { eid },
        [HOURS]: {
          handler: h.handler,
          hour: h.hour,
          waited: sum((was?.waited ?? {}) as Buckets, h.waited),
          ran: sum((was?.ran ?? {}) as Buckets, h.ran),
        },
        $was: {
          ...was ? {} : { entity: { eid: token(null) } },
          [HOURS]: {
            waited: token(was?.waited ?? null),
            ran: token(was?.ran ?? null),
          },
        },
      }
    })
    // A new hour's first row takes the oldest with it.
    let old = found.size == mine.size ? [] : await g.rows(
      and(
        lt(`${HOURS}.hour`, new Date(o.now() - KEPT).toISOString()),
        limit(100),
        fields('entity.eid'),
      ),
      { unordered: true, keyed: true },
    )
    await g.book([
      ...rows,
      ...old.map((r) => ({
        entity: { eid: String(r['entity.eid']) },
        $delete: true as const,
      })),
    ])
  }
  let saving = Promise.resolve()
  let save = async (g: Access) => {
    if (!held.size) return
    let mine = held
    held = new Map()
    if (!g.vocab.comp(HOURS)) return
    try {
      for (let n = 1;; n++) {
        try {
          return await free(() => write(g, mine))
        } catch (err) {
          // Another process added to a row between the read and the write.
          if (!(err instanceof Stale) || n == 5) throw err
        }
      }
    } catch (err) {
      for (let h of mine.values()) add(h)
      if (!(err instanceof Stale)) o.report(err)
    }
  }
  return {
    count: (what, handler, ms) =>
      add({
        handler,
        hour: new Date(Math.floor(o.now() / HOUR) * HOUR).toISOString(),
        waited: {},
        ran: {},
        [what]: { [bucket(ms)]: 1 },
      }),
    save: (g) => saving = saving.then(() => save(g)),
  }
}
