import { searchAt, searchPath } from './url.ts'
import { test } from '@yaks/testing'
import './testing.ts'
import { assertEquals } from '@std/assert'
import { matcher } from '@yaks/match'
import { loadVocab } from '@yaks/vocab'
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
  href: '/bugs',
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
  let created = { by: actor, at: '2026-10-01T00:00Z' }
  let updated = { by: 'system', at: '2026-10-03T00:00Z' }
  let later = { by: actor, at: '2026-10-04T00:00Z' }
  let rows = [
    { entity: { eid: 'task' }, task: {}, created, updated },
    { entity: { eid: 'design' }, design: {}, created },
    {
      entity: { eid: 'decision' },
      task: {},
      decision: {},
      created,
      updated: later,
    },
    {
      entity: { eid: 'letter' },
      mail: {},
      created: { ...later, at: '2026-10-05T00:00Z' },
    },
    { entity: { eid: 'entry' }, entry: {}, updated: later },
    { entity: { eid: 'step' }, task: {}, agent_step: {}, updated: later },
    { entity: { eid: 'kept' }, favorite: {}, updated: later },
  ]
  let withBuilders = loadVocab([...vocab.docs, {
    title: 'builder steps',
    $defs: { agent_step: { component: true, type: 'object', properties: {} } },
  }])
  let all = destinations(withBuilders, '', [])
  let query = (key: string) => destinationAt(`/${key}`, all)?.page?.query ?? ''
  let read = (key: string) =>
    matcher(query(key), withBuilders)(rows).map((b) => b.entity.eid)
  assertEquals(read('recent').sort(), ['decision', 'design', 'letter', 'task'])
  assertEquals(read('favorites'), ['kept'])
})

test('a package’s destination is listed once, has an address, and lights its line', () => {
  let all = destinations(vocab, '.session', [bugs, { ...bugs }])
  assertEquals(all.filter((d) => d.href == bugs.href).length, 1)
  assertEquals(destinationAt('/bugs', all), bugs)
  assertEquals(destinationAt('/?@page=bugs', all), undefined)
  assertEquals(destinationAt('/?.bug&page=bugs', all), undefined)
  assertEquals(destinationAt('/?bugs=1', all), undefined)
  assertEquals(destinationAt('/T-1?bugs', all), undefined)
  let lines = places({ href: '/', label: 'Desk', icon: [] }, all, true)
  assertEquals(placeAt('/bugs', lines)?.label, 'Bugs')
  assertEquals(placeAt('/', lines)?.label, 'Desk')
  assertEquals(placeAt('/map', lines)?.label, 'Schema')
  assertEquals(placeAt('/?q=bugs', lines), undefined)
  assertEquals(placeAt('/T-1', lines), undefined)
})

test('new entity pages read only plain page state', () => {
  assertEquals(newAt('/new?in=T-1&like=T-2'), {
    in: 'T-1',
    like: 'T-2',
  })
  assertEquals(newAt('/new?@in=T-1&@like=T-2'), {})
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

test('New is offered only where the page can write', () => {
  let home = { href: '/', label: 'Home', icon: [] }
  let labels = (writes: boolean) =>
    places(home, [], false, false, writes).map((p) => p.label)
  assertEquals([labels(true), labels(false)], [['Home', 'New'], ['Home']])
})
