// An app's public pages kept at the Site entrypoint (page-cache.ts): the
// gateway's half (`asked`) over a Site with a cache that behaves as
// Cloudflare's does (kept by URL while public, tagged, purged by tag), the
// tags a page carries, and the writes that owe them a purge
// (@yaks/directory/pages-graph `owed`). The address Site serves from is apps.ts
// `edged`; the booted kernel is not needed to decide what is kept.
import { clock as testClock, test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import type { Env } from './env.ts'
import { owed } from '@yaks/directory/pages-graph'
import { asked, data } from './page-cache.ts'
import { keep, unkept } from '@yaks/serving/page-cache'
import { keepable, kept, passed, visitor } from '@yaks/serving/kept'
import { clock } from '@yaks/workerd/timing'
import { within } from '@yaks/workerd/defects'
import { WAKE } from '@yaks/store/door'
import { seal } from '@yaks/platform/seal'
import { sign } from '@yaks/identity/token'
import { dataset } from '../../packages/cloudflare/testing.ts'

let space = { eid: 's', slug: 'ada', store: 'ada.5e1f00' }
let app = { eid: 'a', slug: 'cookbook' }

let page = (text: string, status = 200) =>
  new Response(`<body>${text}</body>`, {
    status,
    headers: {
      'content-type': 'text/html',
      'cache-control': 'public, no-cache',
      etag: `"${text}"`,
    },
  })

// Site with its cache in front: what Site makes of an address it is asked
// (`origin`, given the visitor it serves it to) is kept by URL while public.
let edge = (origin: (visitor: Request) => Response) => {
  let held = new Map<string, Response>()
  let asks = 0
  return {
    held,
    asks: () => asks,
    fetch: async (req: Request) => {
      asks++
      let hit = held.get(req.url)
      if (hit) return hit.clone()
      let got = await kept(origin(visitor(req.url)!))
      if (got.headers.get('cache-control')?.startsWith('public')) {
        held.set(req.url, got.clone())
      }
      return got
    },
  }
}

// The gateway over such a Site, and the views it counted.
let gateway = (origin: (visitor: Request) => Response, counting = false) => {
  let site = edge(origin)
  let views = dataset()
  let env = {
    SITE: site,
    ...counting ? { VIEWS: views } : {},
  } as unknown as Env
  return {
    site,
    views,
    env,
    get: (
      url = 'https://ada.yaks.app/cookbook/',
      init: RequestInit = {},
      session: string | null = null,
    ) => asked(new Request(url, init), env, clock(), session),
  }
}

test('a stalled public identity fill lets the gateway serve the browser directly', async () => {
  let time = testClock()
  let asked = Promise.withResolvers<Request>()
  let fill = Promise.withResolvers<Response>()
  let calls = 0
  let env = {
    CLOCK: time,
    SESSION_SECRET: 'public reads test',
    SITE: {
      fetch: (req: Request) => {
        calls++
        asked.resolve(req)
        return fill.promise
      },
    },
  } as unknown as Env
  let via = crypto.randomUUID(), exp = Math.floor(Date.now() / 1000) + 60
  let read = (token: string, draw: (req: Request) => Promise<Response>) =>
    data(
      new Request('https://ada.yaks.app/cookbook/api/me', {
        headers: { cookie: `yak_session=${token}` },
      }),
      env,
      clock(),
      draw,
    )
  let browser = await seal('browser', { via, exp }, env.SESSION_SECRET!)
  let direct = 0
  let first = read(browser, (req) => {
    direct++
    assertEquals(req.headers.get('cookie'), `yak_session=${browser}`)
    return Promise.resolve(Response.json({ person: null }))
  })
  try {
    let siteRequest = await Promise.race([
      asked.promise,
      first.then(() => null),
    ])
    assert(siteRequest)
    assertEquals(siteRequest.headers.get('cookie'), null)
    assertEquals(direct, 0)
    await time.advance(2_000)
    assertEquals(direct, 1)
    assertEquals(await (await first).json(), { person: null })
  } finally {
    fill.resolve(passed())
    await first
  }
  let person = crypto.randomUUID()
  let signed = await sign(
    { person, space: null, via, exp },
    env.SESSION_SECRET!,
  )
  let answer = await read(
    signed,
    () => Promise.resolve(Response.json({ person })),
  )
  assertEquals(await answer.json(), { person })
  assertEquals(calls, 1)
})

test('an open app is kept as a public one is', () => {
  for (let access of ['public', 'open'] as const) {
    assert(keepable({ access, worker: '' }), access)
  }
  assert(!keepable({ access: 'private', worker: '' }))
})

test("a sandboxed page and a worker's page are never kept", () => {
  let sandboxed = {
    installed: { of: null, version: 1, sandboxed: new Date().toISOString() },
  }
  assert(!keepable({ access: 'public', worker: '', ...sandboxed }))
  assert(!keepable({ access: 'public', worker: 'app-script' }))
})

// Prime the cache as setup, retaining the first answer for the timed comparison.
let cachedText = 'one'
let cachedOrigins = 0
let cachedGateway = gateway(
  () => (cachedOrigins++, keep(page(cachedText), space, app)),
)
let firstCachedPage = (await cachedGateway.get())!
let firstCachedText = await firstCachedPage.text()
cachedText = 'two'

test('a public page is answered from the edge after its first view', async () => {
  let again = (await cachedGateway.get())!
  assertEquals(await again.text(), firstCachedText)
  assertEquals(cachedOrigins, 1)
  assertEquals(again.headers.get('cache-control'), 'public, no-cache')
  for (let name of ['cache-tag', 'x-yak-seen', 'x-yak-browser-cache', 'age']) {
    assertEquals(again.headers.get(name), null, name)
  }
})

test('a kept page answers a revalidation with a 304, and counts a HEAD as a view', async () => {
  let g = gateway(() => keep(page('one'), space, app), true)
  let head = (await g.get(undefined, { method: 'HEAD' }))!
  assertEquals([head.status, await head.text()], [200, ''])
  let fresh = await g.get(undefined, {
    headers: { 'if-none-match': head.headers.get('etag')! },
  })
  assertEquals(fresh!.status, 304)
  // The HEAD is a view; the 304 sent none.
  assertEquals(g.views.points.length, 1)
})

// A kept page tells its browser whose the hostname's storage is
// (site-data.ts), so a browser that saw another space here is cleared of it.
test('a page kept at the edge tells the browser whose its storage is', async () => {
  let g = gateway(() => keep(page('one'), space, app))
  let held = async (cookie: string) => {
    let got = (await g.get(undefined, { headers: { cookie } }))!
    await got.body?.cancel()
    return [got.headers.get('clear-site-data'), got.headers.has('set-cookie')]
  }
  assertEquals(await held(''), [null, true])
  assertEquals(await held('yak_space=rex.0d0d0d'), ['"storage"', true])
  assertEquals(await held('yak_space=ada.5e1f00'), [null, false])
})

// The page's scripts ask its store next, so a page a browser runs starts it
// (@yaks/store/starting `wake`), sent or revalidated, and bytes it loads start
// nothing.
test('a page the gateway answers from the edge starts its store for a signed-in visitor', async () => {
  let reached: string[] = []
  let STORE = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: (req: Request) => {
        reached.push(`${id} ${new URL(req.url).pathname}`)
        return Promise.resolve(new Response(null, { status: 204 }))
      },
    }),
  }
  let script = new Response('export {}', {
    headers: { 'content-type': 'text/javascript' },
  })
  let g = gateway(
    (to) =>
      keep(
        to.url.endsWith('.js') ? script.clone() : page('one'),
        space,
        { ...app, store: 'ada/cookbook.abc123' },
      ),
  )
  let time = testClock()
  Object.assign(g.env, { STORE, CLOCK: time })
  let get = async (url?: string, init?: RequestInit) => {
    let held: Promise<void>[] = []
    await within(g.env, {}, () => g.get(url, init, 'session'), undefined, {
      retain: (work) => held.push(work),
    })
    await Promise.all(held)
    // Beside it the use receipt the platform store keeps
    // (@yaks/directory/used).
    return reached.splice(0).filter((to) => to.startsWith('ada/'))
  }
  let first = await get()
  assertEquals(first, [`ada/cookbook.abc123 ${WAKE}`])
  // A store woken a moment ago is up: the next view wakes it no more.
  assertEquals(await get(), [])
  await time.advance(10_000)
  assertEquals(
    await get(undefined, { headers: { 'if-none-match': '"one"' } }),
    first,
  )
  assertEquals(await get('https://ada.yaks.app/cookbook/api/client.js'), [])
  // Another binding can hold a different store of the same name.
  Object.assign(g.env, { STORE: { ...STORE } })
  assertEquals(await get(), first)
  assertEquals(await get(), [])
})

