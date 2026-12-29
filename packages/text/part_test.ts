import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { define } from '@yaks/render'
import { loadVocab } from '@yaks/vocab'
import { drawPart, type Part, plain } from './mod.ts'

let registry = define([{
  view: 'Title',
  match: true,
  render: (b, h) => h('span', null, String(b.entity?.eid)),
}])
let vocab = loadVocab([])
let read = (part: Part) =>
  'id' in part && part.id == 'a' ? [{ entity: { eid: 'a' } }] : []
let rows = (part: Part) =>
  'query' in part ? [{ entity: { eid: 'a' } }, { entity: { eid: 'b' } }] : []

test('an id draws through its view', () => {
  assertEquals(
    plain(drawPart(registry, { view: 'Title', id: 'a' }, read, vocab)),
    'a',
  )
})

test('an id nothing reads is its words, not a block', () => {
  assertEquals(
    plain(drawPart(registry, { view: 'Title', id: 'T-9' }, read, vocab)),
    'T-9',
  )
})

test('a query draws its rows as lines', () => {
  assertEquals(
    plain(drawPart(registry, { view: 'Title', query: '.x' }, rows, vocab)),
    '- a\n- b',
  )
})

test('a bundle in the text draws without a read', () => {
  assertEquals(
    plain(drawPart(
      registry,
      { view: 'Title', bundle: { entity: { eid: 'x' } } },
      read,
      vocab,
    )),
    'x',
  )
})

test('a bundle that is no entity is its name, or what it holds', () => {
  let said = (part: Part) => plain(drawPart(registry, part, read, vocab))
  assertEquals(said({ view: 'Title', bundle: { SignIn: {} } }), 'SignIn')
  assertEquals(
    said({ view: 'Title', bundle: { SignIn: {} }, name: 'door' }),
    'door',
  )
  assertEquals(said({ view: 'Title', bundle: {} }), 'part')
})
