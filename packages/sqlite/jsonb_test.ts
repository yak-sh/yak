// A property declared `object`, `array` or a union holds a JSON value: written
// as the value, stored as SQLite's binary JSON, read back as the value — never
// as a string. And a property declared `string` casts what it is sent, so the
// row, the answer to the write and every read agree.

import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { type Bundle, graph, match, reads } from '@yaks/graph'
import { kitchen, mem, PROJECTED, PROJECTED_ROW, RECIPE } from './testing.ts'
import { storage } from './mod.ts'
import { overlay } from './overlay.ts'
import { jsonOut } from './jsonb.ts'
import { as, col, desc, fn, select, table } from '@yaks/sql'

let recipe = (b: Bundle) => b.recipe as Record<string, unknown>

let kitchenStore = () => {
  let driver = mem()
  let s = storage(driver, kitchen)
  s.install()
  return { driver, s }
}

test('an object and an array are written and read back as values', async () => {
  let { driver, s } = kitchenStore()
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  assertEquals(
    driver.query(select({
      cols: [as(fn('typeof', col('meta')), 't')],
      from: table('recipe'),
    })),
    [{ t: 'blob' }],
  )
  assertEquals(recipe((s.read('.recipe') as Bundle[])[0]), RECIPE)
  assertEquals(recipe((await s.tx((tx) => tx.get(['r1'])))[0]), RECIPE)
  // A patch replaces a value whole, and a null clears it.
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'r1' }, recipe: { tags: [], meta: null } }])
  )
  let { meta: _meta, ...rest } = RECIPE
  assertEquals(recipe((await s.tx((tx) => tx.get(['r1'])))[0]), {
    ...rest,
    tags: [],
  })
})

test('a projected boolean reads back as true or false', async () => {
  let { s } = kitchenStore()
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  assertEquals(s.rows(PROJECTED), [PROJECTED_ROW])
})

let rule = match(
  '.recipe.title=$title .recipe.tags=$tags .recipe.baked=$baked; ' +
    '[.recipe.title=$title .recipe.meta=$meta .recipe.any=$any .recipe.vegan=$vegan]',
)
let row = { entity: { eid: 'r1' }, recipe: RECIPE }
for (let pending of [true, false]) {
  let { s } = kitchenStore()
  if (!pending) await s.tx((tx) => tx.patch([row]))
  test(`rule bindings read ${pending ? 'pending' : 'stored'} JSON and booleans at every level`, async () => {
    let [[binding]] = await s.tx((tx) =>
      tx.bindings([rule], pending ? [row] : [], reads(rule, kitchen))
    )
    let { title, tags, baked } = RECIPE
    assertEquals(binding.vars, { title, tags, baked })
    assertEquals(binding.collections?.[0].members[0].vars, RECIPE)
  })
}

test('a string property holds what it was sent as a string', () => {
  let g = graph({ storage: kitchenStore().s, vocab: kitchen })
  let [out] = g.apply([{
    entity: { eid: 'r1' },
    recipe: { title: 5 },
  }]) as Bundle[]
  assertEquals(recipe(out).title, '5')
  assertEquals(recipe((g.read('.recipe') as Bundle[])[0]).title, '5')
  // A JSON property is held to the types it declares.
  assertThrows(
    () => g.apply([{ entity: { eid: 'r1' }, recipe: { tags: { a: 1 } } }]),
    Error,
    'recipe.tags is an array',
  )
})

test('a JSON property answers presence, and refuses a filter by name', async () => {
  let { s } = kitchenStore()
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  assertEquals((s.read('.recipe.tags') as Bundle[]).length, 1)
  for (
    let q of ['.recipe.tags=sweet', '.order=recipe.meta', '.tally=recipe.tags']
  ) {
    assertThrows(() => s.read(q), Error, 'holds a JSON value')
  }
})

test('a batch reads its JSON values the way the store will', async () => {
  let { driver, s } = kitchenStore()
  await s.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))
  let over = overlay(driver, kitchen, [
    { entity: { eid: 'r1' }, recipe: { title: 'Pie' } },
    { entity: { eid: 'r2' }, recipe: { tags: ['new'] } },
  ])
  let rows = driver.query({
    ...select({
      cols: [
        col('entity'),
        as(jsonOut(col('tags')), 'tags'),
        as(jsonOut(col('any')), 'any'),
      ],
      from: table(over.at('recipe')),
      order: [desc(col('entity'))],
    }),
    with: over.with,
  })
  assertEquals(rows.map((r) => [JSON.parse(String(r.tags)), r.any]), [
    [RECIPE.tags, JSON.stringify(RECIPE.any)],
    [['new'], null],
  ])
})

let sparse = kitchenStore()
await sparse.s.tx((tx) =>
  tx.patch([
    {
      entity: { eid: 'sparse' },
      recipe: { title: '', meta: { missing: null } },
    },
    { entity: { eid: 'cleared' }, recipe: { title: 'old' } },
    { entity: { eid: 'cleared' }, recipe: { title: null } },
  ])
)

test('component reads omit never-set properties but keep values and JSON nulls', () => {
  let expected = { title: '', meta: { missing: null } }
  assertEquals(recipe(sparse.s.get(['sparse'])[0]), expected)
  assertEquals(
    recipe((sparse.s.read('.recipe .entity.eid=sparse') as Bundle[])[0]),
    expected,
  )
})

test('a cleared component property is absent, not a null value', () => {
  assertEquals(recipe(sparse.s.get(['cleared'])[0]), {})
})

test('an explicit projection still answers null for an absent property', () => {
  assertEquals(
    sparse.s.rows(
      '.recipe .entity.eid=sparse .fields=recipe.title,recipe.baked',
    ),
    [
      { eid: 'sparse', 'recipe.title': '', 'recipe.baked': null },
    ],
  )
})