// A write, and the rows it leaves (the released app `a` of space `s`, and the
// space).
let owes = (b: Bundle) =>
  owed([b], () =>
    Promise.resolve([
      {
        entity: { eid: 'a' },
        app: { slug: 'cookbook', space: 's', version: 1 },
      },
      { entity: { eid: 's' }, space: { slug: 'ada', store: 'ada' } },
    ].filter((row) => row.entity.eid == b.entity.eid)))

test('a deploy, a setting and a plan change are each seen at once', async () => {
  assertEquals(await owes({ entity: { eid: 'a' }, app: { version: 2 } }), [
    'app:a',
  ])
  assertEquals(
    await owes({ entity: { eid: 'a' }, theme: { color: '#1b3a2f' } }),
    ['app:a'],
  )
  assertEquals(await owes({ entity: { eid: 's' }, plan: { tier: 'plus' } }), [
    'space:s',
  ])
})

// Its space's index lists it by title, pill and who may open it, so each
// purges the space, the app's own pages with it.
test("what a space's index lists of an app is seen at once", async () => {
  for (
    let b of [{ doc: { title: 'b' } }, { gallery: { listedAt: 'now' } }]
  ) {
    assertEquals(
      (await owes({ entity: { eid: 'a' }, ...b })).at(-1),
      'space:s',
    )
  }
})

