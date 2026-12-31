// yak-front: what it answers itself from Site's cache, and that everything else
// and every failure of its own reach the kernel unchanged.
import { children } from '@yaks/durable-object/children'
import { clock, test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { within } from '@yaks/fp'
import { languageCookie, LANGUAGES } from '@yaks/copy'
import { FRONT_VERSION, type FrontEnv, serve, settled } from './front.ts'
import { packageAt, pageAt, SEEN } from './kept.ts'
import { immutable } from '@yaks/platform/answers'
import type { Conversion } from '@yaks/visits/platform-arrival'
import {
  ADMIN_BROWSE,
  BROWSE,
  DASHBOARD_WARM_VERSION,
  previewWait,
} from '@yaks/platform/routes'
import { BROWSE_ID, WIRE } from '@yaks/browser/visit-wire'
import { routes, VERSION } from '@yaks/workerd/worker'
import { TIME_LEFT } from '@yaks/workerd/fetch'
import { SITE_CHECKED } from './kept-page.ts'
import { FRONT_VIEW } from '@yaks/visits/view-point'

let body = (claims: unknown) => `${btoa(JSON.stringify(claims))}.mac`
let days = (n: number) => Date.now() / 1000 + n * 24 * 60 * 60
let at = 'https://ada.yaks.app/cookbook/'
let seen = JSON.stringify({ app: 'a', space: 'ada', slug: 'cookbook' })

let page = (headers: Record<string, string> = {}) =>
  new Response('<body>kept</body>', {
    headers: {
      'content-type': 'text/html',
      'cf-cache-status': 'HIT',
      etag: '"v1"',
      'x-yak-browser-cache': 'public, no-cache',
      'cache-tag': 'a,s',
      age: '5',
      'server-timing': 'site_old;dur=9',
      [SEEN]: seen,
      ...headers,
    },
  })

let front = (
  site: (req: Request) => Response | Promise<Response>,
  kernel: () => Response | Promise<Response> = () => new Response('kernel'),
) => {
  let asked: string[] = [], forwarded: Request[] = [], used: string[] = []
  let files: string[] = []
  let warmed: { store: string; request: Request }[] = []
  let points: unknown[] = [], errors: unknown[] = [], retained: unknown[] = []
  let told: Conversion[] = []
  let wake = Promise.withResolvers<Response>()
  let env: FrontEnv = {
    APEX: 'yaks.app',
    SITE: {
      fetch: ((req: Request) => {
        asked.push(req.url)
        return Promise.resolve(site(req))
      }) as never,
    },
    CLI: {
      fetch: ((req: Request) => {
        files.push(req.url)
        return Promise.resolve(new Response('{"hash":"h"}'))
      }) as never,
    },
    KERNEL: {
      fetch: ((req: Request) => {
        forwarded.push(req)
        return Promise.resolve(kernel())
      }) as never,
    },
    USES: {
      used: (eid) => {
        used.push(eid)
        return Promise.resolve()
      },
    },
    STORE: children({
      binding: {
        idFromName: (name) => name,
        get: (store) => ({
          fetch: (request) => {
            warmed.push({ store: String(store), request })
            return wake.promise
          },
        }),
      },
    }),
    ADS: {
      told: (c) => {
        told.push(c)
        return Promise.resolve()
      },
    },
    VIEWS: { writeDataPoint: (point) => points.push(point) },
    ERRORS: {
      send: ((rows: unknown) => {
        errors.push(rows)
        return Promise.resolve()
      }) as never,
    },
  }
  let go = (url: string, init?: RequestInit) =>
    serve(new Request(url, init), env, {
      waitUntil: (work) => retained.push(work),
    })
  return {
    go,
    env,
    asked,
    forwarded,
    files,
    used,
    warmed,
    wake,
    points,
    errors,
    retained,
    told,
  }
}

test('a public Site miss and the kernel compete after the cache glance', async () => {
  let racedApp = JSON.stringify({
    app: 'hedged-app',
    space: 'ada',
    slug: 'cookbook',
  })
  for (let fromSite of [true, false]) {
    let site = Promise.withResolvers<Response>()
    let kernel = Promise.withResolvers<Response>()
    let time = clock()
    let f = front(() => page(), () => kernel.promise)
    f.env.CLOCK = time
    f.env.PUBLIC_SITE = { fetch: () => site.promise }
    let visit = f.go(at)
    await time.advance(60)
    assertEquals(f.forwarded.length, 1)
    assertEquals(f.forwarded[0].headers.get(FRONT_VIEW), '1')
    let main = () =>
      kernel.resolve(
        new Response('kernel', {
          headers: { 'content-type': 'text/html', [FRONT_VIEW]: racedApp },
        }),
      )
    if (fromSite) site.resolve(page({ [SEEN]: racedApp }))
    else main()
    let answer = await visit
    assertEquals(await answer.text(), fromSite ? '<body>kept</body>' : 'kernel')
    assertEquals(answer.headers.has(FRONT_VIEW), false)
    if (fromSite) {
      assertEquals(f.forwarded[0].signal.aborted, true)
      main()
    } else site.resolve(page({ [SEEN]: racedApp }))
    await Promise.all(f.retained)
    assertEquals(f.points.length, 1)
  }
})

test('a slow custom-domain Site lookup does not hold up an asset redirect', async () => {
  let time = clock()
  let fill = Promise.withResolvers<Response>()
  let kernel = Promise.withResolvers<Response>()
  let f = front(() => fill.promise, () => kernel.promise)
  f.env.CLOCK = time
  let location = `/api/assets/${'a'.repeat(64)}/gallery/dragon.png`
  let pending = f.go('https://their-domain.com/gallery/dragon.png', {
    headers: { 'sec-fetch-dest': 'image' },
  })
  await time.advance(249)
  assertEquals([f.asked.length, f.forwarded.length], [1, 0])
  await time.advance(1)
  assertEquals(f.forwarded.length, 1)
  assertEquals(f.forwarded[0].headers.get(SITE_CHECKED), '1')
  assertEquals(f.forwarded[0].headers.get('sec-fetch-dest'), 'image')
  await time.advance(200)
  kernel.resolve(new Response(null, { status: 307, headers: { location } }))
  let answer = await pending
  assertEquals([answer.status, answer.headers.get('location')], [307, location])
  let late = page({ 'content-type': 'image/png' })
  await time.advance(2000)
  fill.resolve(late)
  await Promise.all(f.retained)
  assertEquals(late.bodyUsed, true)
  assertEquals(f.errors, [])
})

test('a custom-domain image that Site holds does not start a kernel read', async () => {
  let time = clock()
  let f = front(() =>
    page({
      'content-type': 'image/png',
      [SEEN]: JSON.stringify({
        app: 'custom-gallery',
        space: 'a',
        slug: 'gallery',
      }),
    })
  )
  f.env.CLOCK = time
  let response = await f.go('https://their-domain.com/gallery/dragon.png', {
    headers: { 'sec-fetch-dest': 'image' },
  })
  assertEquals(response.status, 200)
  await time.advance(250)
  assertEquals([f.asked.length, f.forwarded.length], [1, 0])
})

test('a signed-in icon redirect does not wait for a slow Site pass', async () => {
  let time = clock()
  let fill = Promise.withResolvers<Response>()
  let kernel = Promise.withResolvers<Response>()
  let f = front(() => fill.promise, () => kernel.promise)
  f.env.CLOCK = time
  let cookie = `yak_session=${body({ person: 'p', via: 'v', exp: days(80) })}`
  let pending = f.go(`${at}icon.png?display&v=old`, {
    headers: { cookie, 'sec-fetch-dest': 'image' },
  })
  await time.advance(249)
  assertEquals([f.asked.length, f.forwarded.length], [1, 0])
  await time.advance(1)
  assertEquals(f.forwarded.length, 1)
  assertEquals(f.forwarded[0].headers.get(SITE_CHECKED), '1')
  assertEquals(f.forwarded[0].headers.get('cookie'), cookie)

  let location = '/cookbook/icon.png?display&v=current'
  await time.advance(700)
  kernel.resolve(new Response(null, { status: 307, headers: { location } }))
  // Site has still not replied; the browser has the kernel's redirect.
  let answer = await pending
  assertEquals([answer.status, answer.headers.get('location')], [307, location])
  fill.resolve(new Response(null, { status: 204 }))
  await Promise.all(f.retained)
  assertEquals(f.errors, [])
})

test('a signed-in asset uses Site only when its answer is for that visitor', async () => {
  let cookie = `yak_session=${body({ person: 'p', via: 'v', exp: days(80) })}`
  for (let stranger of [true, false]) {
    let kept = page({
      'content-type': 'image/png',
      [SEEN]: JSON.stringify({
        app: 'signed-icon-app',
        space: 'ada',
        slug: 'cookbook',
        stranger,
      }),
    })
    let f = front(() => kept)
    let publicReads = 0
    f.env.PUBLIC_SITE = {
      fetch: () => {
        publicReads++
        return Promise.resolve(page())
      },
    }
    let answer = await f.go(`${at}icon.png?display&v=current`, {
      headers: { cookie, 'sec-fetch-dest': 'image' },
    })
    assertEquals(await answer.text(), stranger ? 'kernel' : '<body>kept</body>')
    assertEquals([f.asked.length, publicReads, f.forwarded.length], [
      1,
      0,
      stranger ? 1 : 0,
    ])
    if (stranger) assertEquals(f.forwarded[0].headers.get('cookie'), cookie)
  }
})

test("the front routes the style guide's sheet directly to the kernel", async () => {
  let f = front(() => page(), () =>
    new Response('guide', {
      headers: { 'content-type': 'text/css' },
    }))
  let address = 'https://ada.yaks.app/_app-guide.css'
  let styles = await f.go(address, { headers: { 'if-none-match': '"kit"' } })
  assertEquals(styles.headers.get('content-type'), 'text/css')
  assertEquals(await styles.text(), 'guide')
  assertEquals(f.asked, [])
  assertEquals(f.forwarded.map((req) => req.url), [address])
  assertEquals(f.forwarded[0].headers.get('if-none-match'), '"kit"')
})

for (
  let path of [
    `/__packages/${'a'.repeat(64)}/entry.js`,
    `/__m/${'a'.repeat(64)}.js`,
  ]
) {
  test(`the front serves immutable public packages from Site without forwarding credentials: ${path.slice(0, 6)}`, async () => {
    let asked: Request[] = []
    let f = front((req) => {
      asked.push(req)
      return new Response('export {}', {
        headers: { ...immutable, 'access-control-allow-origin': '*' },
      })
    })
    let resource = 'https://yaks.app' + path
    let answer = await f.go(resource + '?unused', {
      headers: { cookie: 'yak_session=test', origin: 'https://ada.yaks.app' },
    })
    assertEquals(await answer.text(), 'export {}')
    assertEquals(answer.headers.get('access-control-allow-origin'), '*')
    assertEquals(asked.map((req) => [req.url, [...req.headers]]), [
      [packageAt(path), []],
    ])
    assertEquals(f.forwarded.length, 0)

    let cond = await f.go(resource, { headers: { 'if-none-match': '"1"' } })
    assertEquals(await cond.text(), 'kernel')
    assertEquals(f.forwarded.map((req) => req.url), [resource])
  })
}

test('a front request returns a timeout and reports a pending kernel', async () => {
  let time = clock(), answer = Promise.withResolvers<Response>()
  let f = front(() => page(), () => answer.promise)
  f.env.CLOCK = time
  let result = f.go('https://yaks.app/connections?token=secret')
  await time.advance(55_000)
  let timeout = await result
  assertEquals(timeout.status, 504)
  assertEquals(timeout.headers.get('cache-control'), 'no-store')
  await Promise.all(f.retained)
  assertEquals(f.errors.length, 1)
  let [error, http] = f.errors[0] as {
    error?: { tags: Record<string, string> }
    request?: { url: string }
  }[]
  assertEquals(error.error?.tags.waiting, 'kernel_wait')
  assertEquals(http.request?.url, 'https://yaks.app/connections')
  await time.advance(120_000)
  assertEquals(f.errors.length, 1)
  answer.resolve(new Response('late'))
  await time.advance(0)
  assertEquals(time.pending(), 0)
})

// A crawler's robots.txt on a custom domain carries no sec-fetch-dest, and an
// apex page none either: neither waits on a stalled Site past its bound.
test('a stalled Site hands a request to the kernel', async () => {
  let cases = [
    ['https://their-domain.com/robots.txt', 250],
    ['https://ada.yaks.app/cookbook/data.json', 250],
    ['https://yaks.app/gallery', 2_000],
  ] as const
  for (let [url, bound] of cases) {
    let time = clock(), stalled = Promise.withResolvers<Response>()
    let f = front(() => stalled.promise)
    f.env.CLOCK = time
    let pending = f.go(url)
    await time.advance(bound - 1)
    assertEquals([f.asked.length, f.forwarded.length], [1, 0], url)
    await time.advance(1)
    assertEquals(await (await pending).text(), 'kernel', url)
    stalled.resolve(new Response(null, { status: 204 }))
    await Promise.all(f.retained)
    assertEquals(f.errors, [], url)
  }
})

test('the front relays browse bytes before the result and reports lost upstream replies', async () => {
  let time = clock()
  let source!: ReadableStreamDefaultController<Uint8Array>
  let body = new ReadableStream<Uint8Array>({
    start: (controller) => source = controller,
  })
  let f = front(
    () => page(),
    () => new Response(body, { headers: { 'content-type': WIRE } }),
  )
  f.env.CLOCK = time
  let id = crypto.randomUUID()
  let answer = await f.go('https://yaks.app' + BROWSE, {
    method: 'POST',
    headers: { [BROWSE_ID]: id },
  })
  assertEquals(answer.status, 200)
  let reader = answer.body!.getReader()
  await time.advance(12)
  source.enqueue(Uint8Array.of(1, 2, 3))
  assertEquals((await reader.read()).value, Uint8Array.of(1, 2, 3))
  await time.advance(20)
  source.error(new Error('kernel stream cut short'))
  await assertRejects(() => reader.read(), Error, 'kernel stream cut short')
  await Promise.all(f.retained)
  let [[{ error }]] = f.errors as {
    error: { fault: string; tags: Record<string, string> }
  }[][]
  assertEquals(error.tags.browse_id, id)
  assertEquals(error.tags.browse_bytes, '3')
  assertEquals(error.tags.browse_last_byte_ms, '12')
  assertEquals(error.tags.browse_elapsed_ms, '32')
})

test('cancelling a browse reply ends its pending kernel read', async () => {
  let stopped = Promise.withResolvers<unknown>()
  let reading = Promise.withResolvers<void>()
  let body = new ReadableStream<Uint8Array>({
    pull() {
      reading.resolve()
    },
    cancel: stopped.resolve,
  }, { highWaterMark: 0 })
  let f = front(
    () => page(),
    () => new Response(body, { headers: { 'content-type': WIRE } }),
  )
  let answer = await f.go('https://yaks.app' + ADMIN_BROWSE, { method: 'POST' })
  let reader = answer.body!.getReader()
  let pending = reader.read()
  await reading.promise
  await reader.cancel('client left')
  assertEquals((await pending).done, true)
  assertEquals(await stopped.promise, 'client left')
  assertEquals(f.errors, [])
})

test('a stalled preview link answers before the front resends the page read', async () => {
  let time = clock()
  let kernel = Promise.withResolvers<Response>()
  let f = front(() => new Response(null, { status: 404 }), () => kernel.promise)
  f.env.CLOCK = time
  let read = f.go(at + '~abcdefgh1234/')
  await time.advance(previewWait.front)
  let answer = await read
  assertEquals(answer.status, 503)
  assertEquals(answer.headers.get('retry-after'), '2')
  assertStringIncludes(await answer.text(), 'Try again shortly.')
  assertEquals(f.forwarded.length, 1)
  assertEquals(f.forwarded[0].signal.aborted, true)
  await Promise.all(f.retained)
  assertEquals(f.errors.length, 1)
  kernel.resolve(new Response('late preview'))
  await time.advance(0)
})

// The CLI's bytes change with every package, so they are this Worker's assets
// and a CLI change starts no kernel isolate cold (wrangler.toml `[assets]`).
test("the apex's sandbox CLI answers from this Worker's assets", async () => {
  // A space's own `/_cli/` is its app's, kept or not.
  let f = front(() => new Response(null, { status: 404 }))
  for (
    let [url, mine] of [
      ['https://yaks.app/_cli/current.json', true],
      ['https://yaks.app/_cli/launch.ts', true],
      ['https://ada.yaks.app/_cli/current.json', false],
      ['https://yaks.app/_client.js', false],
    ] as const
  ) {
    let res = await f.go(url)
    assertEquals(await res.text(), mine ? '{"hash":"h"}' : 'kernel', url)
  }
  assertEquals(f.files, [
    'https://yaks.app/_cli/current.json',
    'https://yaks.app/_cli/launch.ts',
  ])
  assertEquals(f.forwarded.length, 2)
})

// A local dev run puts this Worker before the kernel (../wrangler.ts
// `fronted`), so its loopback host and `x-yak-host` read as the kernel's do.
test("a local dev run's apex answers the sandbox CLI from this Worker's assets", async () => {
  let f = front(() => new Response(null, { status: 404 }))
  f.env.LOCAL_DEV = '1'
  let url = 'http://localhost:8787/_cli/current.json'
  for (
    let [host, mine] of [
      [null, true],
      ['yaks.app', true],
      ['ada.yaks.app', false],
    ] as const
  ) {
    let res = await f.go(url, host ? { headers: { 'x-yak-host': host } } : {})
    assertEquals(await res.text(), mine ? '{"hash":"h"}' : 'kernel', host!)
  }
  assertEquals(f.files.length, 2)
})

test('a kept page answers from the edge with no kernel, counted once', async () => {
  let f = front(() => page())
  let ray = 'a63be04889f5bd31-DFW'
  let res = await f.go(at, { headers: { 'cf-ray': ray } })
  assertEquals(await res.text(), '<body>kept</body>')
  assertEquals(f.asked, [pageAt('ada.yaks.app', '/cookbook/', null)])
  assertEquals(f.forwarded.length, 0)
  assertEquals(res.headers.get('cache-control'), 'private, no-cache')
  for (let name of [SEEN, 'cf-cache-status', 'cache-tag', 'age']) {
    assertEquals(res.headers.get(name), null)
  }
  assertStringIncludes(res.headers.get('strict-transport-security')!, 'max-age')
  assertStringIncludes(res.headers.get('server-timing')!, 'front;dur=')
  assertStringIncludes(
    res.headers.get('server-timing')!,
    `yak-ray;desc="${ray}"`,
  )
  assertEquals(res.headers.get('server-timing')!.includes('site_old'), false)
  assertStringIncludes(
    res.headers.get('content-security-policy')!,
    "frame-ancestors 'self' https://yaks.app",
  )
  assertEquals(f.used, ['a'])
  assertEquals(f.points.length, 1)
  // The next view in this isolate owes no second receipt for the hour.
  await f.go(at)
  assertEquals(f.used, ['a'])
  assertEquals(f.points.length, 2)
})

test('the edge reuses the resolved copy variant and honors a remembered language', async () => {
  let f = front((req) => {
    let lang = new URL(req.url).searchParams.get('lang') ?? 'en'
    return new Response(lang, {
      headers: page({ [LANGUAGES]: 'en,sv', 'content-language': lang }).headers,
    })
  })
  let base = pageAt('ada.yaks.app', '/cookbook/', null)
  for (
    let [browser, remembered, expected] of [
      ['sv-SE,en;q=0.7', '', 'sv'],
      ['en-GB', '', 'en'],
      ['sv-FI', '', 'sv'],
      ['en-US', 'sv', 'sv'],
    ]
  ) {
    let answer = await f.go(at, {
      headers: {
        'accept-language': browser,
        ...remembered ? { cookie: `${languageCookie('/cookbook/')}=sv` } : {},
      },
    })
    assertEquals(answer.status, 200)
    assertEquals(await answer.text(), expected)
    assertEquals(answer.headers.get('content-language'), expected)
    assertEquals(answer.headers.get(LANGUAGES), null)
  }
  assertEquals(f.asked, [
    base,
    base + '&lang=sv',
    base,
    base,
    base + '&lang=sv',
    base,
    base + '&lang=sv',
  ])
  assertEquals(f.forwarded.length, 0)
})

test('the home page validates the chosen copy and keeps one key for a single language', async () => {
  let available = 'en,sv'
  let f = front((req) => {
    let lang = new URL(req.url).searchParams.get('lang') ?? 'en'
    return new Response(lang, {
      headers: {
        [LANGUAGES]: available,
        'content-language': lang,
        etag: `"${lang}"`,
      },
    })
  })
  let url = 'https://yaks.app/?lang=SV'
  let english = { 'accept-language': 'en', 'if-none-match': '"en"' }
  let answer = await f.go(url, { headers: english })
  assertEquals(answer.status, 200)
  assertEquals(await answer.text(), 'sv')
  let head = await f.go(url, {
    method: 'HEAD',
    headers: { 'if-none-match': '"sv"' },
  })
  assertEquals(head.status, 304)
  assertEquals(head.headers.get('content-language'), 'sv')
  available = 'en'
  let single = await f.go(url, { headers: english })
  assertEquals(single.status, 304)
  let [base, variant] = f.asked
  assertEquals(variant, base + '&lang=sv')
  assertEquals(f.asked, [base, variant, base, variant, base])
})

test('a cold addressed upload waits for Site instead of starting a second origin read', async () => {
  let time = clock()
  let filled = Promise.withResolvers<Response>()
  let f = front(() => filled.promise)
  f.env.CLOCK = time
  let address = `${at}api/blob/${'a'.repeat(64)}/${'b'.repeat(64)}`
  let pending = f.go(address)
  await time.advance(120)
  assertEquals(f.asked.length, 1)
  assertEquals(f.forwarded.length, 0)
  filled.resolve(page({ 'content-type': 'application/octet-stream' }))
  let res = await pending
  assertEquals(await res.text(), '<body>kept</body>')
  assertEquals(f.forwarded.length, 0)
})

// A custom domain is asked of Site by its own hostname, which reads whose it
// is (@yaks/gallery/public-site `atDomain`), and a pass goes on to the kernel.
test("a custom domain's kept page answers from the edge by its hostname", async () => {
  let f = front(() => page())
  let res = await f.go('https://their-domain.com/menu')
  assertEquals(await res.text(), '<body>kept</body>')
  assertEquals(f.asked, [pageAt('their-domain.com', '/menu', null)])
  assertEquals(f.forwarded.length, 0)
  let passed = front(() => new Response(null, { status: 204 }))
  let theirs = await passed.go('https://their-domain.com/menu')
  assertEquals(await theirs.text(), 'kernel')
})

// The page's scripts ask its store next, so a page a browser runs starts it,
// A signed-in person's page can start the store its scripts ask next.
test('only a signed-in GET of a kept page starts its store', async () => {
  let store = JSON.stringify({
    app: 'a',
    space: 'ada',
    slug: 'cookbook',
    store: 'ada/recipes.abc123',
  })
  let script = { 'content-type': 'text/javascript', [SEEN]: store }
  let cookie = `yak_session=${
    body({
      person: crypto.randomUUID(),
      via: crypto.randomUUID(),
      exp: days(60),
    })
  }`
  let cases: [Response, RequestInit, string[]][] = [
    [page({ [SEEN]: store }), {
      headers: {
        cookie,
        [SEEN]: '{"store":"ada/other"}',
        'x-store': 'ada/other',
      },
    }, ['ada/recipes.abc123']],
    [
      page({ [SEEN]: store }),
      { headers: { cookie, 'if-none-match': '"v1"' } },
      [
        'ada/recipes.abc123',
      ],
    ],
    [page({ [SEEN]: store }), { method: 'HEAD', headers: { cookie } }, []],
    [page({ [SEEN]: store }), {}, []],
    [page(script), {}, []],
    [page(), {}, []],
  ]
  for (let [kept, init, warmed] of cases) {
    let f = front(() => kept)
    await f.go(at, init)
    // The Store was asked before the page answered. Its response is pending.
    assertEquals(f.warmed.map((w) => w.store), warmed, JSON.stringify(init))
    for (let { store, request } of f.warmed) {
      assertEquals([request.method, request.url], ['GET', 'http://store/wake'])
      assertEquals(request.headers.get('x-store'), store)
      assertEquals(request.headers.get('x-yak-kernel'), '1')
      assertEquals(request.headers.get(SEEN), null)
    }
    f.wake.resolve(new Response(null, { status: 204 }))
    await Promise.all(f.retained)
  }
})

// The visitor's query goes on with a forward, so an ad's `utm_*` reaches the
// page it points at.
test("a kept forward keeps the visitor's query", async () => {
  let f = front(() => page({ location: '/cookbook/' }))
  let res = await f.go('https://ada.yaks.app/cookbook?utm_source=x')
  assertEquals(f.asked, [
    pageAt('ada.yaks.app', '/cookbook', null, undefined, '?utm_source=x'),
  ])
  assertEquals(res.headers.get('location'), '/cookbook/?utm_source=x')
})

test('a revalidation is a 304 and a HEAD has no body', async () => {
  let f = front(() => page())
  let same = await f.go(at, { headers: { 'if-none-match': '"v1"' } })
  assertEquals(same.status, 304)
  let head = await f.go(at, { method: 'HEAD' })
  assertEquals(head.status, 200)
  assertEquals(await head.text(), '')
})

test('visitors get their own location from one kept page, including on revalidation', async () => {
  let f = front(() => page())
  let go = (
    cf: { country?: string; continent?: string },
    headers?: HeadersInit,
  ) =>
    serve(Object.assign(new Request(at, { headers }), { cf }), f.env, {
      waitUntil: () => {},
    })
  let uganda = await go({ country: 'UG', continent: 'AF' })
  let us = await go({ country: 'US', continent: 'NA' }, {
    'x-yak-test-location': 'UG-AF',
  })
  let unknown = await go({ country: 'XX' }, { 'if-none-match': '"v1"' })
  assertStringIncludes(
    uganda.headers.get('server-timing')!,
    'yak-location;desc="UG-AF"',
  )
  assertStringIncludes(
    us.headers.get('server-timing')!,
    'yak-location;desc="US-NA"',
  )
  assertStringIncludes(
    unknown.headers.get('server-timing')!,
    'yak-location;desc="-"',
  )
  assertEquals(await uganda.text(), await us.text())
  assertEquals(unknown.status, 304)
  assertEquals(
    f.asked,
    Array(3).fill(pageAt('ada.yaks.app', '/cookbook/', null)),
  )
  assertEquals(f.forwarded.length, 0)
})

test('a marked agent check can force a location on a page served by the kernel', async () => {
  let f = front(
    () => new Response(null),
    () =>
      new Response('<body>kernel</body>', {
        headers: {
          'content-type': 'text/html',
          'cache-control': 'private, no-store',
        },
      }),
  )
  let answer = await f.go(`${at}?utm_source=agent-check`, {
    headers: { 'x-yak-test-location': 'UG-AF' },
  })
  assertStringIncludes(
    answer.headers.get('server-timing')!,
    'yak-location;desc="UG-AF"',
  )
  assertEquals(answer.headers.get('cache-control'), 'private, no-store')
  assertEquals(await answer.text(), '<body>kernel</body>')
})

test('what no kept page may answer goes to the kernel without asking Site', async () => {
  let blob = `https://ada.yaks.app/cookbook/api/blob/${'a'.repeat(64)}/${
    'b'.repeat(64)
  }`
  let cases: [string, RequestInit?][] = [
    [blob, { method: 'PUT', body: 'bytes' }],
    [blob, { headers: { authorization: 'Bearer x' } }],
    [blob, { headers: { range: 'bytes=0-1' } }],
    [blob, { headers: { 'x-yak-grant': 'x' } }],
    [blob, { headers: { 'x-yak-caller': 'app' } }],
    [`https://ada.yaks.app/cookbook/api/blob/${'a'.repeat(64)}`],
    ['https://ada.yaks.app/cookbook/api/query'],
    ['https://ada.yaks.app/cookbook/~token/index.html'],
    ['https://ada.yaks.app/cookbook/_preview/t/'],
    ['https://ada.yaks.app/cookbook/_preview/t/about/'],
    ['https://ada.yaks.app/cookbook/', { method: 'POST', body: 'x' }],
    ['https://ada.yaks.app/cookbook/', { headers: { authorization: 'x' } }],
    ['https://ada.yaks.app/cookbook/', { headers: { range: 'bytes=0-1' } }],
    ['https://ada.yaks.app/cookbook/', { headers: { 'x-yak-grant': 'x' } }],
    ['https://ada.yaks.app/cookbook/', { headers: { upgrade: 'websocket' } }],
    ['https://ada.yaks.app/.well-known/thing'],
    ['https://ada.yaks.app/cookbook.git/info/refs'],
    ['https://ada.yaks.app/cookbook/info/refs'],
    ['https://ada.yaks.app/_yaks/hooks/x'],
    ['https://their-domain.com/__yak/signin?token=x'],
    ['https://ada.yaks.app/cookbook/api/client.js', {
      headers: { origin: 'https://rex.yaks.app' },
    }],
    ['https://a.b.yaks.app/'],
    ['https://yaks.app/login', {
      headers: { cookie: `yak_session=${body({})}` },
    }],
    ['https://yaks.app/login', { headers: { authorization: 'Bearer x' } }],
    ['https://yaks.app/login?return=https%3A%2F%2Fada.yaks.app%2F'],
    ['https://yaks.app/login', { method: 'POST', body: 'address=a' }],
    ['https://yaks.app/mcp'],
    ['https://yaks.app/docs/querying.md'],
    ['https://yaks.app/docs/a/b'],
  ]
  for (let [url, init] of cases) {
    let f = front(() => page())
    let res = await f.go(url, init)
    assertEquals(await res.text(), 'kernel', url)
    assertEquals(f.asked, [], url)
    assertEquals(f.forwarded[0].url, url)
  }
})

test("an app's fixed bytes answer from the edge; its other API doors never do", async () => {
  let release = 'fdcc9a38-0b6b-4f8c-bcbd-15bad97cee69'
  let kept = [
    `/cookbook/api/assets/${release}/app.js`,
    `/api/assets/${release}/styles/main.css`,
    '/cookbook/api/client.js',
    '/cookbook/api/_wire.js',
  ]
  for (let path of kept) {
    let f = front(() => page({ 'content-type': 'text/javascript' }))
    let res = await f.go(`https://ada.yaks.app${path}`)
    assertEquals(await res.text(), '<body>kept</body>', path)
    assertEquals(f.forwarded.length, 0, path)
    assertEquals(f.points.length, 0, path) // bytes, not a page view
  }
  // The hop a release's module takes back out to the API is kept as it is
  // sent: the visitor's browser follows it.
  let hop = front(() =>
    new Response(null, {
      status: 302,
      headers: { location: '../../../client.js', [SEEN]: seen },
    })
  )
  let res = await hop.go(
    `https://ada.yaks.app/cookbook/api/assets/${release}/api/client.js`,
  )
  assertEquals([res.status, res.headers.get('location')], [
    302,
    '../../../client.js',
  ])
  for (
    let path of [
      `/cookbook/api/assets/${release}`,
      '/cookbook/api/assets/not-a-release/app.js',
      '/cookbook/api/blob/abc',
      '/cookbook/api/client.json',
    ]
  ) {
    let f = front(() => page())
    assertEquals(
      await (await f.go(`https://ada.yaks.app${path}`)).text(),
      'kernel',
      path,
    )
    assertEquals(f.asked, [], path)
  }
})

test('an address Site passes goes to the kernel, and is not asked again', async () => {
  let f = front(() =>
    new Response(null, {
      status: 204,
      headers: {
        'cache-control': 'public, max-age=30, stale-while-revalidate=86400',
      },
    })
  )
  assertEquals(await (await f.go(at)).text(), 'kernel')
  let again = await f.go(at)
  assertEquals(await again.text(), 'kernel')
  assertStringIncludes(again.headers.get('server-timing')!, 'front;dur=')
  assertEquals(f.asked.length, 1)
})

test('a cold app navigation goes to the gateway while Site fills its cache', async () => {
  let time = clock(), fill = Promise.withResolvers<Response>()
  let f = front(() => fill.promise)
  f.env.CLOCK = time
  let cookie = `yak_session=${body({ person: 'p', via: 'v', exp: days(80) })}`
  let response = f.go(at, { headers: { cookie } })
  await time.advance(100)

  let answered = await response
  assertEquals(await answered.text(), 'kernel')
  assertStringIncludes(answered.headers.get('server-timing')!, 'site;dur=60')
  assertEquals(f.forwarded[0].headers.get(SITE_CHECKED), '1')
  assertEquals(f.forwarded[0].headers.get('cookie'), cookie)

  let late = page({ [SEEN]: JSON.stringify({ app: 'a', stranger: true }) })
  fill.resolve(late)
  await Promise.all(f.retained)
  assertEquals(late.bodyUsed, true)
  assertEquals([f.asked.length, f.points.length, f.used.length], [1, 0, 0])
})

test('an app stylesheet reaches the gateway while a slow Site fill finishes', async () => {
  let time = clock(), fill = Promise.withResolvers<Response>()
  let f = front(() => fill.promise, () => new Response(null, { status: 403 }))
  f.env.CLOCK = time
  let url =
    'https://menu.example/api/assets/fdcc9a38-0b6b-4f8c-bcbd-15bad97cee69/style.css'
  let cookie = `yak_session=${body({ person: 'p', via: 'v', exp: days(80) })}`
  let response = f.go(url, { headers: { cookie, 'sec-fetch-dest': 'style' } })
  await time.advance(100)

  let answered = await response
  assertEquals(answered.status, 403)
  assertStringIncludes(answered.headers.get('server-timing')!, 'site;dur=60')
  assertEquals(f.forwarded[0].headers.get(SITE_CHECKED), '1')
  assertEquals(f.forwarded[0].headers.get('cookie'), cookie)

  let late = page({ 'content-type': 'text/css' })
  fill.resolve(late)
  await Promise.all(f.retained)
  assertEquals(late.bodyUsed, true)
  assertEquals([f.asked.length, f.forwarded.length, f.points.length], [1, 1, 0])
})

test('a broken Site is reported and answered by the kernel', async () => {
  let f = front(() => {
    throw new Error('site fell over')
  })
  assertEquals(await (await f.go(at)).text(), 'kernel')
  await Promise.all(f.retained)
  assertEquals(f.errors.length, 1)
})

test("a listing Site fails to render is the kernel's to answer", async () => {
  let f = front(() => new Response('broken', { status: 500 }))
  assertEquals(await (await f.go('https://yaks.app/')).text(), 'kernel')
})

// Service bindings can reach different kernel versions while a deployment
// propagates, so Site may refuse a page the default entrypoint serves.
test('an apex page Site refuses is answered by the kernel, reported when it serves it', async () => {
  let lost = () => new Response('lost', { status: 404 })
  let f = front(lost)
  let res = await f.go('https://yaks.app/pricing')
  assertEquals([res.status, await res.text()], [200, 'kernel'])
  await Promise.all(f.retained)
  assertEquals(f.errors.length, 1)
  let missing = front(lost, lost)
  res = await missing.go('https://yaks.app/docs/nowhere')
  assertEquals([res.status, await res.text()], [404, 'lost'])
  await Promise.all(missing.retained)
  assertEquals(missing.errors.length, 0)
})

test("the apex's listings come from Site, with their own lifetime", async () => {
  let f = front(() =>
    new Response('home', {
      headers: {
        'content-type': 'text/html',
        'cf-cache-status': 'HIT',
        'cache-control':
          'public, max-age=30, stale-while-revalidate=86400, stale-if-error=0',
        'server-timing': 'site_old;dur=9',
      },
    })
  )
  let res = await f.go('https://yaks.app/')
  assertEquals(await res.text(), 'home')
  assertEquals(f.asked, ['https://site.invalid/yaks.app/?g=2'])
  assertEquals(
    res.headers.get('cache-control'),
    'public, max-age=30, must-revalidate',
  )
  assertEquals(res.headers.get('server-timing')!.includes('site_old'), false)
})

test("the apex's static pages and the guide's come from Site", async () => {
  for (let path of ['/pricing', '/terms', '/docs', '/docs/querying']) {
    let f = front(() =>
      new Response(path, { headers: { 'cf-cache-status': 'HIT' } })
    )
    let res = await f.go(`https://yaks.app${path}?utm_source=x`)
    assertEquals(await res.text(), path)
    assertEquals(f.asked, [`https://site.invalid/yaks.app${path}?g=2`])
    assertEquals(f.forwarded.length, 0)
  }
})

test('a signed-out Manage read redirects at the edge with its return URL', async () => {
  let f = front(() => page())
  let url = 'https://yaks.app/manage/ada/connections?detail=a%2Fb'
  for (let method of ['GET', 'HEAD']) {
    let res = await f.go(url, { method })
    assertEquals(res.status, 303)
    assertEquals(
      new URL(res.headers.get('location')!).searchParams.get('return'),
      url,
    )
    assertEquals(res.headers.get('cache-control'), 'private, no-store')
  }
  for (
    let [name, value] of [
      [
        'cookie',
        `__Host-yak_session=${body({ person: 'p', via: 'v', exp: days(89) })}`,
      ],
      ['cookie', 'yak_session=expired'],
      ['authorization', 'Bearer grant'],
      ['upgrade', 'websocket'],
    ]
  ) {
    await f.go(url, { headers: { [name]: value } })
  }
  await f.go(url, { method: 'POST' })
  await f.go('https://yaks.app/manage/updates')
  await f.go('https://yaks.app/manage/ada/no/such/page')
  assertEquals(f.forwarded.length, 7)
  assertEquals(f.asked, [])
})

test('only a signed-out Dashboard read without a version override redirects at the edge', async () => {
  let f = front(() => page())
  let url = 'https://yaks.app/ada?utm_source=search'
  for (let method of ['GET', 'HEAD']) {
    let res = await f.go(url, { method })
    assertEquals(res.status, 303)
    assertEquals(
      new URL(res.headers.get('location')!).searchParams.get('return'),
      url,
    )
    assertStringIncludes(res.headers.get('set-cookie')!, 'yak_came=')
  }
  assertEquals(f.forwarded.length, 0)
  let version = crypto.randomUUID()
  for (
    let headers of [
      { cookie: 'yak_session=expired' },
      { [DASHBOARD_WARM_VERSION]: version },
      { 'Cloudflare-Workers-Version-Overrides': `yak="${version}"` },
    ]
  ) {
    await f.go(url, {
      method: 'HEAD',
      headers: new Headers(headers as Record<string, string>),
    })
  }
  assertEquals(f.forwarded.length, 3)
  assertEquals(f.asked, [])
})

test('the edge flushes the compressed Dashboard before its remaining panels arrive', async () => {
  let rest = Promise.withResolvers<void>()
  let opening = '<main>Open an app</main>'.repeat(1000)
  let closing = '<aside>Recent work</aside>'
  let write = new TextEncoder()
  let f = front(() => page(), () =>
    new Response(
      new ReadableStream({
        async start(body) {
          body.enqueue(write.encode(opening))
          await rest.promise
          body.enqueue(write.encode(closing))
          body.close()
        },
      }),
      {
        headers: {
          'content-type': 'text/html',
          'cache-control': 'private, no-store, no-transform',
          'server-timing': 'dashboard_version;desc="test"',
        },
      },
    ))
  let url = 'https://yaks.app/ada'
  let response = await f.go(url, {
    headers: { cookie: 'yak_session=signed', 'accept-encoding': 'gzip' },
  })
  assertEquals(response.headers.get('content-encoding'), 'gzip')
  assertStringIncludes(response.headers.get('vary')!, 'Accept-Encoding')
  let reader = response.body!.pipeThrough(new DecompressionStream('gzip'))
    .getReader()
  let decode = new TextDecoder()
  let first = async () => {
    let drawn = ''
    while (drawn.length < opening.length) {
      let part = await reader.read()
      assert(!part.done)
      drawn += decode.decode(part.value, { stream: true })
    }
    return drawn
  }
  try {
    assertEquals(await within(first(), 2000), opening)
  } finally {
    rest.resolve()
  }
  let last = ''
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    last += decode.decode(part.value, { stream: true })
  }
  assertEquals(last + decode.decode(), closing)
  let identity = await f.go(url, {
    headers: {
      cookie: 'yak_session=signed',
      'accept-encoding': 'gzip;q=0, *;q=1',
    },
  })
  assertEquals(identity.headers.get('content-encoding'), null)
  assertEquals(await identity.text(), opening + closing)
})

