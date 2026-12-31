// What ZFS was doing around a held thread. It writes a pool in batches (txgs),
// one sync at a time, and holds writers while a sync falls behind. It keeps a
// short history of them (/proc/spl/kstat/zfs/<pool>/txgs), so a report made
// after the hold can still say which syncs were slow and what they moved.
import { type Proc, proc } from './stall_writes.ts'

/** One sync: when its txg began to fill (`born`) and when it began and ended,
 * in ms before the reading (`to` is 0 while it runs), and the bytes the pool
 * read and wrote for its txg, which ZFS totals only once it ends. */
export type Sync = {
  born: number
  from: number
  to: number
  read?: number
  wrote?: number
}

/// syncs('txg birth\n7 1000000000 C 5 30 40 1 1 2000000000 0 0 3000000000', 9e9) -> [{ born: 8000, from: 6000, to: 3000, read: 30, wrote: 40 }]
/// syncs('txg birth\n7 1000000000 S 0 0 0 0 0 2000000000 0 0 0', 9e9) -> [{ born: 8000, from: 6000, to: 0 }]
/// syncs('txg birth\n7 1000000000 O 0 0 0 0 0 0 0 0 0', 9e9) -> []
/** The syncs a pool's `txgs` table lists. Its times are in ns: a txg's birth on
 * the clock `now` was read from, then how long it was open, quiescing, waiting
 * to sync and syncing. */
export let syncs = (table: string, now: number): Sync[] =>
  table.trim().split('\n').slice(1).flatMap((line) => {
    let [, birth, state, , read, wrote, , , open, quiesce, wait, sync] = line
      .trim().split(/\s+/)
    if (state != 'C' && state != 'S') return []
    let began = [birth, open, quiesce, wait].reduce((n, s) => n + Number(s), 0)
    let from = (now - began) / 1e6
    if (!Number.isFinite(from)) return []
    let born = (now - Number(birth)) / 1e6
    return state == 'S' ? [{ born, from, to: 0 }] : [{
      born,
      from,
      to: from - Number(sync) / 1e6,
      read: Number(read),
      wrote: Number(wrote),
    }]
  })

let ROOT = '/proc/spl/kstat/zfs'

// A kstat's header ends with the time it was read, on the txgs' clock.
let clock = (from: Proc): number =>
  Number(
    from.read(`${ROOT}/dmu_tx`).split('\n')[0].trim().split(/\s+/).at(-1),
  )

/** How long the sync now running has run, in ms: the longest where several
 * pools sync, and 0 where none does or there is no ZFS. What is written
 * meanwhile waits for the next sync, and makes that one longer. */
export let syncing = (from: Proc = proc): number => {
  try {
    let now = clock(from)
    return Math.max(
      0,
      ...[...from.list(ROOT)].flatMap((pool) => {
        try {
          return syncs(from.read(`${ROOT}/${pool}/txgs`), now)
            .filter((s) => !s.to).map((s) => s.from)
        } catch {
          return [] // a file of counters, not a pool
        }
      }),
    )
  } catch {
    return 0
  }
}

let SLOW = 1000, TOP = 4
let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
let mb = (bytes = 0) => `${(bytes / 1e6).toFixed(1)} MB`

/** The slowest syncs of a second or more in the last `ms`, a line for each
 * pool; nothing where there is no ZFS. Times are from the hold's start, and
 * negative for a sync that began before it. A sync writes what its txg took in
 * before it began, so `since` is how many ms ago the first of those named began
 * to fill: whoever made it slow wrote from then on. */
export let synced = (
  ms: number,
  from: Proc = proc,
): { lines: string[]; since: number } => {
  let since = ms
  try {
    let now = clock(from)
    let lines = [...from.list(ROOT)].flatMap((pool) => {
      let table: string
      try {
        table = from.read(`${ROOT}/${pool}/txgs`)
      } catch {
        return []
      }
      let during = syncs(table, now).filter((s) => s.from > 0 && s.to < ms)
      let slow = during.filter((s) => s.from - s.to >= SLOW)
        .sort((a, b) => (b.from - b.to) - (a.from - a.to))
      let told = slow.slice(0, TOP)
      since = Math.max(since, ...told.map((s) => s.born))
      return [
        `ZFS syncs of ${pool} during the hold: ${during.length}, ` +
        `${slow.length} of 1 s or more` +
        told.map((s) =>
          `; ${secs(s.from - s.to)} from ${secs(ms - s.from)}, ` +
          (s.wrote == undefined
            ? 'still running'
            : `pool read ${mb(s.read)} and wrote ${mb(s.wrote)}`)
        ).join(''),
      ]
    })
    return { lines, since }
  } catch {
    return { lines: [], since }
  }
}
