// The bell of the workers beside a store (./work.ts). A run owed to one is a
// row; what tells the worker to come for it is a look at the rows, never the
// code that wrote them. The store looks as a commit leaves work behind, and
// again from whatever it sleeps by (`Ringer.next`), so a ring that was lost,
// or a worker that died, costs the run a wait and nothing else.
import type { Access } from '@yaks/graph'
import { backoff } from '@yaks/fp'
import { and, eq, fields, gt, limit, order, time } from '@yaks/query'
import { LOOK, owing, ready } from './ready.ts'

/** The workers that run some of a store's effects for it. */
export type Hired = {
  /** the effects each worker has the code of, by the worker's name */
  workers: Readonly<Record<string, string[]>>
  /** the workers a person waits on: a run of theirs that starts over five
   * seconds late is reported */
  realtime?: string[]
  /** Tell a worker this store has ready runs for it. It carries none of
   * them, and settles once the worker heard, not once it has worked. */
  ring: (worker: string) => unknown
  /** the store */
  graph: () => Pick<Access, 'rows'>
  /** Aborted as the store stops: it looks for no more runs, and a look or a
   * ring its closing cut short is no failure. */
  signal?: AbortSignal
}

/** A store's bell. */
export type Ringer = {
  /** A commit left work: ring each worker that has a ready run. */
  heard: () => Promise<void>
  /** Ring each worker whose ready run nobody came for, and answer when to ask
   * again (ms): null once none of theirs is owed. */
  next: () => Promise<number | null>
}

type Owing = Awaited<ReturnType<typeof owing>>

// The longest a run nobody came for waits between two rings.
let LONGEST = 60_000

/** The bell over `hired`; a ring that fails goes to `report`. */
export let ringer = (
  { workers, ring, graph }: Hired,
  opts: { now: () => number; report: (err: unknown, worker: string) => void },
): Ringer => {
  // Each worker's rings for runs still ready: how many, and when the last was.
  // Lost with the process, which then rings at once.
  let rung = new Map<string, { n: number; at: number }>()
  let wait = (n: number) => Math.min(LONGEST, backoff(n))
  // Not awaited: a store waits on no worker.
  let tell = (worker: string) =>
    void (async () => await ring(worker))()
      .catch((err) => opts.report(err, worker))
  let waiting = async (names: string[], now: number) =>
    (await graph().rows(
      and(...ready(names).clauses, limit(1), fields('entity.eid')),
      { unordered: true, keyed: true, now },
    )).length > 0

  // When the first run held or put off past `now` comes free. A short page
  // holds every pending run; past a full one, each handler's `next` and
  // `lease_expiry` index says its own without a sort.
  let soonest = async ({ page, names }: Owing, now: number) => {
    let at = Infinity
    if (page.length < LOOK) {
      for (let row of page) {
        for (let prop of ['effect.next', 'effect.lease_expiry']) {
          let due = Date.parse(String(row[prop]))
          if (due > now) at = Math.min(at, due)
        }
      }
      return at
    }
    for (let name of names) {
      for (let prop of ['effect.next', 'effect.lease_expiry']) {
        let [row] = await graph().rows(
          and(
            eq('effect.handler', name),
            eq('effect.state', 'pending'),
            gt(prop, time('now')),
            order(prop),
            limit(1),
            fields(prop),
          ),
          { unordered: true, keyed: true, now },
        )
        if (row) at = Math.min(at, Date.parse(String(row[prop])))
      }
    }
    return at
  }

  let staff = Object.entries(workers).filter(([, names]) => names.length)
  let everyone = [...new Set(staff.flatMap(([, names]) => names))]
  // What each worker's handlers owe, from one read of them all where it holds
  // every run.
  let looked = async (): Promise<(names: string[]) => Promise<Owing>> => {
    let all = await owing(graph(), everyone)
    return async (names) => {
      if (all.page.length == LOOK) return await owing(graph(), names)
      let page = all.page.filter((row) =>
        names.includes(String(row['effect.handler']))
      )
      return { page, names: names.filter((name) => all.names.includes(name)) }
    }
  }
  return {
    heard: async () => {
      let now = opts.now(), of = await looked()
      for (let [worker, all] of staff) {
        let { names } = await of(all)
        if (!names.length || !await waiting(names, now)) continue
        rung.set(worker, { n: 1, ...rung.get(worker), at: now })
        tell(worker)
      }
    },
    next: async () => {
      let now = opts.now(), soon = Infinity, of = await looked()
      for (let [worker, all] of staff) {
        let owed = await of(all)
        let due = await soonest(owed, now)
        soon = Math.min(soon, due)
        if (!owed.names.length || !await waiting(owed.names, now)) {
          rung.delete(worker)
          continue
        }
        let was = rung.get(worker)
        // A run that came free since the last ring was never rung for: its
        // worker came and put it off, or died holding it. Only runs left
        // ready through a ring wait longer for the next.
        let fresh = !was || await soonest(owed, was.at) <= now
        let at = fresh ? now : was!.at + wait(was!.n)
        if (at <= now) {
          let n = fresh ? 1 : was!.n + 1
          rung.set(worker, { n, at: now })
          tell(worker)
          at = now + wait(n)
        }
        soon = Math.min(soon, at)
      }
      return Number.isFinite(soon) ? soon : null
    },
  }
}
