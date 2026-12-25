// A changed seed merged three ways against the rows a store holds.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { reseeded } from './reseed.ts'

let row = (comps: Record<string, unknown>) =>
  ({ entity: { eid: 'r' }, ...comps }) as Bundle

// previous seed row, next seed row, live row (null: none) → what is written
// and what is left.
let merged = (
  was: Record<string, unknown> | null,
  now: Record<string, unknown>,
  live: Record<string, unknown> | null,
) =>
  reseeded(
    was ? [row(was)] : [],
    [row(now)],
    new Map(live ? [['r', row(live)]] : []),
  )

let wrote = (comps: Record<string, unknown>) => ({
  bundles: [row(comps)],
  left: [],
})
let nothing = { bundles: [], left: [] }

test('a value the seed changed moves where the store still holds the old one', () => {
  assertEquals(
    merged({ b: { q: 'old' } }, { b: { q: 'new' } }, { b: { q: 'old' } }),
    wrote({ b: { q: 'new' } }),
  )
})

test("a person's value stays and is named", () => {
  assertEquals(
    merged({ b: { q: 'old' } }, { b: { q: 'new' } }, { b: { q: 'mine' } }),
    { bundles: [], left: [{ eid: 'r', properties: ['b.q'] }] },
  )
})

test('a value the seed did not change is left, whatever the store holds', () => {
  assertEquals(
    merged({ b: { q: 'same' } }, { b: { q: 'same' } }, { b: { q: 'mine' } }),
    nothing,
  )
})

test('a row the store does not hold is planted whole', () => {
  assertEquals(
    merged(null, { b: { q: 'new' } }, null),
    wrote({ b: { q: 'new' } }),
  )
  assertEquals(
    merged(null, { b: { q: 'new' } }, {}),
    wrote({ b: { q: 'new' } }),
  )
})

test('a deleted row stays deleted', () => {
  assertEquals(
    merged({ b: { q: 'old' } }, { b: { q: 'new' } }, { tombstone: {} }),
    nothing,
  )
})

test('a property or component the seed dropped is cleared where unchanged', () => {
  assertEquals(
    merged({ b: { q: 1, p: 'x' } }, { b: { q: 1 } }, { b: { q: 1, p: 'x' } }),
    wrote({ b: { p: null } }),
  )
  assertEquals(
    merged({ b: { q: 1 }, c: { p: 'x' } }, { b: { q: 1 } }, {
      b: { q: 1 },
      c: { p: 'x', filled: 0 },
    }),
    wrote({ c: null }),
  )
})

test('a component the seed added is planted; one a person removed is named', () => {
  assertEquals(
    merged({ b: { q: 1 } }, { b: { q: 1 }, mark: {} }, { b: { q: 1 } }),
    wrote({ mark: {} }),
  )
  assertEquals(
    merged({ b: { q: 1 } }, { b: { q: 2 } }, { c: { p: 0 } }),
    { bundles: [], left: [{ eid: 'r', properties: ['b'] }] },
  )
})

test('a row the store held before the seed named it keeps what differs', () => {
  assertEquals(
    merged(null, { b: { q: 'new', p: 1 } }, { b: { q: 'mine' } }),
    {
      bundles: [row({ b: { p: 1 } })],
      left: [{ eid: 'r', properties: ['b.q'] }],
    },
  )
})

test('a row named by an alias is never written again', () => {
  assertEquals(
    reseeded(
      [],
      [{ entity: { eid: '$note' }, b: { q: 1 } } as Bundle],
      new Map(),
    ),
    nothing,
  )
})