test("a stranger's sign-in card comes from Site and keeps the ad's arrival", async () => {
  let f = front(() =>
    new Response('card', {
      headers: { 'content-type': 'text/html', 'cf-cache-status': 'HIT' },
    })
  )
  let res = await f.go('https://yaks.app/login?utm_source=meta&fbclid=Ab1', {
    headers: {
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
    },
  })
  assertEquals(await res.text(), 'card')
  assertEquals(f.asked, ['https://site.invalid/yaks.app/login?g=2'])
  assertEquals(f.forwarded.length, 0)
  assertStringIncludes(
    res.headers.get('set-cookie')!,
    'yak_came=utm_source=meta',
  )
  assertEquals(f.told.map((c) => c.url), ['https://yaks.app/login'])
})

test("a listing an ad's click opened keeps its arrival and hands the kernel the view", async () => {
  let home = () =>
    new Response('home', { headers: { 'content-type': 'text/html' } })
  let f = front(home)
  let ua = {
    'user-agent':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  }
  let res = await f.go('https://yaks.app/?fbclid=Ab1&utm_source=meta', {
    headers: ua,
  })
  assertEquals(await res.text(), 'home')
  assertStringIncludes(res.headers.get('set-cookie')!, 'yak_came=fbclid=Ab1')
  assertEquals(f.told.map((c) => [c.told, c.url]), [[
    'view',
    'https://yaks.app/',
  ]])
  assertEquals(f.retained.length, 1)
  // A visit no ad sent keeps only the home page it opened, and tells nobody;
  // the steps that follow count under that page (arrival.ts).
  let plain = front(home)
  let church = await plain.go('https://yaks.app/churches', { headers: ua })
  let cookie = church.headers.get('set-cookie')!
  assertStringIncludes(cookie, 'yak_came=at=')
  assertStringIncludes(cookie, '&page=church;')
  assertEquals(plain.told, [])
  // Coming back to the page it keeps keeps nothing new.
  let again = await plain.go('https://yaks.app/churches', {
    headers: { ...ua, cookie: cookie.split(';')[0] },
  })
  assertEquals(again.headers.get('set-cookie'), null)
})

