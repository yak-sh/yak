// What an object ran lately, so a request it held says what held it. A
// Durable Object runs one piece of work at a time, and its clock stands still
// while that work computes (@yaks/workerd/timing), so a request that waited behind a
// heavy read shows the wait as arriving late, never as a wait of its own. The
// work that ran meanwhile is the answer: each request, alarm and socket
// message the object took, when it began and ended on the object's clock, and
// the rows it read, which is what its compute cost when the clock could not
// say, with the statement that read the most. A piece of work keeps counting
// the rows of what it set off after it answered, such as the live pages a
// write moved. Each read is noted at the clock's time too, since a piece of
// work that waited out a window, its rows read before it or after, held no
// one in it: only what was read in the window was computed there.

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
 * between them, the most rows one of them read (`heaviest`), and whole, the
 * statement of theirs that read the most (`statement`), which a name cuts
 * short: a cut statement names a table, never which query it was. */
export type During = {
  named: string[]
  rows: number
  heaviest: number
  statement?: string
}

/** An object's recent work, as {@link held} keeps it. */
export type Lately = {
  begin: (what: string, at: number) => Ran
  read: (one: Ran, rows: number, at: number, shape?: () => string) => void
  end: (one: Ran, at: number) => void
  quiet: (from: number, to: number, except?: Ran) => number
  busiest: (from: number, to: number, except?: Ran) => number
  /** every row read in a window */
  rows: (from: number, to: number) => number
  during: (from: number, to: number, except?: Ran) => During
  asked: (from: number, to: number) => string[]
}

/** How many pieces of work an object remembers, and how many clock ticks
 * of their reads. */
let KEEP = 128
let TICKS = 1024

/** How many a report names, and how much of a statement's shape. */
let NAMED = 5
let SHAPE = 200

/** A statement this many rows or more is worth naming. */
export let HEAVY = 512

/**
 * An object's recent work: `begin` notes one and answers it, to count rows
 * on (`read`, at the clock's time) and to `end`; `during` says what
 * overlapped a window, heaviest first; `quiet` says how long before `to`, and
 * since `from`, the object began nothing else; `busiest` says the most rows
 * one piece of work read in a window, and `rows` what all of it read there;
 * `asked` says the queries that ran in
 * one, the most rows first, leaving out work that asked none. A request that
 * waited behind the object's own work waited that long, since a busy object
 * takes nothing new on; one that arrived late while the object kept taking others on was late
 * on its way. A quiet object is busy only if it read in the quiet: one that
 * read nothing then was idle, and a request it took late was late on its way.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let work = held()
 * let page = work.begin('GET /query', 0)
 * work.read(page, 4000, 0, () => 'select apps')
 * work.end(page, 30)
 * let write = work.begin('POST /apply', 10)
 * work.read(write, 300, 10)
 * work.end(write, 20)
 * work.end(work.begin('ws subscribe', 50), 60)
 * assertEquals(work.during(5, 40), {
 *   named: [
 *     'GET /query 4000 rows 30 ms, 4000 in one: select apps',
 *     'POST /apply 300 rows 10 ms',
 *   ],
 *   rows: 4300,
 *   heaviest: 4000,
 *   statement: 'select apps',
 * })
 * // A request sent at 0 and taken at 1500, after a socket message at 50.
 * let late = work.begin('GET /query', 1500)
 * assertEquals(work.quiet(0, 1500, late), 1450)
 * // The object took a request on at 1400, so it was not what held this one.
 * work.end(work.begin('GET /reads', 1400), 1410)
 * assertEquals(work.quiet(0, 1500, late), 100)
 * // The page read its rows at 0, before a quiet from 50, in which nothing
 * // read: the object was idle then. One that read in the quiet was busy.
 * assertEquals(work.busiest(50, 1400), 0)
 * work.read(page, 9000, 60)
 * assertEquals(work.busiest(50, 1400), 9000)
 * assertEquals(work.rows(0, 1400), 13300)
 * ```
 */
