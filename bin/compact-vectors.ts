#!/usr/bin/env -S deno run -A
// Move a graph file's stored vectors from floats to int8 codes, a window of
// rows to a transaction (@yaks/embedding compact.ts), while everything serves.
// After each window it waits as long as the window took, so other writers get
// their turn. Rows already moved are passed over, so an interrupted run is
// started again, from the owner it last printed or from the beginning.
//
// A window that holds the write lock past LIMIT stops the run, its rows moved.
//
//   deno run -A bin/compact-vectors.ts <file> [rows] [after owner] [windows]
//
// Run it once every process reads codes (93696255e0). Delete it, and
// compact.ts, once every file has moved.
import { statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { compact } from '../packages/embedding/compact.ts'

// A rehearsal may lower the limit; nothing raises it.
let LIMIT = Math.min(2000, Number(Deno.env.get('LOCK_LIMIT_MS') ?? 2000))
if (!(LIMIT >= 0)) throw new Error('LOCK_LIMIT_MS is not a number')
let [path, rows = '128', from = '0', most = 'Infinity'] = Deno.args
if (
  !path || !(Number(rows) > 0) || !(Number(from) >= 0) || !(Number(most) > 0)
) {
  console.error(
    'usage: bin/compact-vectors.ts <file> [rows] [after owner] [windows]',
  )
  Deno.exit(2)
}
Deno.statSync(path) // a mistyped name is refused, never made
let driver = open(path), sql = statements(driver)
// The lock is timed from when it is taken, not from when it is asked for.
let locked = 0
let db: typeof sql = {
  ...sql,
  atomic: (body) =>
    sql.atomic(() => {
      locked = performance.now()
      return body()
    }),
}
let took: number[] = [], after = Number(from), began = performance.now()
let said = began
let told = () => {
  let sorted = took.toSorted((a, b) => a - b)
  let at = (q: number) =>
    (sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0)
      .toFixed(0)
  console.log(
    `${took.length} windows in ${
      ((performance.now() - began) / 1000).toFixed(0)
    } s, through owner ${after}; ms a lock: half under ${at(.5)}, ` +
      `99% under ${at(.99)}, longest ${at(1)}`,
  )
}
try {
  while (took.length < Number(most)) {
    let next = await compact(db, after, Number(rows))
    if (next == null) break
    let ms = performance.now() - locked
    took.push(ms)
    after = next
    if (ms > LIMIT) {
      throw new Error(
        `Stopped: a window held the write lock ${
          ms.toFixed(0)
        } ms, past ${LIMIT}`,
      )
    }
    if (performance.now() - said > 10_000) {
      told()
      said = performance.now()
    }
    await new Promise((done) => setTimeout(done, Math.max(10, ms)))
  }
} finally {
  told()
  driver.close()
}