// The home app's pages are the same for everyone: a person who may write
// them is drawn the pencil by the page's sign-in check (@yaks/gallery/public-site `pencil`).
test("the home app's pages at the apex answer a browser and a person from the edge", async () => {
  let browser = `yak_session=${body({ via: 'v', exp: days(80) })}`
  let person = `yak_session=${
    body({ person: 'p', space: null, via: 'v', exp: days(80) })
  }`
  let answered = async (path: string, cookie: string) =>
    await (await front(() => page()).go(`https://yaks.app${path}`, {
      headers: { cookie },
    })).text()
  assertEquals(
    await Promise.all(
      [['/', browser], ['/', person], ['/pricing', person], ['/games', person]]
        .map(([path, cookie]) => answered(path, cookie)),
    ),
    Array(4).fill('<body>kept</body>'),
  )
})

test('a cookie that owes something from the kernel routes there', () => {
  let asked = (cookie?: string) =>
    settled(
      new Request(at, cookie ? { headers: { cookie } } : {}),
    )
  assertEquals(asked(), true)
  assertEquals(asked(`other=1`), true)
  let session = (claims: unknown) => `yak_session=${body(claims)}`
  assertEquals(asked(session({ via: 'v', exp: days(80) })), true)
  assertEquals(
    asked(session({ person: 'p', space: null, via: 'v', exp: days(80) })),
    true,
  )
  // Past half its life, a session with no browser in it, and what isn't ours.
  assertEquals(asked(session({ via: 'v', exp: days(10) })), false)
  assertEquals(asked(session({ person: 'p', exp: days(80) })), false)
  assertEquals(asked('yak_session=!!!'), false)
})

