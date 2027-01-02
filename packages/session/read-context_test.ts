// What a session was shown is what it knows: a read gone stale is found by the
// fields it was shown, and told once. Pure values, no provider or graph.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  CAP,
  digest,
  keyOf,
  type ShownRow,
  stale,
  told,
} from './read-context.ts'

let row = (eid: string, comps: Record<string, Record<string, unknown>>) =>
  ({ entity: { eid }, ...comps }) as Parameters<typeof stale>[1][number]

// A row as a result shows it: each property by the digest of its value.
let shownRow = (
  eid: string,
  comps: Record<string, Record<string, unknown>>,
): ShownRow => ({
  eid,
  comps: Object.fromEntries(
    Object.entries(comps).map((
      [c, props],
    ) => [
      c,
      Object.fromEntries(
        Object.entries(props).map(([p, v]) => [p, digest(v)]),
      ),
    ]),
  ),
})

test('a shown field that changed is stale, and says what it reads now', () => {
  let shown = [{
    rows: [shownRow('t1', { doc: { title: 'Draft', body: 'Keep it.' } })],
  }]
  assertEquals(
    stale(
      shown,
      [row('t1', { doc: { title: 'Draft', body: 'Sync it.' } })],
      'me',
    ),
    [{ eid: 't1', props: { 'doc.body': { is: 'Sync it.' } } }],
  )
})

test('a change to a field the session was not shown is not stale', () => {
  let shown = [{ rows: [shownRow('t1', { doc: { title: 'Draft' } })] }]
  assertEquals(
    stale(shown, [row('t1', { doc: { title: 'Draft', body: 'New.' } })], 'me'),
    [],
  )
})

test('a row the session itself changed is not stale', () => {
  let shown = [{ rows: [shownRow('t1', { doc: { body: 'Old.' } })] }]
  assertEquals(
    stale(shown, [row('t1', {
      doc: { body: 'Mine.' },
      updated: { via: 'me' },
    })], 'me'),
    [],
  )
})

test('the newest result showing a row is the one it is checked against', () => {
  assertEquals(
    stale(
      [
        { rows: [shownRow('t1', { doc: { body: 'Old.' } })] },
        { rows: [shownRow('t1', { doc: { body: 'Now.' } })] },
      ],
      [row('t1', { doc: { body: 'Now.' } })],
      'me',
    ),
    [],
  )
  assertEquals(
    stale(
      [
        { rows: [shownRow('t1', { doc: { body: 'Now.' } })] },
        { rows: [shownRow('t1', { doc: { body: 'Old.' } })] },
      ],
      [row('t1', { doc: { body: 'Now.' } })],
      'me',
    ),
    [{ eid: 't1', props: { 'doc.body': { is: 'Now.' } } }],
  )
})

test('a deleted row is stale, and told as deleted', () => {
  let shown = [{ rows: [shownRow('t1', { doc: { title: 'Draft' } })] }]
  let changes = stale(shown, [], 'me')
  assertEquals(changes.length, 1)
  assertEquals(changes[0].gone, true)
  assertEquals(told(changes), 't1: deleted.')
})

test('a value past the cap names its property and asks for a fresh read', () => {
  let c = {
    eid: 't1',
    props: { 'doc.body': { is: 'x'.repeat(CAP + 100) } },
  }
  assertEquals(
    told([c]),
    't1: doc.body changed; read it again with graph_show.',
  )
})

test('a row told once is not told again until it changes again', () => {
  let c = { eid: 't1', props: { 'doc.body': { is: 'b' } } }
  assertEquals(told([c], new Set([keyOf(c)])), '')
  let later = { eid: 't1', props: { 'doc.body': { is: 'c' } } }
  assertEquals(told([later], new Set([keyOf(c)])), 't1: doc.body: c')
})