export let held = (keep = KEEP): Lately => {
  let ran: Ran[] = []
  // Rows read by clock tick: the clock stands still while the object
  // computes, so one piece of work's reads in one stretch are one tick.
  let ticks: { one: Ran; at: number; rows: number }[] = []
  return {
    begin: (what: string, at: number): Ran => {
      let one = { what, at, rows: 0 }
      ran.push(one)
      if (ran.length > keep) ran.shift()
      return one
    },
    read: (one: Ran, rows: number, at: number, shape?: () => string) => {
      one.rows += rows
      let last = ticks.at(-1)
      if (last?.one == one && last.at == at) last.rows += rows
      else if (ticks.push({ one, at, rows }) > TICKS) ticks.shift()
      if (shape && rows >= HEAVY && rows > (one.most ?? 0)) {
        one.most = rows
        one.shape = shape()
      }
    },
    end: (one: Ran, at: number) => void (one.end = at),
    quiet: (from: number, to: number, except?: Ran): number =>
      to - ran.reduce(
        (last, r) => r != except && r.at < to && r.at > last ? r.at : last,
        from,
      ),
    busiest: (from: number, to: number, except?: Ran): number => {
      let read = new Map<Ran, number>()
      for (let t of ticks) {
        if (t.one == except || t.at < from || t.at > to) continue
        read.set(t.one, (read.get(t.one) ?? 0) + t.rows)
      }
      return Math.max(0, ...read.values())
    },
    rows: (from: number, to: number): number =>
      ticks.reduce(
        (sum, t) => t.at < from || t.at > to ? sum : sum + t.rows,
        0,
      ),
    during: (from: number, to: number, except?: Ran): During => {
      let over = ran
        .filter((r) => r != except && r.at <= to && (r.end ?? to) >= from)
        .sort((a, b) => b.rows - a.rows || span(b, to) - span(a, to))
      let most = over.reduce<Ran | undefined>(
        (m, r) => (r.most ?? 0) > (m?.most ?? 0) ? r : m,
        undefined,
      )
      return {
        named: over.slice(0, NAMED).map((r) => said(r, to)),
        rows: over.reduce((n, r) => n + r.rows, 0),
        heaviest: over[0]?.rows ?? 0,
        ...most?.shape ? { statement: most.shape } : {},
      }
    },
    asked: (from: number, to: number): string[] =>
      ran.filter((r) => r.about && r.at <= to && (r.end ?? to) >= from)
        .sort((a, b) => b.rows - a.rows || span(b, to) - span(a, to))
        .slice(0, NAMED).map((r) => said(r, to)),
  }
}

let span = (r: Ran, now: number) => (r.end ?? now) - r.at

let said = (r: Ran, now: number) =>
  `${r.what}${r.about ? ` ${r.about}` : ''} ${r.rows} rows ${span(r, now)} ms` +
  (r.end == null ? ' running' : '') +
  (r.shape ? `, ${r.most} in one: ${r.shape.slice(0, SHAPE)}` : '')

/** The rows a millisecond of quiet takes to count as filled. Live, the meter's
 * stalls read about 26 for each, and a read that left the directory idle 8. */
let RATE = 15

/**
 * Whether one piece of work that read `rows` in a quiet of `ms` filled it, so
 * a request that arrived late waited behind it. Rows are what compute costs
 * when the clock cannot say, so a longer quiet takes more of them: a read
 * that took a small part of the quiet left the object idle for the rest, and
 * the request was late on its way.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // The hourly meter's stalls (bug 73244693, 2026-12-07 02:00 and 12:00 UTC).
 * assertEquals(filled(1405, 35869), true)
 * assertEquals(filled(1311, 33703), true)
 * // One `GET /reads` of 70 ms of CPU, before a request its caller sent late
 * // (the same bug, 2026-12-25 12:47 UTC).
 * assertEquals(filled(1402, 10775), false)
 * ```
 */
export let filled = (ms: number, rows: number): boolean => rows >= ms * RATE

/**
 * How late a request reached an object, and how much of that was before the
 * object's incarnation began (`unborn`): the runtime's, starting it after a
 * deploy or a storage reset. Only the rest (`late`) can be the object's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // Sent at 1000, the object born at 2500, the request taken at 3000.
 * assertEquals(lateness(1000, 2500, 3000), { arrived: 2000, unborn: 1500, late: 500 })
 * // Sent to an object already running, all its lateness can be the object's.
 * assertEquals(lateness(1000, 0, 3000), { arrived: 2000, unborn: 0, late: 2000 })
 * // No stamp says nothing late.
 * assertEquals(lateness(NaN, 2500, 3000), { arrived: 0, unborn: 0, late: 0 })
 * ```
 */
export let lateness = (
  sent: number,
  born: number,
  received: number,
): { arrived: number; unborn: number; late: number } => {
  let arrived = Number.isFinite(sent) ? Math.max(0, received - sent) : 0
  let unborn = Math.min(arrived, Math.max(0, born - (received - arrived)))
  return { arrived, unborn, late: arrived - unborn }
}
