import { searchAt, searchPath } from './url.ts'
import { test } from '@yaks/testing'
import './testing.ts'
import { assertEquals } from '@std/assert'
import { reader } from './host_testing.ts'
import { vocab } from './types.ts'
import {
  configAt,
  destinationAt,
  destinations,
  favoriteChange,
  favoriteLabel,
  newAt,
  placeAt,
  places,
  schemaAt,
} from './navigation.ts'
import type { Ent } from './types.ts'

let actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
let entity = (favorite = false): Ent => ({
  eid: actor,
  num: 1,
  kind: 'task',
  ...(favorite ? { favorite: { eid: actor } } : {}),
  refs: [],
  kids: [],
})
let bugs = {
  href: '/?page=bugs',
  label: 'Bugs',
  icon: [],
  page: { query: '.task' },
}

test('a favorite is a reversible facet write', () => {
  assertEquals(favoriteLabel(entity()), 'add to favorites')
  assertEquals(favoriteChange(entity()), {
    eid: actor,
    name: 'favorite',
    comp: {},
  })
  assertEquals(favoriteLabel(entity(true)), 'remove from favorites')
  assertEquals(favoriteChange(entity(true)).comp, null)
})

test('recent lists actual edits, independent of who opened a page', () => {
  let rows = [
    { entity: { eid: 'old' }, updated: { by: actor, at: '2026-10-01T00:00Z' } },
    { entity: { eid: 'new' }, updated: { by: actor, at: '2026-10-03T00:00Z' } },
    {
      entity: { eid: 'theirs' },
      updated: { by: 'b', at: '2026-10-04T00:00Z' },
    },
    { entity: { eid: 'kept' }, favorite: {} },
  ]
  let all = destinations(vocab, actor, '', [])
  let at = (key: string) => destinationAt(`/?page=${key}`, all)
  let query = (key: string) => at(key)?.page?.query ?? ''
  let read = (key: string) => reader(rows)(query(key)).map((b) => b.entity.eid)
  assertEquals(read('recent'), ['theirs', 'new', 'old'])
  assertEquals(read('favorites'), ['kept'])
  assertEquals(
    !!destinationAt('/?page=recent', destinations(vocab, undefined, '', [])),
    true,
  )
})

test('a package’s destination is listed once, has an address, and lights its line', () => {
  let all = destinations(vocab, actor, '.session', [bugs, { ...bugs }])
  assertEquals(all.filter((d) => d.href == bugs.href).length, 1)
  assertEquals(destinationAt('/?page=bugs', all), bugs)
  assertEquals(destinationAt('/?@page=bugs', all), undefined)
  assertEquals(destinationAt('/?.bug&page=bugs', all), undefined)
  assertEquals(destinationAt('/?bugs=1', all), undefined)
  assertEquals(destinationAt('/T-1?bugs', all), undefined)
  let lines = places({ href: '/', label: 'Desk', icon: [] }, all, true)
  assertEquals(placeAt('/?page=bugs', lines)?.label, 'Bugs')
  assertEquals(placeAt('/', lines)?.label, 'Desk')
  assertEquals(placeAt('/?page=map', lines)?.label, 'Schema')
  assertEquals(placeAt('/?q=bugs', lines), undefined)
  assertEquals(placeAt('/T-1', lines), undefined)
})

test('new entity pages read only plain page state', () => {
  assertEquals(newAt('/?page=new&in=T-1&like=T-2'), {
    in: 'T-1',
    like: 'T-2',
  })
  assertEquals(newAt('/?page=new&@in=T-1&@like=T-2'), {})
  assertEquals(newAt('/?@page=new'), undefined)
})

for (let word of ['new', 'map', 'config', 'favorites', 'bugs', 'sessions']) {
  test(`a query word ${word} cannot select a navigation page`, () => {
    let path = searchPath(word)
    assertEquals(searchAt(path), word)
    assertEquals(newAt(path), undefined)
    assertEquals(schemaAt(path), false)
    assertEquals(configAt(path), false)
    assertEquals(destinationAt(path, [bugs]), undefined)
  })
}
