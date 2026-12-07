import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { eidFilter, mayHold } from './filter.ts'

// A filter never says a held eid is absent, and says about one absent eid in
// thirty thousand may be held, at every size.
test('an eid filter holds every eid it was made of, and few others', () => {
  for (let n of [0, 1, 40, 5000]) {
    let held = Array.from({ length: n }, () => crypto.randomUUID())
    let f = eidFilter(held)
    assertEquals(held.filter((e) => !mayHold(f, e)), [])
    let others = Array.from({ length: 20000 }, () => crypto.randomUUID())
    let wrong = others.filter((e) => mayHold(f, e)).length
    assert(wrong < 20000 * 0.002, `${wrong} of 20000 at ${n}`)
  }
})
