import { equal, test } from '@yaks/testing'
import { merge } from './merge.ts'

let form = (base: unknown, mine: unknown, theirs: unknown) =>
  JSON.parse(
    merge(
      base ? JSON.stringify(base) : '',
      JSON.stringify(mine),
      JSON.stringify(theirs),
    ),
  )

test('two forms merge field by field', () => {
  equal(form(null, { name: 'A' }, { name: 'Bob', day: 'Mon' }), {
    name: 'ABob',
    day: 'Mon',
  })
  equal(form({ n: 1, gone: 'x' }, { n: 2, gone: 'x' }, { n: 3 }), { n: 2 })
  equal(form({ on: ['a'] }, { on: ['a', 'b'] }, { on: ['a', 'c'] }), {
    on: ['a', 'b', 'c'],
  })
  equal(form(null, { at: { city: 'Rome' } }, { at: { zip: '1' } }), {
    at: { city: 'Rome', zip: '1' },
  })
  equal(form(null, { constructor: 'x' }, { b: 'y' }), {
    b: 'y',
    constructor: 'x',
  })
})

test('rows of a list merge by the row each side changed', () => {
  let a = { n: 'a', q: '1' }, b = { n: 'b', q: '2' }
  let rows = (...on: unknown[]) => ({ on })
  let b7 = { n: 'b', q: '7' }, a9 = { n: 'a', q: '9' }
  equal(form(rows(a, b), rows(a9, b), rows(a, b7)), rows(a9, b7))
  equal(form(rows(a, b), rows(a, b7), rows(a9, b)), rows(a9, b7))
  equal(form(rows(a, b), rows(b), rows(a, b7)), rows(b7))
  equal(
    form(rows(a, b), rows(a9, b), rows({ ...a, n: 'ann' }, b)),
    rows({ n: 'ann', q: '9' }, b),
  )
  equal(form(rows(a), rows(a, b), rows(a, b, b7)), rows(a, b, b7))
})

test('JSON laid out by hand merges as text', () => {
  equal(merge('{ }', '{ "a": 1 }', '{ }\n'), '{ "a": 1 }\n')
})
