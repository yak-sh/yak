// A deploy's planner statistics are the Store's alarm to work off, never the
// deploying request's. How they are owed, adopted and kept across
// incarnations is the object's edge (@yaks/durable-object
// incarnation_test.ts).
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { driver } from '@yaks/durable-object'
import { SMALL } from '@yaks/sqlite'
import { by, catalogue, scan } from '@yaks/sql'
import { state } from './testing.ts'
import { Store } from './graph.ts'

let headers = {
  'x-store': 'probe/statistics',
  'x-yak-access': 'private',
  'x-yak-role': 'owner',
  'x-yak-kernel': '1',
}
let send = async (store: Store, path: string, body?: unknown) => {
  let res = await store.fetch(
    new Request(`https://store${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
  if (!res.ok) throw new Error(await res.text())
  await res.body?.cancel()
}
let words = (index: boolean) => ({
  $defs: {
    recipe: {
      component: true,
      properties: { rating: { type: 'number', index } },
    },
  },
})
// SMALL recipes: enough rows for a table to be analyzed.
let recipes = Array.from({ length: SMALL }, (_, i) => ({
  entity: { eid: `r${i}` },
  recipe: { rating: i },
}))
// The rows each of a table's statistics say it holds.
let stats = (ctx: ReturnType<typeof state>, tbl: string) => {
  let d = driver(ctx.storage)
  return catalogue(d).some((o) => o.name == 'sqlite_stat1')
    ? scan(d, 'sqlite_stat1', by({ tbl }), ['idx', 'stat'])
    : []
}

test('a deploy leaves the statistics of its new index to the alarm', async () => {
  let ctx = state()
  let store = new Store(ctx, {}, [])
  // Whether the planner has statistics for the recipe index: none at all
  // before an analysis has made the table that holds them.
  let indexed = () => stats(ctx, 'recipe').some((row) => row.idx != null)
  await send(store, '/vocab', words(false))
  await send(store, '/apply', recipes)
  await send(store, '/vocab', words(true))
  let deployed = indexed()
  await store.alarm()
  assertEquals([deployed, indexed()], [false, true])
  await ctx.storage.deleteAlarm?.()
})

// A store whose statistics say `entity` holds two rows, decided under a
// revision before this one, and that holds no alarm: a read wakes it, and
// the alarm it arms behind the answer takes them again (bug 79a23127).
test('a wake arms the alarm for statistics a store holding no alarm owes', async () => {
  let ctx = state()
  let first = new Store(ctx, {}, [])
  await send(first, '/vocab', words(false))
  await send(first, '/apply', recipes)
  await first.alarm()
  let d = driver(ctx.storage)
  let stale = (tbl: string, stat: string) =>
    d.query({
      t: 'update',
      table: 'sqlite_stat1',
      set: { stat: { t: 'lit', v: stat } },
      where: by({ tbl }),
    })
  stale('entity', '2 1')
  d.query({
    t: 'update',
    table: 'server_meta',
    set: { v: { t: 'lit', v: '2999-01-01T00:00:00.000Z#2' } },
    where: by({ k: 'daily:statistics' }),
  })
  await ctx.storage.deleteAlarm()
  let woken = new Store(ctx, {}, [])
  await send(woken, '/query?q=.recipe')
  await ctx.settled()
  let armed = await ctx.storage.getAlarm()
  await woken.alarm()
  let entity = stats(ctx, 'entity').map((r) => String(r.stat).split(' ')[0])
  assertEquals([armed != null, entity.includes('2')], [true, false])
  await ctx.storage.deleteAlarm()
})
