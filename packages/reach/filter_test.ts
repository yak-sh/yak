import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { eidFilter, mayHold, probe } from './filter.ts'

// Uuid-shaped eids from a seeded sequence (mulberry32), so a run counts the
// same eids every time.
let eids = (seed: number, n: number): string[] => {
  let word = () => {
    seed = (seed + 0x6d2b79f5) >>> 0
    let t = seed
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0).toString(16).padStart(8, '0')
  }
  return Array.from({ length: n }, () => {
    let h = word() + word() + word() + word()
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${
      h.slice(17, 20)
    }-${h.slice(20, 32)}`
  })
}

// A filter never says a held eid is absent, and says about one absent eid in
// thirty thousand may be held, at every size. An eid probed once answers as
// the eid does.
test('an eid filter holds every eid it was made of, and few others', () => {
  let others = eids(1, 20000)
  for (let n of [0, 1, 23, 400, 5000]) {
    let held = eids(n + 2, n)
    let f = eidFilter(held)
    assertEquals(held.filter((e) => !mayHold(f, e)), [])
    let wrong = others.filter((e) => mayHold(f, e)).length
    assert(wrong <= 8, `${wrong} of 20000 at ${n}`)
    assertEquals(others.filter((e) => mayHold(f, probe(e))).length, wrong)
  }
})

// A filter made before its hashes were mixed (first byte 15, the bits at
// h1 + i·h2) is read as it was made.
test('an eid filter made before mixing still holds its eids', () => {
  let held = ['a3f19c02-4b00-4000-8000-000000000001']
  let f = new Uint8Array(1 + 64)
  f[0] = 15
  let fnv = (s: string, h: number) => {
    for (let i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 16777619)
    }
    return h >>> 0
  }
  let a = fnv(held[0], 2166136261), b = fnv(held[0], 3735928559) | 1
  for (let i = 0; i < 15; i++) {
    let bit = ((a + i * b) >>> 0) % 512
    f[1 + (bit >> 3)] |= 1 << (bit & 7)
  }
  assert(mayHold(f, held[0]) && mayHold(f, probe(held[0])))
})
