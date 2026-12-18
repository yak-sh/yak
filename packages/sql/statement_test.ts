// Statement span names expose structural code identifiers, never bound values.
import { equal, test } from '@yaks/testing'
import {
  as,
  cardinality,
  col,
  count,
  eq,
  exists,
  type Expr,
  fn,
  over,
  render,
  select,
  statement,
  sub,
  table,
  val,
  when,
  writing,
} from './mod.ts'

test('public statement names and write classification use the SQL AST', () => {
  let read = select({
    from: table('book'),
    where: eq(col('title'), val('private')),
  })
  equal(statement(read), 'book select')
  equal(writing(read), false)
  let write = {
    t: 'update' as const,
    table: 'book',
    set: { title: val('private') },
  }
  equal(statement(write), 'book update')
  equal(writing(write), true)
})

test('aggregate cardinality counts the inputs represented by each group once', () => {
  let query = select({ cols: [as(count(), 'n'), as(count(), 'again')] })
  let rows = [{ n: 40_000, again: 40_000 }, { n: 8_755, again: 8_755 }]
  equal(cardinality(query, rows), 48_755)
  equal(cardinality(render(query), rows), 48_755)
  equal(cardinality(query, [{ n: 0, again: 0 }]), 1)
})

test('an analysis or an index build represents every row it reads', () => {
  equal(cardinality({ t: 'analyze', table: 'updated' }, [], 129_422), 129_422)
  let built = {
    t: 'create index' as const,
    name: 'created_via_at',
    on: 'created',
    cols: [col('via'), col('at')],
  }
  equal(cardinality(built, [], 159_058), 159_058)
  equal(cardinality(select({ from: table('updated') }), [], 129_422), 0)
})

for (
  let [name, expr] of [
    ['nullable count', fn('count', col('value'))],
    ['distinct count', {
      t: 'fn',
      name: 'count',
      args: [col('value')],
      distinct: true,
    }],
    ['window count', over(count())],
    ['scalar subquery', sub(select({ cols: [count()] }))],
    ['ordinary column', col('n')],
    [
      'case of an ordinary column',
      when([[col('a'), sub(select({ cols: [count()] }))]], col('n')),
    ],
    [
      'grouped count subquery',
      sub(select({ cols: [count()], group: [col('k')] })),
    ],
  ] as [string, Expr][]
) {
  test(`a ${name} does not measure outer selection cardinality`, () => {
    let beside = select({ cols: [as(expr, 'n')], from: table('turn_part') })
    equal(cardinality(beside, [{ n: 48_755 }]), 1)
    if (name == 'scalar subquery') return
    equal(cardinality(select({ cols: [as(expr, 'n')] }), [{ n: 48_755 }]), 1)
  })
}

// A count in a time window reads the narrower of the window and its
// component, and answers one row (bind.ts `countInRange`, bug 0916f0d9).
test('a select of no table represents the count its chosen subquery answers', () => {
  let tally = (from: string) =>
    sub(select({ cols: [count()], from: table(from) }))
  let chosen = select({
    cols: [
      as(val(''), 'value'),
      as(
        when(
          [[exists(select({ from: table('created') })), tally('turn_part')]],
          tally('created'),
        ),
        'n',
      ),
    ],
  })
  equal(cardinality(chosen, [{ value: '', n: 24_306 }]), 24_306)
  equal(cardinality(render(chosen), [{ value: '', n: 24_306 }]), 24_306)
  equal(
    cardinality(select({ cols: [as(tally('created'), 'n')] }), [{ n: 9 }]),
    9,
  )
})
