import { equal, test } from '@yaks/testing'
import {
  as,
  col,
  count,
  from,
  lit,
  op,
  raw,
  type Select,
  select,
  table,
  union,
} from './ast.ts'
import { vacant } from './vacant.ts'

let ids = (s: Partial<Select> = {}) =>
  select({ cols: [col('id')], from: table('entity'), ...s })
let none = ids({ where: lit(false) })

test('a query answers no rows when its shape proves it', () => {
  let cases: [string, Parameters<typeof vacant>[0], boolean][] = [
    ['a false filter', none, true],
    ['a filter the engine decides', ids({ where: col('x') }), false],
    ['a false arm of and', ids({ where: op('and', raw('0'), col('x')) }), true],
    [
      'one false arm of or',
      ids({ where: op('or', lit(false), col('x')) }),
      false,
    ],
    ['no rows a page', ids({ limit: lit(0) }), true],
    ['a vacant source', select({ cols: [col('id')], from: from(none) }), true],
    [
      'an inner join to a vacant source',
      ids({ joins: [{ how: 'join', src: from(none) }] }),
      true,
    ],
    [
      'a left join to a vacant source',
      ids({ joins: [{ how: 'left', src: from(none) }] }),
      false,
    ],
    ['a union of vacant parts', union(none, none), true],
    ['a union with a live part', union(none, ids()), false],
    [
      'a vacant common table',
      select({
        with: [{ name: 'p', q: raw('x', [], undefined, none) }],
        from: table('p'),
      }),
      true,
    ],
    [
      'a count over nothing',
      select({ cols: [as(count(), 'n')], from: from(none) }),
      false,
    ],
    [
      'a grouped count over nothing',
      select({ cols: [count()], from: from(none), group: [col('k')] }),
      true,
    ],
  ]
  for (let [name, q, want] of cases) equal(vacant(q), want, name)
})
