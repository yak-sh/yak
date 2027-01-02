// What a session was shown is what it knows: a read gone stale is found by the
// fields it was shown, and told once. Pure values, no provider or graph.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { CAP, keyOf, stale, told } from './read-context.ts'

let row = (eid: string, comps: Record<string, unknown>) =>
  ({ entity: { eid }, ...comps }) as Parameters<typeof stale>[1][number]

test('a shown field that changed is stale, with what it was and reads now', () => {
  let shown = [{
    rows: [row('t1', { doc: { title: 'Draft', body: 'Keep it.' } })],
  }]
  assertEquals(
    stale(
      shown,
      [row('t1', { doc: { title: 'Draft', body: 'Sync it.' } })],
      'me',
    ),
    [{ eid: 't1', props: { 'doc.body': { was: 'Keep it.', is: 'Sync it.' } } }],
  )
})

test('a change to a field the session was not shown is not stale', () => {
  let shown = [{ rows: [row('t1', { doc: { title: 'Draft' } })] }]
  assertEquals(
    stale(shown, [row('t1', { doc: { title: 'Draft', body: 'New.' } })], 'me'),
    [],
  )
})

test('a row the session itself changed is not stale', () => {
  let shown = [{ rows: [row('t1', { doc: { body: 'Old.' } })] }]
  assertEquals(
    stale(shown, [row('t1', {
      doc: { body: 'Mine.' },
      updated: { via: 'me' },
    })], 'me'),
    [],
  )
})

test('a row a newer result showed as it now stands is not stale', () => {
  let now = [row('t1', { doc: { body: 'Now.' } })]
  assertEquals(
    stale(
      [
        { rows: [row('t1', { doc: { body: 'Old.' } })] },
        { rows: [row('t1', { doc: { body: 'Now.' } })] },
      ],
      now,
      'me',
    ),
    [],
  )
  assertEquals(
    stale(
      [
        { rows: [row('t1', { doc: { body: 'Now.' } })] },
        { rows: [row('t1', { doc: { body: 'Old.' } })] },
      ],
      now,
      'me',
    ),
    [{ eid: 't1', props: { 'doc.body': { was: 'Old.', is: 'Now.' } } }],
  )
})

test('a deleted row is stale, and told as deleted', () => {
  let shown = [{ rows: [row('t1', { doc: { title: 'Draft' } })] }]
  let changes = stale(shown, [], 'me')
  assertEquals(changes.length, 1)
  assertEquals(changes[0].gone, true)
  assertEquals(told(changes), 't1: deleted.')
})

test('a text is told as its changed lines', () => {
  let c = {
    eid: 't1',
    props: { 'doc.body': { was: 'a\nb\nc', is: 'a\nB\nc' } },
  }
  assertEquals(told([c]), 't1: doc.body: B')
})

test('a line past the cap names its fields and asks for a fresh read', () => {
  let c = {
    eid: 't1',
    props: { 'doc.body': { was: 'a', is: 'x'.repeat(CAP + 100) } },
  }
  assertEquals(
    told([c]),
    't1: doc.body changed; read it again with graph_show.',
  )
})

test('a row told once is not told again until it changes again', () => {
  let c = { eid: 't1', props: { 'doc.body': { was: 'a', is: 'b' } } }
  assertEquals(told([c], new Set([keyOf(c)])), '')
  let later = { eid: 't1', props: { 'doc.body': { was: 'a', is: 'c' } } }
  assertEquals(told([later], new Set([keyOf(c)])), 't1: doc.body: c')
})
