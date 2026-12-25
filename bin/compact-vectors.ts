#!/usr/bin/env -S deno run -A
// Move a graph file's stored vectors from floats to int8 codes, a window of
// rows to a transaction (@yaks/embedding compact.ts), while everything serves.
// After each window it waits as long as the window took, so other writers get
// their turn. Rows already moved are passed over, so an interrupted run is
// started again, from the owner it last printed or from the beginning.
//
//   deno run -A bin/compact-vectors.ts <file> [rows a window] [after owner]
//
// Run it once every process reads codes (93696255e0). Delete it, and
// compact.ts, once every file has moved.
import { statements } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { compact } from '../packages/embedding/compact.ts'

let [path, rows = '512', from = '0'] = Deno.args
if (!path) {
  console.error('usage: bin/compact-vectors.ts <file> [rows] [after owner]')
  Deno.exit(2)
}
Deno.statSync(path) // a mistyped name is refused, never made
let driver = open(path), db = statements(driver)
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
    } s, through owner ${after}; ms a window: half under ${at(.5)}, ` +
      `99% under ${at(.99)}, longest ${at(1)}`,
  )
}
try {
  for (;;) {
    let t = performance.now()
    let next = await compact(db, after, Number(rows))
    if (next == null) break
    let ms = performance.now() - t
    took.push(ms)
    after = next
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
