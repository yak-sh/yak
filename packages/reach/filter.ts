// What a member may hold, said small enough to keep beside it: a Bloom filter
// over the eids a store holds. A read by eid asks only the members whose
// filter may hold it (./mod.ts `heardOf`), so an eid that names nothing asks
// almost no store at all, rather than every one. A filter never says a held
// eid is absent; about one eid in thirty thousand that is absent it says may
// be held, which costs that member a read that finds nothing, and often a
// start it did not need.
//
// The bytes are the filter's whole description, so any reader tests an eid
// against them alone: the first byte is how many bits each eid sets, its high
// bit set where the hashes are mixed (`MIXED`), and the rest are the bits. A
// filter made before the hashes were mixed is read as it was made.

// How many bits each eid sets, and how many bits there are per eid: about
// one false positive in thirty thousand. A read tests about three eids for
// each id it asks (an id and the keys it may be held under), across every
// store in a caller's reach, a hundred or more; at one in a hundred, an id
// that named nothing woke three stores.
let K = 15
let BITS = 21.6

// The fewest bytes a filter has: a filter of a few eids is otherwise a few
// bits, and its bits are taken modulo its size.
let LEAST = 64

// The first byte's high bit: the hashes were mixed.
let MIXED = 0x80

/** How filters are made now. A store whose filter was made another way makes
 * it again. */
export let FORM = 3

// The two 32-bit hashes an eid's bits are drawn from (FNV-1a, from two
// starting points). A filter made before they were mixed took its i-th bit
// at h1 + i·h2; two eids whose progressions nearly meet then share most of
// their bits, one absent eid in a few thousand at a few hundred eids. Mixed,
// each bit is its own hash of both (MurmurHash3's finalizer).
let fnv = (s: string, h: number): number => {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

let mix = (h: number): number => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** An eid's two hashes, which its bits in any filter are drawn from: worked
 * out once for an eid tested against many filters, as a read across a reach
 * tests each eid against every store's. */
export type Probe = { a: number; b: number }

export let probe = (eid: string): Probe => ({
  a: fnv(eid, 2166136261),
  b: fnv(eid, 3735928559),
})

// The i-th bit an eid sets in a filter of `m` bits made the way `head` says.
let bitOf = ({ a, b }: Probe, head: number, m: number, i: number): number => {
  if (head & MIXED) return mix((a ^ mix((b + i) >>> 0)) >>> 0) % m
  b |= 1
  return ((a + i * b) >>> 0) % m
}

/**
 * The filter over these eids, each given once. They are walked once and only
 * their hashes kept, 8 bytes an eid: a store of 93,000 eids held them all
 * several times over to make its filter, and ran out of memory (bug bc056c72).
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
  // Each eid's two hashes, side by side: the filter's size, which its bits
  // are drawn from, is known only once every eid is counted.
  let hashes = new Uint32Array(1024), n = 0
  for (let eid of eids) {
    if (2 * n == hashes.length) {
      let wider = new Uint32Array(2 * hashes.length)
      wider.set(hashes)
      hashes = wider
    }
    let { a, b } = probe(eid)
    hashes[2 * n] = a
    hashes[2 * n + 1] = b
    n++
  }
  let bytes = Math.max(LEAST, Math.ceil(n * BITS / 8))
  let f = new Uint8Array(1 + bytes)
  f[0] = K | MIXED
  let m = bytes * 8
  for (let at = 0; at < n; at++) {
    let p = { a: hashes[2 * at], b: hashes[2 * at + 1] }
    for (let i = 0; i < K; i++) {
      let bit = bitOf(p, f[0], m, i)
      f[1 + (bit >> 3)] |= 1 << (bit & 7)
    }
  }
  return f
}

/** Whether a store whose filter is `f` may hold `eid`: false only where it
 * holds none of it. An eid tested against many filters is best probed once
 * ({@link probe}). */
export let mayHold = (f: Uint8Array, eid: string | Probe): boolean => {
  let m = (f.length - 1) * 8
  if (m <= 0) return false
  let p = typeof eid == 'string' ? probe(eid) : eid
  let head = f[0], k = head & ~MIXED
  for (let i = 0; i < k; i++) {
    let bit = bitOf(p, head, m, i)
    if ((f[1 + (bit >> 3)] & (1 << (bit & 7))) == 0) return false
  }
  return true
}