test("a signed-in visitor's space index goes through the kernel's access check", async () => {
  let token = (person: string) => body({ person, via: 'v', exp: days(80) })
  let [outsider, member] = [token('p'), token('m')]
  let f = front(() =>
    page({ [SEEN]: JSON.stringify({ space: 'ada', stranger: true }) })
  )
  let home = 'https://ada.yaks.app/'
  let as = async (cookie?: string) =>
    await (await f.go(home, cookie ? { headers: { cookie } } : {})).text()
  let browser = `yak_session=${body({ via: 'v', exp: days(80) })}`
  assertEquals(
    [
      await as(),
      await as(browser),
      await as(`yak_session=${outsider}`),
      await as(`yak_session=${member}`),
      await as(),
    ],
    [
      '<body>kept</body>',
      '<body>kept</body>',
      'kernel',
      'kernel',
      '<body>kept</body>',
    ],
  )
  assertEquals([...new Set(f.asked)], [pageAt('ada.yaks.app', '/', null)])
  assertEquals([f.forwarded.length, f.used], [2, []])
})

test("an app the kernel says is never kept isn't asked about again", async () => {
  let f = front(() => {
    throw new Error('Site was asked')
  })
  let env = f.env
  env.KERNEL = {
    fetch: (() =>
      Promise.resolve(
        new Response('private', { headers: { 'x-yak-unkept': '/cookbook/' } }),
      )) as never,
  }
  env.SITE = {
    fetch: ((req: Request) => {
      f.asked.push(req.url)
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as never,
  }
  let first = await f.go('https://ada.yaks.app/cookbook/a')
  assertEquals(first.headers.get('x-yak-unkept'), null)
  assertEquals(f.asked.length, 1)
  await f.go('https://ada.yaks.app/cookbook/b')
  assertEquals(f.asked.length, 1)
})

test('the public deployment response names its stateless kernel and front without asking Site or a store', async () => {
  let f = front(
    () => {
      throw Error('deployment observations must bypass Site')
    },
    () =>
      routes({ name: 'kernel', version: { id: 'kernel-v2' } })[0].handle(
        new Request(`https://yaks.app${VERSION}`),
      ),
  )
  f.env.CF_VERSION_METADATA = { id: 'front-v3' }
  let res = await f.go(`https://yaks.app${VERSION}`)
  assertEquals(await res.json(), { kernel: 'kernel-v2' })
  assertEquals(res.headers.get(FRONT_VERSION), 'front-v3')
  assertEquals(res.headers.get('cache-control'), 'no-store')
  assertEquals([f.asked, f.used, f.warmed], [[], [], []])
})

test('an unanswered MCP read reaches a fresh kernel hop before its caller gives up', async () => {
  let time = clock(), lost = Promise.withResolvers<Response>(), calls = 0
  let f = front(
    () => page(),
    () => ++calls == 1 ? lost.promise : new Response(null, { status: 401 }),
  )
  f.env.CLOCK = time
  let result = f.go('https://yaks.app/mcp')
  await time.advance(5000)
  await time.advance(0)
  assertEquals(calls, 2)
  assertEquals((await result).status, 401)
  assertEquals(f.errors, [])
  lost.reject(new DOMException('aborted', 'AbortError'))
})

test('a stalled Query worker hands the original read and remaining time to the gateway', async () => {
  let time = clock(), lost = Promise.withResolvers<Response>()
  let asked: Request[] = []
  let f = front(
    () => {
      throw Error('a private query reached Site')
    },
    () =>
      new Response('[{"doc":{"title":"private"}}]', {
        headers: { 'cache-control': 'private, no-store' },
      }),
  )
  f.env.CLOCK = time
  f.env.QUERY = {
    fetch: (req: Request) => (asked.push(req), lost.promise),
  }
  let url = 'https://ada.yaks.app/cookbook/api/query?.doc'
  let auth = { authorization: 'Bearer private', cookie: 'yak_session=signed' }
  let result = f.go(url, { headers: auth })
  await time.advance(1_000)
  assertEquals([asked.length, f.forwarded.length], [1, 0])
  await time.advance(1_000)
  assertEquals(f.forwarded.length, 1)
  let answer = await result
  assertEquals(await answer.json(), [{ doc: { title: 'private' } }])
  assertEquals(answer.headers.get('cache-control'), 'private, no-store')
  assertEquals(asked[0].signal.aborted, true)
  assertEquals(f.forwarded[0].url, url)
  assertEquals([...f.forwarded[0].headers], [
    ...new Headers({ ...auth, [TIME_LEFT]: '53000' }),
  ])
  assertEquals(asked[0].headers.get(TIME_LEFT), '55000')
  lost.resolve(new Response('late'))
  await time.advance(0)
  assertEquals(f.errors, [])
})

let connections = 'https://yaks.app/manage/yak/connections'
let signedIn = { headers: { cookie: 'yak_session=' + body({ person: 'me' }) } }

test('a stalled Connections open can use a fresh kernel answer within its picture budget', async () => {
  let time = clock(), first = Promise.withResolvers<Response>()
  let calls = 0
  let f = front(
    () => page(),
    () =>
      ++calls == 1 ? first.promise : new Response('live Connections', {
        headers: { 'server-timing': 'gateway;dur=236' },
      }),
  )
  f.env.CLOCK = time
  let result = f.go(connections, signedIn)
  await time.advance(400)
  assertEquals(f.forwarded.length, 1)
  await time.advance(600)
  await time.advance(0)
  assertEquals(f.forwarded.length, 2)
  let answer = await result
  assertEquals(await answer.text(), 'live Connections')
  assertStringIncludes(answer.headers.get('server-timing')!, 'gateway;dur=236')
  assertStringIncludes(answer.headers.get('server-timing')!, 'front;dur=')
  assertEquals(f.forwarded.map((r) => r.signal.aborted), [true, false])
  let discarded = false
  first.resolve(
    new Response(
      new ReadableStream({
        cancel: () => void (discarded = true),
      }),
    ),
  )
  await time.advance(0)
  assertEquals(discarded, true)
})

test('a Connections read can still use its original answer once a second hop starts', async () => {
  let time = clock()
  let first = Promise.withResolvers<Response>()
  let second = Promise.withResolvers<Response>()
  let calls = 0
  let f = front(
    () => page(),
    () => ++calls == 1 ? first.promise : second.promise,
  )
  f.env.CLOCK = time
  let result = f.go('https://yaks.app/manage/connections?space=yak', signedIn)
  await time.advance(1000)
  await time.advance(0)
  assertEquals(f.forwarded.map((r) => r.signal.aborted), [false, false])
  first.resolve(
    new Response(null, {
      status: 301,
      headers: { location: connections },
    }),
  )
  let response = await result
  assertEquals([response.status, response.headers.get('location')], [
    301,
    connections,
  ])
  assertEquals(f.forwarded.map((r) => r.signal.aborted), [false, true])
  second.resolve(new Response(null))
})

test('a release file whose kernel hop stalls is asked for again at half a second', async () => {
  let time = clock(), first = Promise.withResolvers<Response>()
  let calls = 0
  let f = front(
    () => page(),
    () => ++calls == 1 ? first.promise : new Response('module'),
  )
  f.env.CLOCK = time
  let result = f.go('https://yaks.app/_yak/_page-client.60932f6dac.js')
  await time.advance(499)
  assertEquals(f.forwarded.length, 1)
  await time.advance(1)
  await time.advance(0)
  assertEquals(f.forwarded.length, 2)
  assertEquals(await (await result).text(), 'module')
  assertEquals(f.forwarded.map((r) => r.signal.aborted), [true, false])
  first.resolve(new Response(null))
})

test('the front keeps a kernel read that recovers after the normal page wait', async () => {
  for (let race of [false, true]) {
    let time = clock()
    let first = Promise.withResolvers<Response>()
    let retry = new Response('second kernel hop')
    let calls = 0
    let f = front(
      () => new Response(null, { status: 404 }),
      () => ++calls == 1 ? first.promise : retry,
    )
    f.env.CLOCK = time
    if (race) f.env.PUBLIC_SITE = f.env.SITE
    let result = race
      ? f.go(at)
      : f.go('https://their-domain.com/env-config.js', {
        headers: { 'Cloudflare-Workers-Version-Overrides': '{}' },
      })
    await time.advance(22_000)
    first.resolve(new Response('recovered on the first kernel hop'))
    assertEquals(
      await (await result).text(),
      'recovered on the first kernel hop',
    )
    assertEquals(f.forwarded.map((r) => r.signal.aborted), [false])
    assertEquals(f.forwarded[0].headers.has(FRONT_VIEW), race)
  }
})

test('a failed immutable module can be read from the release archive', async () => {
  let address = 'https://yaks.app/_yak/_friends.2cbf9b4156.js'
  let f = front(() => page(), () => new Response(null, { status: 500 }))
  let archived: Request[] = []
  f.env.RELEASE_ASSETS = {
    fetch: (req) => {
      archived.push(req)
      return Promise.resolve(new Response('archived module'))
    },
  }
  let res = await f.go(address)
  assertEquals([res.status, await res.text()], [200, 'archived module'])
  assertEquals(archived.map(({ url, method }) => [url, method]), [
    [address, 'GET'],
  ])
  assertEquals(f.forwarded.length, 1)
})

test('only a failed platform module uses the release archive', async () => {
  let status = 200
  let f = front(
    () => new Response(null, { status: 204 }),
    () => new Response('origin', { status }),
  )
  let archived: string[] = []
  f.env.RELEASE_ASSETS = {
    fetch: (req) => {
      archived.push(req.url)
      return Promise.resolve(new Response(null, { status: 404 }))
    },
  }
  let path = '/_yak/_friends.2cbf9b4156.js'
  let address = 'https://yaks.app' + path
  assertEquals(await (await f.go(address)).text(), 'origin')
  status = 500
  let foreign = await f.go('https://ada.yaks.app' + path)
  assertEquals([foreign.status, await foreign.text()], [500, 'origin'])
  let res = await f.go(address)
  assertEquals([res.status, await res.text()], [500, 'origin'])
  assertEquals(archived, [address])
})

test('a Connections save stays on its original kernel request', async () => {
  let time = clock(), saved = Promise.withResolvers<Response>()
  let f = front(() => page(), () => saved.promise)
  f.env.CLOCK = time
  let result = f.go(connections, { ...signedIn, method: 'POST', body: 'save' })
  await time.advance(5000)
  assertEquals(f.forwarded.length, 1)
  assertEquals(await f.forwarded[0].text(), 'save')
  saved.resolve(new Response(null, { status: 303 }))
  assertEquals((await result).status, 303)
})

test('the front keeps one kernel hop while an app page reaches its deadline', async () => {
  let time = clock(), answer = Promise.withResolvers<Response>()
  let entered = Promise.withResolvers<void>()
  let f = front(() => new Response(null, { status: 204 }), () => {
    entered.resolve()
    return answer.promise
  })
  f.env.CLOCK = time
  let result = f.go('https://ada.yaks.app/recipes/slow')
  await entered.promise
  await time.advance(10_000)
  answer.resolve(
    new Response('The app worker did not answer.', { status: 504 }),
  )
  assertEquals((await result).status, 504)
  assertEquals(f.forwarded.length, 1)
})

test("a platform page's redirect the server spends past its budget is filed by its page, and an app's is not", async () => {
  let filed = async (
    ms: number,
    status = 303,
    at = 'https://yaks.app/login?return=x',
    method = 'GET',
  ) => {
    let time = clock(), answer = Promise.withResolvers<Response>()
    let f = front(() => page(), () => answer.promise)
    f.env.CLOCK = time
    let result = f.go(at, { ...signedIn, method })
    await time.advance(ms)
    answer.resolve(new Response(null, { status, headers: { location: '/' } }))
    assertEquals((await result).status, status)
    await Promise.all(f.retained)
    return f.errors.map((rows) => {
      let [{ error }] = rows as { error: { level: string; fault: string } }[]
      return [error.level, error.fault]
    })
  }
  assertEquals(await filed(900), [])
  assertEquals(await filed(1500), [['warning', 'slow redirect|login']])
  assertEquals(await filed(2500, 302), [['error', 'slow redirect|login']])
  assertEquals(await filed(2500, 200), [])
  assertEquals(await filed(2500, 307, 'https://ada.yaks.app/recipes/a.png'), [])
  // A press's 303 answers its write, held to a save's budget.
  assertEquals(await filed(2634, 303, connections, 'POST'), [])
  assertEquals(await filed(3500, 303, connections, 'POST'), [
    ['warning', 'slow redirect|connections'],
  ])
  // A service's return is a GET that saves what it brought before its 303.
  for (
    let [path, kind] of [
      ['/connections/callback?requestToken=x', 'other'],
      ['/selling/callback?code=x', 'other'],
      ['/login/google/callback?code=x', 'login'],
    ]
  ) {
    let at = `https://yaks.app${path}`
    assertEquals(await filed(2932, 303, at), [])
    assertEquals(await filed(3500, 303, at), [
      ['warning', `slow redirect|${kind}`],
    ])
  }
})
