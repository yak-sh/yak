import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { kitchen, mem, RECIPE } from './testing.ts'
import { storage } from './mod.ts'
import { overlay } from './overlay.ts'
import { jsonOut } from './jsonb.ts'
import { as, col, desc, fn, select, table } from '@yaks/sql'

let driver = mem()
let store = storage(driver, kitchen)
store.install()
await store.tx((tx) => tx.patch([{ entity: { eid: 'r1' }, recipe: RECIPE }]))

test('the physical column holds JSON as a BLOB', () => {
  assertEquals(
    driver.query(select({
      cols: [as(fn('typeof', col('meta')), 't')],
      from: table('recipe'),
    })),
    [{ t: 'blob' }],
  )
})

test('the rule overlay reads stored and pending JSON columns', () => {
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
