// A read by eid across a person's apps, through the whole kernel: each app's
// store tells the directory which eids it may hold (@yaks/directory/eid-filter), so an id
// that names nothing asks no store, and one a page has just made in a store
// is still found there, by a reach read before it was made.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { client, fresh, kernel, seed } from './probe.ts'
import { inReach } from './declared.ts'
import { composed } from './reach.ts'
import { storeOf } from './speaks.ts'
import { DIRECTORY } from '@yaks/platform/names'
import type { Ctx } from './tool.ts'
import { holding, namedFilters, tell } from '@yaks/directory/eid-filter'
import { eidFilter } from '@yaks/reach/filter'
import { sha256 } from '@yaks/graph/sha256'
import { filterKey, inlineBytes } from '@yaks/directory/directory-eid-filter'

test('a read by eid asks only the stores that may hold it', async () => {
  let k = await kernel()
  try {
    let slug = `eids${crypto.randomUUID().slice(0, 6)}`
    let them = await seed(k, [{ slug, apps: ['a', 'b', 'c'] }])
    let show = async (id: string) => {
      let r = await k.at('yaks.app', '/mcp', {
        method: 'POST',
        headers: { cookie: them.cookie, 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'graph_show', arguments: { ids: [id] } },
        }),
      })
      await r.body?.cancel()
      return r.headers.get('server-timing')!
    }
    // The first query starts the stores and schedules filter publication.
    await show(crypto.randomUUID())
    let apps = ['a', 'b', 'c'].map((app) => them.eids[`${slug}/${app}`])
    await until(async () => {
      let filters = await namedFilters(storeOf(k.env.STORE, DIRECTORY), apps)
      return apps.every((app) => !!filters.get(app)?.inline)
    }, { label: 'all three stores publish inline filters' })
    let timing = await until(async () => {
      let timing = await show(crypto.randomUUID())
      return timing.includes('store_wait') ? undefined : timing
    }, { label: 'a miss that asks no store' })
    assertEquals(timing.includes('eid_filter_wait'), false)
    // A reach read once and held, as an Operator's turn holds one, while a
    // page's write lands in one store past it: that store takes its filter
    // back before it answers, and the held reach asks it again.
    let ctx = { env: k.env, dir: k.dir, person: them.person } as Ctx
    let reach = await inReach(ctx)
    let eid = crypto.randomUUID()
    let page = client(k, `${slug}.yaks.app`, 'b', them.cookie)
    await page.applied([{ entity: { eid }, doc: { title: 'Fresh' } }])
    let [found] = await composed(k.env, reach, [eid])
    assertEquals(found?.entity.eid, eid)
  } finally {
    await k.stop()
  }
})

test('the directory backfills legacy filter bytes without reading the app', async () => {
  let k = await kernel()
  try {
    let slug = `eids${crypto.randomUUID().slice(0, 6)}`
    let them = await seed(k, [{ slug, apps: ['legacy'] }])
    let space = (await k.dir.space(slug))!
    let app = (await k.dir.app(space, 'legacy'))!
    await k.settled()
    let eid = crypto.randomUUID()
    let bytes = eidFilter([eid])
    let filter = sha256(bytes)
    await k.env.BLOBS.put(filterKey(filter), bytes)
    await tell(
      storeOf(k.env.STORE, DIRECTORY),
      them.eids[`${slug}/legacy`],
      app.store!,
      { filter },
    )
    let named = () => namedFilters(storeOf(k.env.STORE, DIRECTORY), [app.eid])
    assertEquals((await named()).get(app.eid), { filter })
    await k.settled()
    let row = (await named()).get(app.eid)
    assertEquals(row?.filter, filter)
    assertEquals(inlineBytes(filter, row?.inline), bytes)
    assertEquals((await holding(undefined, row))?.(eid), true)
  } finally {
    await k.stop()
  }
})

test('backfill cannot restore a filter withdrawn during the bucket read', async () => {
  let entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>()
  let eid = crypto.randomUUID(),
    bytes = eidFilter([eid]),
    filter = sha256(bytes)
  let key = filterKey(filter)
  let k = await fresh({}, (env) => {
    let bucket = env.BLOBS
    env.BLOBS = {
      ...bucket,
      get: async (name, opts) => {
        if (name == key) {
          entered.resolve()
          await resume.promise
        }
        return bucket.get(name, opts)
      },
    }
  })
  try {
    let slug = `eids${crypto.randomUUID().slice(0, 6)}`
    await seed(k, [{ slug, apps: ['legacy'] }])
    let app = (await k.dir.app((await k.dir.space(slug))!, 'legacy'))!
    await k.settled()
    await k.env.BLOBS.put(key, bytes)
    await tell(storeOf(k.env.STORE, DIRECTORY), app.eid, app.store!, { filter })
    assertEquals(
      (await namedFilters(storeOf(k.env.STORE, DIRECTORY), [app.eid])).get(
        app.eid,
      ),
      {
        filter,
      },
    )
    await entered.promise
    await tell(storeOf(k.env.STORE, DIRECTORY), app.eid, app.store!, null)
    resume.resolve()
    await k.settled()
    assertEquals(
      (await namedFilters(storeOf(k.env.STORE, DIRECTORY), [app.eid])).has(
        app.eid,
      ),
      false,
    )
  } finally {
    resume.resolve()
    await k.stop()
  }
})
