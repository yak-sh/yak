import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { eidFilter, mayHold } from '@yaks/reach/filter'
import { FRESH, holding, keeper, type Kept } from './eid-filter.ts'

// A store whose spine is `eids`, telling a directory that keeps `told`.
let store = () => {
  let eids = ['a'], told: (string | null)[] = [], kept: Kept | null = null
  let bytes = new Map<string, Uint8Array>()
  // What runs while the bytes are kept, as a write landing then would.
  let during = () => {}
  let k = keeper({
    added: () => eids.length,
    eids: () => eids,
    kept: () => kept,
    keep: (next) => void (kept = next),
    put: (key, b) => (bytes.set(key, b), during(), Promise.resolve()),
    tell: (f) => (told.push(f), Promise.resolve()),
  })
  let named = () => bytes.get(`eids/${told.at(-1)}`)
  return {
    k,
    told,
    gain: (eid: string) => void eids.push(eid),
    during: (f: () => void) => void (during = f),
    holds: (eid: string) => !!named() && mayHold(named()!, eid),
  }
}

// The directory names a filter only while it holds every eid on the spine:
// a gained eid takes the filter back before the write's answer, and the
// filter made again names it.
test('a store tells a filter only while it holds every eid it has', async () => {
  let s = store()
  assertEquals(await s.k.moved(), false)
  assertEquals(await s.k.made(), true)
  assertEquals([s.holds('a'), s.holds('b')], [true, false])
  assertEquals(await s.k.moved(), true)
  s.gain('b')
  assertEquals(await s.k.moved(), false)
  assertEquals(s.told.at(-1), null)
  assertEquals(await s.k.made(), true)
  assertEquals(s.holds('b'), true)
  // An eid gained while the bytes are kept leaves them short: none is told.
  s.during(() => s.gain('c'))
  s.gain('d')
  assertEquals(await s.k.made(), false)
  assertEquals(s.told.length, 3)
  s.during(() => {})
  assertEquals(await s.k.made(), true)
  assertEquals([s.holds('c'), s.holds('d')], [true, true])
})

// A reach trusts what the directory said of a filter only while that is
// recent, and asks where it cannot read the bytes.
test('a filter is trusted only while the directory said it recently', async () => {
  let key = 'f'.repeat(64), bytes = eidFilter(['a'])
  let bucket = {
    get: (k: string) =>
      Promise.resolve(
        k == `eids/${key}`
          ? { arrayBuffer: () => Promise.resolve(bytes.buffer) }
          : null,
      ),
  } as Parameters<typeof holding>[0]
  let at = 1_000_000
  let held = async (filter: string | null, said?: number) =>
    (await holding(bucket, filter, said, at))?.('a')
  assertEquals(await held(key, at), true)
  assertEquals(await held(key, at - FRESH - 1), undefined)
  assertEquals(await held(key), undefined)
  assertEquals(await held(null, at), undefined)
  assertEquals(await held('0'.repeat(64), at), undefined)
})
