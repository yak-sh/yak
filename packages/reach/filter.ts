// What a member may hold, said small enough to keep beside it: a Bloom filter
// over the eids a store holds. A read by eid asks only the members whose
// filter may hold it (./mod.ts `heardOf`), so an eid that names nothing asks
// almost no store at all, rather than every one. A filter never says a held
// eid is absent; about one eid in thirty thousand that is absent it says may
// be held, which costs that member a read that finds nothing, and often a
// start it did not need.
//
// The bytes are the filter's whole description, so any reader tests an eid
// against them alone: the first byte is how many bits each eid sets, and the
// rest are the bits.

// How many bits each eid sets, and how many bits there are per eid: about
// one false positive in thirty thousand. A read tests about three eids for
// each id it asks (an id and the keys it may be held under), across every
// store in a caller's reach, a hundred or more; at one in a hundred, an id
// that named nothing woke three stores.
let K = 15
let BITS = 21.6

/** How filters are made now. A store whose filter was made another way makes
 * it again. */
export let FORM = 2

// The two 32-bit hashes an eid's bits are drawn from (FNV-1a, from two
// starting points), combined as h1 + i·h2 for the i-th bit.
let fnv = (s: string, h: number): number => {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

let bitsOf = (eid: string, k: number, m: number): number[] => {
  let a = fnv(eid, 2166136261), b = fnv(eid, 3735928559) | 1
  return Array.from({ length: k }, (_, i) => ((a + i * b) >>> 0) % m)
}

/**
 * The filter over these eids.
 *
 * ```ts
 * import { eidFilter, mayHold } from '@yaks/reach/filter'
 *
 * let f = eidFilter(['a3f19c02-4b00-4000-8000-000000000001'])
 * mayHold(f, 'a3f19c02-4b00-4000-8000-000000000001') // true
 * mayHold(f, 'b4f19c02-4b00-4000-8000-000000000002') // false
 * ```
 */
export let eidFilter = (eids: Iterable<string>): Uint8Array => {
  let all = [...new Set(eids)]
  let bytes = Math.max(8, Math.ceil(all.length * BITS / 8))
  let f = new Uint8Array(1 + bytes)
  f[0] = K
  let m = bytes * 8
  for (let eid of all) {
    for (let bit of bitsOf(eid, K, m)) f[1 + (bit >> 3)] |= 1 << (bit & 7)
  }
  return f
}

/** Whether a store whose filter is `f` may hold `eid`: false only where it
 * holds none of it. */
export let mayHold = (f: Uint8Array, eid: string): boolean => {
  let m = (f.length - 1) * 8
  return m > 0 &&
    bitsOf(eid, f[0], m).every((bit) =>
      (f[1 + (bit >> 3)] & (1 << (bit & 7))) != 0
    )
}
