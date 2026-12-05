// What an object ran lately, so a request it held says what held it. A
// Durable Object runs one piece of work at a time, and its clock stands still
// while that work computes (timing.ts), so a request that waited behind a
// heavy read shows the wait as arriving late, never as a wait of its own. The
// work that ran meanwhile is the answer: each request, alarm and socket
// message the object took, when it began and ended on the object's clock, and
// the rows it read, which is what its compute cost when the clock could not
// say, with the statement that read the most. A piece of work keeps counting
// the rows of what it set off after it answered, such as the live pages a
// write moved.

/** One piece of work an object ran. `rows` grows while what it set off runs;
 * `most` is the most one statement of it read, and `shape` that statement.
 * `about` is what it was asked, such as the query a socket subscribed to. */
export type Ran = {
  what: string
  entry?: string
  about?: string
  at: number
  end?: number
  rows: number
  most?: number
  shape?: string
}

/** What overlapped a window: the heaviest few, said, every row they read
 * between them, and the most rows one of them read (`heaviest`). */
export type During = { named: string[]; rows: number; heaviest: number }

/** How many pieces of work an object remembers. */
let KEEP = 128

/** How many a report names, and how much of a statement's shape. */
let NAMED = 5
let SHAPE = 200

/** A statement this many rows or more is worth naming. */
export let HEAVY = 512

/**
 * An object's recent work: `begin` notes one and answers it, to count rows
 * on (`read`) and to `end`; `during` says what overlapped a window, heaviest
 * first; `quiet` says how long before `to`, and since `from`, the object
 * began nothing else. A request that waited behind the object's own work
 * waited that long, since a busy object takes nothing new on; one that
 * arrived late while the object kept taking others on was late on its way.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let work = held()
 * let page = work.begin('GET /query', 0)
 * work.read(page, 4000, () => 'select apps')
 * work.end(page, 30)
 * let write = work.begin('POST /apply', 10)
 * work.read(write, 300)
 * work.end(write, 20)
 * work.end(work.begin('ws subscribe', 50), 60)
 * assertEquals(work.during(5, 40), {
 *   named: [
 *     'GET /query 4000 rows 30 ms, 4000 in one: select apps',
 *     'POST /apply 300 rows 10 ms',
 *   ],
 *   rows: 4300,
 *   heaviest: 4000,
 * })
 * // A request sent at 0 and taken at 1500, after a socket message at 50.
 * let late = work.begin('GET /query', 1500)
 * assertEquals(work.quiet(0, 1500, late), 1450)
 * // The object took a request on at 1400, so it was not what held this one.
 * work.end(work.begin('GET /reads', 1400), 1410)
 * assertEquals(work.quiet(0, 1500, late), 100)
 * ```
 */
export let held = (keep = KEEP) => {
  let ran: Ran[] = []
  return {
    begin: (what: string, at: number): Ran => {
      let one = { what, at, rows: 0 }
      ran.push(one)
      if (ran.length > keep) ran.shift()
      return one
    },
    read: (one: Ran, rows: number, shape?: () => string) => {
      one.rows += rows
      if (shape && rows >= HEAVY && rows > (one.most ?? 0)) {
        one.most = rows
        one.shape = shape().slice(0, SHAPE)
      }
    },
    end: (one: Ran, at: number) => void (one.end = at),
    quiet: (from: number, to: number, except?: Ran): number =>
      to - ran.reduce(
        (last, r) => r != except && r.at < to && r.at > last ? r.at : last,
        from,
      ),
    during: (from: number, to: number, except?: Ran): During => {
      let over = ran
        .filter((r) => r != except && r.at <= to && (r.end ?? to) >= from)
        .sort((a, b) => b.rows - a.rows || span(b, to) - span(a, to))
      return {
        named: over.slice(0, NAMED).map((r) => said(r, to)),
        rows: over.reduce((n, r) => n + r.rows, 0),
        heaviest: over[0]?.rows ?? 0,
      }
    },
  }
}

let span = (r: Ran, now: number) => (r.end ?? now) - r.at

let said = (r: Ran, now: number) =>
  `${r.what}${r.about ? ` ${r.about}` : ''} ${r.rows} rows ${span(r, now)} ms` +
  (r.end == null ? ' running' : '') +
  (r.shape ? `, ${r.most} in one: ${r.shape}` : '')
