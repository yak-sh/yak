// A read by eid across a person's apps, through the whole kernel: each app's
// store tells the directory which eids it may hold (eid-filter.ts), so an id
// that names nothing asks no store, and one a page has just made in a store
// is still found there.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { client, kernel, seed } from './probe.ts'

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
      let { result } = await r.json()
      return {
        eids: (result.structuredContent?.result ?? []).map((
          b: { entity: { eid: string } },
        ) => b.entity.eid),
        stores: r.headers.get('server-timing')!.includes('store_wait'),
      }
    }
    // Once each store has told its filter, an id nobody holds asks none.
    await until(async () => !(await show(crypto.randomUUID())).stores, {
      label: 'a miss that asks no store',
    })
    // A page's write lands in one store past the reach, which takes its
    // filter back before it answers: the read asks that store again.
    let eid = crypto.randomUUID()
    let page = client(k, `${slug}.yaks.app`, 'b', them.cookie)
    await page.applied([{ entity: { eid }, doc: { title: 'Fresh' } }])
    assertEquals(await show(eid), { eids: [eid], stores: true })
  } finally {
    await k.stop()
  }
})