test('a page made private leaves the edge, and is no longer asked of Site', async () => {
  assertEquals(
    await owes({ entity: { eid: 'a' }, app: { access: 'private' } }),
    ['space:s'],
  )
  let g = gateway(() => keep(page('one'), space, app))
  assertEquals((await g.get())!.status, 200)
  unkept(
    new Request('https://ada.yaks.app/cookbook/'),
    g.env,
    '/cookbook/',
    clock(),
  )
  assertEquals(await g.get(), null)
  assertEquals(g.site.asks(), 1)
})

test('an app none of whose pages is kept still has its release bytes asked of Site', async () => {
  let g = gateway(() => keep(page('bytes'), space, app))
  unkept(
    new Request('https://ada.yaks.app/cookbook/'),
    g.env,
    '/cookbook/',
    clock(),
  )
  assertEquals(await g.get(), null)
  let client = await g.get('https://ada.yaks.app/cookbook/api/client.js')
  assertStringIncludes(await client!.text(), 'bytes')
})

test('an address Site passed is not asked of it again', async () => {
  let g = gateway(() => passed())
  assertEquals(await g.get(), null)
  assertEquals(await g.get('https://ada.yaks.app/cookbook/another.html'), null)
  assertEquals(await g.get(), null)
  // The first address was asked; its repeat was remembered as a pass.
  assertEquals(g.site.asks(), 2)
})

test('a missing page is kept until a deploy writes it', async () => {
  let missing = keep(page('lost', 404), space, app)
  assertEquals(missing.status, 404)
  let held = await kept(missing)
  assertEquals(held.status, 404)
  // It carries the tag the deploy purges.
  assertStringIncludes(held.headers.get('cache-tag')!, 'app:a')
  assertEquals(await owes({ entity: { eid: 'a' }, app: { version: 2 } }), [
    'app:a',
  ])
})

test("a space's 404 is kept until an app takes the address", async () => {
  let held = await kept(keep(page('none', 404), space, null))
  assertEquals(held.headers.get('cache-tag'), 'space:s')
  assertEquals(
    await owes({ entity: { eid: 'a' }, app: { slug: 'garden', space: 's' } }),
    ['space:s'],
  )
})

test('a missing space is kept until a space is created or renamed', async () => {
  let g = gateway(() => keep(page('none', 404), null, null), true)
  let first = (await g.get())!
  assertEquals(first.status, 404)
  assertEquals(g.views.points.length, 0)
  assertEquals(
    g.site.held.values().next().value!.headers.get('cache-tag'),
    'site',
  )
  assertEquals((await g.get())!.status, 404)
  assertEquals(g.site.held.size, 1)
  for (let space of [{ slug: 'ada', store: 'ada' }, { slug: 'ada' }]) {
    let tags = await owes({ entity: { eid: 's' }, space })
    assert(tags.includes('site'))
    for (let [key, page] of g.site.held) {
      if (tags.includes(page.headers.get('cache-tag')!)) g.site.held.delete(key)
    }
    assertEquals(g.site.held.size, 0)
    await g.get()
  }
})

