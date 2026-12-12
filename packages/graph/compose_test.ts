// The answer must carry every property the phases wrote, not just the last
// patch's properties. Clearing a component resets that fold; clearing a
// property remains an explicit null for the caller's cache.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { composed } from './compose.ts'
import { type Comp, comps, gives } from './bundle.ts'

test('a patch only gives the components it carries itself', () => {
  let b = Object.assign(Object.create({ draft: {} }), {
    entity: { eid: 'book' },
    title: null,
  })
  assertEquals(comps(b), [['title', null]])
  assertEquals(gives(b), false)
})

let fold = (...parts: (Comp | null)[]) =>
  composed(parts.map((book) => ({ entity: { eid: 'b1' }, book })))[0].book

test('composed merges phase patches by property and preserves clears', () => {
  assertEquals(fold({ pages: 412 }, { status: 'sold' }), {
    pages: 412,
    status: 'sold',
  })
  assertEquals(fold({ pages: 412, status: 'sold' }, { status: null }), {
    pages: 412,
    status: null,
  })
  assertEquals(fold({ pages: 412 }, null), null)
  assertEquals(fold({ pages: 412 }, null, { status: 'sold' }), {
    status: 'sold',
  })
})

test('composed retains explicit unnumbered spines without inventing them on patches', () => {
  assertEquals(
    composed([
      { entity: { eid: 'p' }, book: {} },
      { entity: { eid: 'p', num: null } },
      { entity: { eid: 'p' }, book: { pages: 1 } },
    ]),
    [{ entity: { eid: 'p', num: null }, book: { pages: 1 } }],
  )
  assertEquals(composed([{ entity: { eid: 'p' }, book: {} }]), [{
    entity: { eid: 'p' },
    book: {},
  }])
  assertEquals(
    composed([
      { entity: { eid: 'p', num: null } },
      { entity: { eid: 'p', num: 2 } },
      { entity: { eid: 'p', num: null } },
    ]),
    [{ entity: { eid: 'p', num: 2 } }],
  )
})
