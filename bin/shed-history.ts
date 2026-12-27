// T-11318, once: clear the open rows main no longer keeps in
// `$archetype$versions`, which each entity's archetype pointer answers for.
// App stores do this through maintain(); nothing calls that on the box.
//
//   deno run -A bin/shed-history.ts <db> [rows a page, 500] [ms between, 50]
//     [longest lock in ms, 2000]
//
// Run it only once every process on the store runs the code that reads the
// pointer. A page that holds the write lock longer than the limit is its last:
// it says so and exits 1. The next run resumes there, and one after the end
// changes nothing.
import { stopwatch } from '@yaks/benchmark'
import { sleep } from '@yaks/fp'
import { SHEDDING, shedPage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { meta } from '../packages/sqlite/meta.ts'
import { unit } from '../packages/sqlite/unit.ts'

let [path, rows = '500', rest = '50', most = '2000'] = Deno.args
if (!path) {
  throw new Error('usage: shed-history.ts <db> [rows] [rest ms] [lock ms]')
}
let db = open(path)
let marks = meta(db)
if (marks.get(SHEDDING) == null) {
  throw new Error('this store has not been installed by the code that needs it')
}
let pages = 0, longest = 0, stopped = false, total = stopwatch()
for (;;) {
  let at = marks.get(SHEDDING)
  if (at == 'done') break
  // From when the lock is taken, not while another writer is waited for.
  let took = stopwatch()
  unit(db, () => {
    took = stopwatch()
    let last = shedPage(db, Number(at), Number(rows))
    marks.set(SHEDDING, last == null ? 'done' : String(last))
  })
  let held = took().value
  longest = Math.max(longest, held)
  if (++pages % 1000 == 0) console.log(JSON.stringify({ pages, at, longest }))
  stopped = held > Number(most)
  if (stopped) break
  await sleep(Number(rest))
}
console.log(JSON.stringify({ pages, longest, stopped, ms: total().value }))
db.close()
if (stopped) Deno.exit(1)