test('two spaces at one path keep two pages', async () => {
  let g = gateway((who) => keep(page(new URL(who.url).hostname), space, app))
  let ada = (await g.get('https://ada.yaks.app/cookbook/'))!
  let bob = (await g.get('https://bob.yaks.app/cookbook/'))!
  assertStringIncludes(await ada.text(), 'ada.yaks.app')
  assertStringIncludes(await bob.text(), 'bob.yaks.app')
  assertEquals(g.site.held.size, 2)
})

test('an address includes the query string a worker would see', async () => {
  let g = gateway((who) => keep(page(new URL(who.url).search), space, app))
  let at = 'https://ada.yaks.app/cookbook/icon.png'
  let text = async (url: string) => await (await g.get(url))!.text()
  assertEquals(await text(at), '<body></body>')
  assertEquals(
    await text(`${at}?v=r1.&utm_source=x`),
    '<body>?v=r1.&utm_source=x</body>',
  )
  assertEquals(await text(`${at}?display`), '<body>?display</body>')
  assertEquals(await text(`${at}?ref=friend`), '<body>?ref=friend</body>')
  assertEquals(g.site.held.size, 4)
})

test('an answer that sets a cookie is never kept', async () => {
  let cookie = new Response('hi', { headers: { 'set-cookie': 'a=b' } })
  let ok = new Response('hi')
  assertEquals((await kept(keep(cookie, space, app))).status, 204)
  assertEquals((await kept(keep(ok, space, app))).status, 200)
})

test('a page of an app mid-release is not kept, and nor is its pass', async () => {
  let fence: string | null = '1:x'
  let g = gateway(() => keep(page('one'), space, { ...app, fence }))
  assertEquals(await g.get(), null)
  assertEquals(await g.get(), null)
  // Asked both times, so the release's own page is kept as soon as it commits.
  assertEquals([g.site.asks(), g.site.held.size], [2, 0])
  fence = null
  assertEquals(await (await g.get())!.text(), '<body>one</body>')
  assertEquals(g.site.held.size, 1)
})

// Site's render clock is useful only when this view actually ran it.
for (let status of ['MISS', 'EXPIRED', 'BYPASS', 'HIT', 'UPDATING', 'STALE']) {
  test(`a page ${status} reports only its own inner work`, async () => {
    let c = clock()
    let env = {
      SITE: {
        fetch: async () => {
          let r = await kept(keep(page('one'), space, app))
          r.headers.set('cf-cache-status', status)
          r.headers.set('server-timing', 'site_space;dur=19, site_total;dur=31')
          return r
        },
      },
    } as unknown as Env
    await asked(new Request('https://ada.yaks.app/cookbook/'), env, c)
    assertEquals(
      c.header().includes('site_space;dur=19'),
      ['MISS', 'EXPIRED', 'BYPASS'].includes(status),
    )
  })
}

for (let cookie of ['yak_session=person-one', 'yak_session=person-two']) {
  test(
    'a signed-in visitor shares the anonymous public page: ' + cookie,
    async () => {
      let g = gateway((visitor) => {
        assertEquals(visitor.headers.get('cookie'), null)
        assertEquals(visitor.headers.get('authorization'), null)
        return keep(page('public shell'), space, app)
      })
      let anonymous = await (await g.get())!.text()
      let signed = await g.get(undefined, { headers: { cookie } })
      assertEquals(await signed!.text(), anonymous)
      assertEquals(g.site.held.size, 1)
    },
  )
}

let bypasses: RequestInit[] = [
  { headers: { authorization: 'Bearer person' } },
  { headers: { range: 'bytes=0-2' } },
  { headers: { 'x-yak-caller': 'person' } },
]
for (let init of bypasses) {
  test(
    'credentials and ranges keep their own gateway answer: ' +
      JSON.stringify(init),
    async () => {
      let g = gateway(() => keep(page('public shell'), space, app))
      assertEquals(await g.get(undefined, init), null)
      assertEquals(g.site.asks(), 0)
    },
  )
}

test('a signed-in API read and a private page never receive a shared page', async () => {
  let g = gateway(() => passed())
  let init = { headers: { cookie: 'yak_session=person-one' } }
  assertEquals(await g.get('https://ada.yaks.app/cookbook/api/who', init), null)
  assertEquals(g.site.asks(), 0)
  assertEquals(await g.get(undefined, init), null)
  assertEquals(g.site.held.size, 1) // Only the pass is kept, never a private body.
})

test('listing changes purge the apex through the same tagged cache', async () => {
  for (
    let part of ['gallery', 'published', 'screenshot', 'integration']
  ) {
    assertStringIncludes(
      (await owes({ entity: { eid: 'a' }, [part]: {} })).join(','),
      'site',
    )
  }
})
