// What an object ran lately, so a request it held says what held it. A
// Durable Object runs one piece of work at a time, and its clock stands still
// while that work computes (timing.ts), so a request that waited behind a
// heavy read shows the wait as arriving late, never as a wait of its own. The
// work that ran meanwhile is the answer: each request, alarm and socket
// message the object took, when it began and ended on the object's clock, and
// the rows it read, which is what its compute cost when the clock could not
// say. A piece of work keeps counting the rows of what it set off after it
// answered, such as the live pages a write moved.

/** One piece of work an object ran. `rows` grows while what it set off runs. */
export type Ran = { what: string; at: number; end?: number; rows: number }

/** How many pieces of work an object remembers. */
let KEEP = 128

/** How many a report names. */
let NAMED = 5

/**
 * An object's recent work: `begin` notes one and answers it, to count rows
 * on and to `end`; `during` names the heaviest that overlapped a window.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let work = held()
 * let read = work.begin('GET /query', 0)
 * read.rows += 4000
 * work.end(read, 30)
 * work.end(work.begin('POST /apply', 10), 20)
 * work.end(work.begin('ws message', 50), 60)
 * assertEquals(work.during(5, 40), ['GET /query 4000 rows 30 ms', 'POST /apply 0 rows 10 ms'])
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
    end: (one: Ran, at: number) => void (one.end = at),
    /** What ran between `from` and `to`, heaviest first. */
    during: (from: number, to: number, except?: Ran): string[] =>
      ran
        .filter((r) => r != except && r.at <= to && (r.end ?? to) >= from)
        .sort((a, b) => b.rows - a.rows || span(b, to) - span(a, to))
        .slice(0, NAMED)
        .map((r) =>
          `${r.what} ${r.rows} rows ${span(r, to)} ms${
            r.end == null ? ' running' : ''
          }`
        ),
  }
}

let span = (r: Ran, now: number) => (r.end ?? now) - r.at
