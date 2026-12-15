import { type Clock, clock, equal, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  type FetchLike,
  FILES,
  type Keeping,
  keeping,
  PAGES,
  type Route,
  routes,
  type Scope,
} from './worker.ts'
import {
  BUILD_HEADER,
  CLASSES,
  FRESH,
  FRESH_URL,
  HELD_FILE,
  KEPT,
  SCROLL,
  SHELL,
} from './picture.ts'

// The address a request names, a Request or a string.
let key = (r: RequestInfo | URL) =>
  typeof r == 'object' && 'url' in r ? r.url : String(r)

// A site's worker over caches held in memory, and a network that answers
// each address with what `site` says of it now: a page, or an answer of its
// own. `more` is what else the site keeps by; `waits` holds the caches'
// opens, writes and reads until each promise it gives settles.
let worker = (
  files = 2,
  more: Partial<Keeping> = {},
  waits: {
    open?: () => Promise<void>
    put?: (name: string) => Promise<void>
    match?: (name: string) => Promise<void>
  } = {},
  time?: Clock,
) => {
  let stores = new Map<string, Map<string, Response>>()
  let cache = (name: string): Cache => {
    let held = stores.get(name) ?? new Map<string, Response>()
    stores.set(name, held)
    return {
      match: async (r: RequestInfo | URL) => {
        await waits.match?.(name)
        return held.get(key(r))?.clone()
      },
      put: async (r: RequestInfo | URL, res: Response) => {
        await waits.put?.(name)
        held.set(key(r), new Response(await res.arrayBuffer(), res))
      },
      delete: (r: RequestInfo | URL) => Promise.resolve(held.delete(key(r))),
      keys: () =>
        Promise.resolve([...held.keys()].map((url) => new Request(url))),
    } as unknown as Cache
  }
  let caches = {
    open: async (name: string) => {
      await waits.open?.()
      return cache(name)
    },
    delete: (name: string) => Promise.resolve(stores.delete(name)),
  } as unknown as CacheStorage
  let site = new Map<
    string,
    string | ((req: RequestInfo | URL, init?: RequestInit) => Promise<Response>)
  >()
  let navigator = { onLine: true }
  let asked: string[] = []
  let hear = new Map<string, (e: unknown) => void>()
  let databases = ['yaks-page:ada', 'yaks', 'yaks-page:bo']
  let scope: Scope = {
    caches,
    indexedDB: {
      databases: () =>
        Promise.resolve(databases.map((name) => ({ name, version: 1 }))),
      deleteDatabase: (name: string) => {
        databases = databases.filter((n) => n != name)
        return {} as IDBOpenDBRequest
      },
    },
    location: { origin: 'https://yaks.app' },
    navigator,
    clients: { claim: () => Promise.resolve() },
    fetch: (r: RequestInfo | URL, init?: RequestInit) => {
      let url = key(r)
      asked.push(new URL(url).pathname)
      let body = site.get(new URL(url).pathname)
      if (typeof body == 'function') return body(r, init)
      return Promise.resolve(
        body == null ? new Response('gone', { status: 404 }) : new Response(
          body,
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
      )
    },
    addEventListener: (type: string, fn: (e: never) => void) =>
      hear.set(type, fn as (e: unknown) => void),
  }
  keeping(scope, {
    forget: ['/logout'],
    named: '/_yak/',
    files,
    databases: 'yaks-page:',
    opens: (p) => (p as { url?: string }).url,
    shelled: (url) => new URL(url).pathname.startsWith('/manage'),
    ...more,
  }, time)
  let waiting: Promise<unknown>[] = []
  let settled = async () => {
    while (waiting.length) await waiting.shift()
  }
  let respond = (
    path: string,
    o: {
      mode?: RequestMode
      destination?: RequestDestination
      method?: string
      fresh?: boolean
      headers?: Record<string, string>
      preloadResponse?: Promise<Response | undefined>
    } = {},
  ) => {
    let answer: Promise<Response> | undefined
    let request = {
      url: 'https://yaks.app' + path,
      mode: o.mode ?? 'cors',
      destination: o.destination ?? (o.mode == 'navigate' ? 'document' : ''),
      method: o.method ?? 'GET',
      headers: new Headers({
        ...o.fresh ? { [FRESH]: '1' } : {},
        ...o.headers,
      }),
    } as Request
    let e: FetchLike = {
      request,
      preloadResponse: o.preloadResponse,
      respondWith: (r) => void (answer = r),
      waitUntil: (p) => void waiting.push(p),
    }
    hear.get('fetch')!(e)
    return answer
  }
  // What the worker answers a request with: its body, or null where it
  // leaves the request to the network.
  let ask = async (...args: Parameters<typeof respond>) =>
    (await respond(...args))?.text() ?? null
  let open = (path: string) => ask(path, { mode: 'navigate' })
  // Installs the worker in a browser that routes requests as `addRoutes`
  // does, and says whether the install held.
  let install = async (addRoutes?: (routes: Route[]) => Promise<void>) => {
    let held: Promise<unknown>[] = []
    hear.get('install')!({
      addRoutes,
      waitUntil: (p: Promise<unknown>) => held.push(p),
    })
    return await Promise.all(held).then(() => true, () => false)
  }
  let activate = async () => {
    hear.get('activate')!({
      waitUntil: (p: Promise<unknown>) => void waiting.push(p),
    })
    await settled()
  }
  let leave = async (
    path: string,
    html: string,
    since = Date.now(),
    shell?: string,
    build?: string,
  ) => {
    hear.get('message')!({
      data: {
        keep: 'https://yaks.app' + path,
        html,
        shell,
        build,
        at: 1,
        since,
      },
      waitUntil: (p: Promise<unknown>) => void waiting.push(p),
    })
    await settled()
  }
  // What a picture that could not be replaced tells its worker.
  let failed = (path: string) => {
    let heard: unknown[] = []
    hear.get('message')!({
      data: { network: 'https://yaks.app' + path },
      ports: [{ postMessage: (m: unknown) => heard.push(m) }],
      waitUntil: (p: Promise<unknown>) => void waiting.push(p),
    })
    return heard
  }
  // What a bootstrap that asked the network itself tells its worker.
  let told = async (data: unknown) => {
    hear.get('message')!({
      data,
      waitUntil: (p: Promise<unknown>) => void waiting.push(p),
    })
    await settled()
  }
  let push = async (pushed: unknown) => {
    hear.get('push')!({
      data: { json: () => pushed },
      waitUntil: (p: Promise<unknown>) => void waiting.push(p),
    })
    await settled()
  }
  return {
    scope,
    install,
    activate,
    settled,
    site,
    navigator,
    asked,
    respond,
    ask,
    open,
    leave,
    failed,
    told,
    push,
    stores,
    databases: () => databases,
  }
}

let page = (said: string) =>
  `<!doctype html><html><head><script type="module" src="/_yak/a.js"></script></head><body><p>${said}</p></body></html>`

// A page from the network, as the build `build` drew it.
let built = (said: string, build: string) =>
  new Response(page(said), {
    headers: { 'content-type': 'text/html', [BUILD_HEADER]: build },
  })

test("a picture draws without waiting on its build, and a new build's page drops every picture another drew", async () => {
  let w = worker()
  let path = '/manage/checks/connections'
  await w.leave(path, page('as last seen'), Date.now(), page('frame'), 'v1')
  await w.leave('/checks', page('checks'), Date.now(), undefined, 'v1')
  await (await w.scope.caches.open(PAGES)).put(
    'https://yaks.app/old',
    new Response(page('unversioned'), { headers: { 'x-yak-picture': '1' } }),
  )
  let network = Promise.withResolvers<Response>()
  w.site.set(path, () => network.promise)
  equal((await w.open(path))?.includes('as last seen'), true)
  network.resolve(built('now', 'v2'))
  equal(await w.ask(path, { fresh: true }), page('now'))
  await w.settled()
  for (let address of [path, '/checks', '/old', '/manage/checks/apps']) {
    w.site.set(address, page(address))
    equal(await w.open(address), page(address))
  }
  await w.settled()
  await w.leave(path, page('an old tab'), Date.now(), undefined, 'v1')
  equal(await w.open(path), page(path))
  await w.leave(path, page('this build'), Date.now(), undefined, 'v2')
  equal((await w.open(path))?.includes('this build'), true)
})

test('a picture opened without the worker teaches it the build its bootstrap got, through the worker or past it', async () => {
  for (
    let teach of [
      async (w: ReturnType<typeof worker>) => {
        w.site.set('/checks', () => Promise.resolve(built('now', 'v2')))
        equal(await w.ask('/checks', { fresh: true }), page('now'))
        await w.settled()
      },
      (w: ReturnType<typeof worker>) => w.told({ built: 'v2' }),
    ]
  ) {
    let w = worker()
    await w.leave('/checks', page('as last seen'), Date.now(), undefined, 'v1')
    await teach(w)
    w.site.set('/checks', page('network'))
    equal(await w.open('/checks'), page('network'))
  }
})

test('a page left is drawn again at once as a kept picture, and its bootstrap gets the page as it is now', async () => {
  let w = worker()
  w.site.set('/checks', page('now'))
  assertEquals(await w.open('/checks'), page('now'))
  await w.leave('/checks', page('as last seen'))
  w.asked.length = 0
  let said: Headers[] = []
  w.site.set('/checks', (_, init) => {
    said.push(new Headers(init?.headers))
    return Promise.resolve(new Response(page('now')))
  })
  let drawn = (await w.open('/checks'))!
  assertEquals(drawn.includes('as last seen'), true)
  assertEquals(drawn.includes(`${KEPT}="1"`), true)
  assertEquals(drawn.includes('<script type="module"'), false)
  // The network was asked once, as the picture was drawn, the way the
  // bootstrap asks, and the bootstrap takes that answer instead of asking
  // again.
  assertEquals(w.asked, ['/checks'])
  assertEquals(said.map((h) => h.get(FRESH)), ['1'])
  assertEquals(await w.ask('/checks', { fresh: true }), page('now'))
  assertEquals(w.asked, ['/checks'])
})

test('an embedded navigation stays with the browser even when the address has a kept page', async () => {
  let w = worker()
  let path = '/manage/checks'
  await w.leave(path, page('last seen'))
  w.site.set(path, page('current'))
  for (let destination of ['iframe', 'frame'] as const) {
    equal(await w.ask(path, { mode: 'navigate', destination }), null)
  }
  equal(w.asked, [])
  equal((await w.open(path))?.includes('last seen'), true)
  await w.settled()
})

test('a stalled picture cache cannot hold the cold document or cause a second fetch', async () => {
  let time = clock()
  for (let during of ['open', 'match']) {
    let stalled = Promise.withResolvers<void>()
    let hold = false
    let waiting = () => hold ? stalled.promise : Promise.resolve()
    let w = worker(
      2,
      {},
      during == 'open' ? { open: waiting } : { match: waiting },
      time,
    )
    let path = '/checks'
    if (during == 'match') await w.leave(path, page('last seen'))
    hold = true
    let modes: (RequestMode | false)[] = []
    w.site.set(path, (req) => {
      modes.push(typeof req == 'object' && 'mode' in req && req.mode)
      return Promise.resolve(new Response(page('current')))
    })
    let opened = w.open(path)
    try {
      await time.advance(249)
      equal(w.asked, [])
      await time.advance(1)
      await time.advance(0)
      equal(w.asked, [path])
      equal(await opened, page('current'))
    } finally {
      hold = false
      stalled.resolve()
      await opened
      await w.settled()
      await time.advance(0)
    }
    equal(modes, ['navigate'])
    equal(w.asked, [path])
  }
})

test('a shelled page with no picture in time opens at once as the generic shell, which takes the page the worker asked for', async () => {
  let time = clock()
  let stalled = Promise.withResolvers<void>()
  let w = worker(2, { genericShell: page('opening the site') }, {
    open: () => stalled.promise,
  }, time)
  w.site.set('/manage/updates', page('the updates'))
  w.site.set('/pricing', page('prices'))
  let opened = w.open('/manage/updates')
  let elsewhere = w.open('/pricing')
  await time.advance(250)
  let drawn = (await opened)!
  equal([drawn.includes('opening the site'), drawn.includes(SHELL)], [
    true,
    true,
  ])
  equal(await w.ask('/manage/updates', { fresh: true }), page('the updates'))
  // Only where the shell stands for the page, and only online.
  equal(await elsewhere, page('prices'))
  w.navigator.onLine = false
  let offline = w.open('/manage/updates')
  stalled.resolve()
  equal(await offline, page('the updates'))
  equal(w.asked, ['/manage/updates', '/pricing', '/manage/updates'])
  await w.settled()
})

test('an offline open still uses its picture when Cache Storage is slow', async () => {
  let time = clock()
  let stalled = Promise.withResolvers<void>()
  let hold = false
  let w = worker(2, {}, {
    open: () => hold ? stalled.promise : Promise.resolve(),
  }, time)
  let path = '/checks'
  await w.leave(path, page('last seen'))
  w.navigator.onLine = false
  hold = true
  let opened = w.open(path)
  try {
    await time.advance(10_000)
    equal(w.asked, [])
    equal(time.pending(), 0)
  } finally {
    stalled.resolve()
    await w.settled()
  }
  equal((await opened)?.includes('last seen'), true)
})

test('a kept picture draws while its fresh request is pending and takes its answer once', async () => {
  let time = clock()
  let w = worker(2, {}, {}, time)
  let enabled = true
  w.scope.registration = {
    navigationPreload: {
      enable: () => Promise.resolve(),
      disable: () => {
        enabled = false
        return Promise.resolve()
      },
    },
  }
  await w.activate()
  equal(enabled, false)
  await w.leave('/checks', page('as last seen'))
  let network = Promise.withResolvers<Response>()
  w.site.set('/checks', () => network.promise)
  let drawn = await w.open('/checks')
  equal(drawn?.includes('as last seen'), true)
  equal(time.pending(), 0)
  let fresh = w.ask('/checks', { fresh: true })
  network.resolve(new Response(page('fresh')))
  equal(await fresh, page('fresh'))
  await w.settled()
  equal(w.asked, ['/checks'])
})

test('a kept page and shell still draw when their release sheet leaves the file cache', async () => {
  let w = worker()
  let html = page('last seen').replace(
    '<head>',
    '<head><link rel="stylesheet" media="screen" href="/_yak/release.css">' +
      '<link rel="modulepreload" href="/_yak/a.js">',
  )
  w.site.set('/_yak/release.css', 'body{background:url(paper.svg)}')
  await w.leave('/manage/checks', html, Date.now(), html)
  await w.scope.caches.delete(FILES)
  w.site.set('/_yak/release.css', () => new Promise(() => {}))
  w.site.set('/manage/checks', page('fresh'))
  w.site.set('/manage/checks/updates', page('fresh updates'))
  w.asked.length = 0
  for (let url of ['/manage/checks', '/manage/checks/updates']) {
    let drawn = await w.open(url)
    equal(drawn?.includes('last seen'), true)
    equal(
      drawn?.includes(
        '<style media="screen">body{background:url("https://yaks.app/_yak/paper.svg")}</style>',
      ),
      true,
    )
    equal(drawn?.includes('rel="stylesheet"'), false)
    equal(drawn?.includes('rel="modulepreload"'), false)
    await w.ask(url, { fresh: true })
  }
  equal(w.asked, ['/manage/checks', '/manage/checks/updates'])
})

test('a picture saved before its sheets were kept opens from the network', async () => {
  let w = worker()
  await (await w.scope.caches.open(PAGES)).put(
    'https://yaks.app/checks',
    new Response(page('old picture')),
  )
  w.site.set('/checks', page('fresh'))
  equal(await w.open('/checks'), page('fresh'))
})

test('a pushed opening takes the fresh page at its address without the push marker', async () => {
  let address = (url: string) => {
    let at = new URL(url)
    at.searchParams.delete('_yak_open')
    return at.href
  }
  let w = worker(2, { opening: () => '', address })
  let pushed = '/checks?_yak_open=push'
  w.site.set('/checks', () => {
    let response = new Response(page('fresh'))
    Object.defineProperty(response, 'url', {
      value: 'https://yaks.app' + pushed,
    })
    return Promise.resolve(response)
  })
  await w.leave('/checks', page('kept'))
  equal((await w.open(pushed))?.includes(KEPT), true)
  let fresh = await w.respond('/checks', { fresh: true })
  equal(fresh?.headers.get(FRESH_URL), 'https://yaks.app/checks')
  equal(await fresh?.text(), page('fresh'))
  equal(w.asked, ['/checks'])
})

test('a skin change drops the pictures and shell while keeping page data and the current build', async () => {
  let w = worker(2, { shelled: () => true })
  let databases = [...w.databases()]
  w.site.set('/checks', page('now'))
  w.site.set('/other', page('other'))
  await w.told({ built: 'v2' })
  await w.leave('/checks', page('old'), Date.now(), page('old shell'), 'v2')
  await w.told('yak-skin-change')
  equal(w.databases(), databases)
  equal(await w.open('/checks'), page('now'))
  equal(await w.open('/other'), page('other'))
  await w.leave('/checks', page('an old build'), Date.now(), undefined, 'v1')
  equal(await w.open('/checks'), page('now'))
  await w.leave('/checks', page('new look'), Date.now(), undefined, 'v2')
  equal((await w.open('/checks'))?.includes('new look'), true)
})

test('signing out forgets every kept page and page graph, and a page loaded before it keeps nothing after', async () => {
  let w = worker()
  w.site.set('/checks', page('now'))
  let loaded = Date.now() - 1000
  await w.leave('/checks', page('mine'), loaded)
  assertEquals(
    await w.ask('/logout', { mode: 'navigate', method: 'POST' }),
    null,
  )
  await w.settled()
  assertEquals(w.databases(), ['yaks'])
  // The page being left as it signs out sends its snapshot after.
  await w.leave('/checks', page('mine, again'), loaded)
  assertEquals(await w.open('/checks'), page('now'))
  await w.leave('/checks', page('the next person'))
  assertEquals((await w.open('/checks'))!.includes('the next person'), true)
})

test('a file named by its bytes is answered from what was kept, the newest few of them once a page is left', async () => {
  let w = worker(2)
  for (let n of [1, 2, 3]) w.site.set(`/_yak/f${n}.js`, `file ${n}`)
  for (let n of [1, 2, 3]) {
    assertEquals(await w.ask(`/_yak/f${n}.js`), `file ${n}`)
  }
  await w.settled()
  // Counted as a page is left, not as a loading page asks for each.
  await w.leave('/checks', page('seen'))
  w.site.clear()
  w.asked.length = 0
  assertEquals(await w.ask('/_yak/f3.js'), 'file 3')
  assertEquals(await w.ask('/_yak/f2.js'), 'file 2')
  assertEquals(w.asked, [])
  assertEquals([...w.stores.get(FILES)!.keys()].length, 2)
  // Everything else is the network's alone.
  assertEquals(await w.ask('/api/query'), null)
})

test('a cold stylesheet starts streaming while its cache write is pending', async () => {
  let writing = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let w = worker(2, {}, {
    put: () => {
      writing.resolve()
      return release.promise
    },
  })
  let path = '/_yak/pages.css'
  w.site.set(path, 'body{color:red}')
  let answer = w.respond(path)!
  try {
    await writing.promise
    let response = await Promise.race([answer, Promise.resolve(null)])
    assertEquals(await response?.text(), 'body{color:red}')
  } finally {
    release.resolve()
    await answer
    await w.settled()
  }
  w.site.clear()
  assertEquals(await w.ask(path), 'body{color:red}')
})

test('a stylesheet starts its normal fetch without waiting for Cache Storage', async () => {
  let sheet = '/_yak/pages.css'
  let release = Promise.withResolvers<void>()
  let w = worker(2, { fileWait: 60_000 }, {
    match: (name) => name == FILES ? release.promise : Promise.resolve(),
  })
  w.site.set(sheet, 'body{color:red}')
  let response = w.respond(sheet, { destination: 'style' })!
  try {
    equal(w.asked, [sheet])
    equal(await (await response).text(), 'body{color:red}')
  } finally {
    release.resolve()
    await response
    await w.settled()
  }
  equal(
    await (await w.scope.caches.open(FILES)).match('https://yaks.app' + sheet)
      .then((res) => res?.text()),
    'body{color:red}',
  )
})

test('a file a picture holds its page for starts its normal fetch without waiting for Cache Storage', async () => {
  let script = '/_yak/head.js'
  let release = Promise.withResolvers<void>()
  let w = worker(2, { fileWait: 60_000 }, {
    match: (name) => name == FILES ? release.promise : Promise.resolve(),
  })
  w.site.set(script, 'go()')
  let response = w.respond(script, { headers: { [HELD_FILE]: '1' } })!
  try {
    equal(w.asked, [script])
    equal(await (await response).text(), 'go()')
  } finally {
    release.resolve()
    await response
    await w.settled()
  }
})

test('only the actual stylesheet can outrun a kept copy', async () => {
  let sheet = '/_yak/pages.0123456789.css'
  for (
    let fallback of [
      () => Promise.reject(Error('no network')),
      () => Promise.resolve(new Response('not found', { status: 404 })),
      () =>
        Promise.resolve(
          new Response('current sheet', {
            headers: { 'cache-control': 'no-store' },
          }),
        ),
    ]
  ) {
    let release = Promise.withResolvers<void>()
    let w = worker(2, { fileWait: 60_000 }, { match: () => release.promise })
    await (await w.scope.caches.open(FILES)).put(
      'https://yaks.app' + sheet,
      new Response('kept sheet'),
    )
    w.site.set(sheet, fallback)
    let response = w.ask(sheet, { destination: 'style' })
    try {
      equal(w.asked, [sheet])
      release.resolve()
      equal(await response, 'kept sheet')
    } finally {
      release.resolve()
      await response
      await w.settled()
    }
  }
})

test('a stylesheet fallback is still served, but not kept, on a cache miss', async () => {
  let sheet = '/_yak/pages.0123456789.css'
  let w = worker()
  w.site.set(sheet, () =>
    Promise.resolve(
      new Response('current sheet', {
        headers: { 'cache-control': 'no-store' },
      }),
    ))
  equal(await w.ask(sheet, { destination: 'style' }), 'current sheet')
  await w.settled()
  equal(w.stores.get(FILES)?.size, 0)
  equal(w.asked, [sheet])
})

test('a file the browser reads before the kept files open is still kept', async () => {
  let told: string[] = []
  let opening = Promise.withResolvers<void>()
  let w = worker(2, { broke: '/broke', fileWait: 5 }, {
    open: () => opening.promise,
  })
  w.site.set('/broke', (_r, init) => {
    told.push(JSON.parse(String(init?.body)).message)
    return Promise.resolve(new Response(null, { status: 204 }))
  })
  w.site.set('/_yak/talk.js', 'talk')
  assertEquals(await (await w.respond('/_yak/talk.js')!).text(), 'talk')
  opening.resolve()
  await w.settled()
  equal(told, [])
  w.site.clear()
  assertEquals(await w.ask('/_yak/talk.js'), 'talk')
})

test('a file the kept files hold back comes from the network, and the stall is not told', async () => {
  let told: string[] = []
  let stall = Promise.withResolvers<void>()
  let w = worker(2, { broke: '/broke', fileWait: 5 }, {
    match: () => stall.promise,
  })
  w.site.set('/broke', (_r, init) => {
    told.push(JSON.parse(String(init?.body)).message)
    return Promise.resolve(new Response(null, { status: 204 }))
  })
  w.site.set('/_yak/talk.js', 'talk')
  assertEquals(await w.ask('/_yak/talk.js'), 'talk')
  equal(told, [])
  stall.resolve()
  await w.settled()
})

test("a file is kept only as its own bytes, never a redirect's or bytes said not to be kept", async () => {
  let w = worker(4)
  let answered = (body: string, init: ResponseInit, redirected = false) => () =>
    Promise.resolve(
      Object.defineProperty(new Response(body, init), 'redirected', {
        value: redirected,
      }),
    )
  w.site.set('/_yak/own.css', answered('own', {}))
  w.site.set('/_yak/sent.css', answered('source', {}, true))
  w.site.set(
    '/_yak/old.css',
    answered('current', { headers: { 'cache-control': 'no-store' } }),
  )
  for (let name of ['own', 'sent', 'old']) await w.ask(`/_yak/${name}.css`)
  await w.settled()
  assertEquals([...w.stores.get(FILES)!.keys()], [
    'https://yaks.app/_yak/own.css',
  ])
})

test('a kept sheet a picture cannot carry is dropped and read again', async () => {
  let w = worker()
  await (await w.scope.caches.open(FILES)).put(
    'https://yaks.app/_yak/pages.css',
    new Response("@import url('_ui.css');"),
  )
  w.site.set('/_yak/pages.css', 'body{color:red}')
  let html = page('seen').replace(
    '<head>',
    '<head><link rel="stylesheet" href="/_yak/pages.css">',
  )
  await w.leave('/checks', html)
  w.site.set('/checks', () => new Promise(() => {}))
  equal(
    (await w.open('/checks'))?.includes('<style>body{color:red}</style>'),
    true,
  )
})

test('a push keeps the page its notification opens as it is then, to draw at once even offline', async () => {
  let w = worker()
  w.site.set('/checks/c1', (_, init) =>
    Promise.resolve(
      new Response(
        page(
          new Headers(init?.headers).has('purpose') ? 'the reply' : 'loading',
        ),
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      ),
    ))
  await w.push({ url: '/checks/c1?from=3#row-e1', title: 'Hazel replied' })
  await w.push({ close: ['t1'] })
  await w.push({ url: '/gone' })
  w.site.clear()
  let drawn = (await w.open('/checks/c1?from=3'))!
  assertEquals(drawn.includes('the reply'), true)
  assertEquals(drawn.includes(KEPT), true)
  assertEquals(await w.open('/gone'), 'gone')
})

test('a page with no picture of its own opens at once as the shell where the shell stands for it', async () => {
  let w = worker()
  w.site.set('/manage/updates', page('the updates'))
  w.site.set('/pricing', page('prices'))
  await w.leave('/manage/chat', page('the chat'), Date.now(), page(''))
  w.asked.length = 0
  let drawn = (await w.open('/manage/updates'))!
  assertEquals([drawn.includes(SHELL), drawn.includes('the chat')], [
    true,
    false,
  ])
  assertEquals(
    await w.ask('/manage/updates', { fresh: true }),
    page('the updates'),
  )
  assertEquals(w.asked, ['/manage/updates'])
  // Not where the site says the shell does not stand.
  assertEquals(await w.open('/pricing'), page('prices'))
  await w.ask('/logout', { mode: 'navigate', method: 'POST' })
  await w.settled()
  assertEquals(await w.open('/manage/updates'), page('the updates'))
})

test('a picture and its shell restore layout before reading scroll geometry', async () => {
  let w = worker(2, { prepare: 'document.rail = true' })
  let snapshot = page(`<nav ${CLASSES}="rail" ${SCROLL}="end"></nav>`)
  await w.leave('/manage/apps', snapshot, Date.now(), snapshot)
  for (let at of ['/manage/apps', '/manage/people']) {
    let html = (await w.open(at))!.split('<body>')[1]
    let document = { rail: false, querySelectorAll: () => [pane] }
    let pane = {
      getAttribute: () => 'end',
      get scrollHeight(): number {
        return document.rail ? 200 : 100
      },
      scrollTop: 0,
    }
    for (let [, script] of html.matchAll(/<script>(.*?)<\/script>/gs)) {
      new Function('document', 'location', script)(document, { hash: '' })
    }
    equal(pane.scrollTop, 200)
  }
})

test('a picture that could not be replaced opens next from the network, once', async () => {
  let w = worker()
  w.site.set('/checks', page('now'))
  await w.leave('/checks', page('as last seen'))
  assertEquals(w.failed('/checks#row-1'), [true])
  assertEquals(await w.open('/checks'), page('now'))
  assertEquals((await w.open('/checks'))!.includes(KEPT), true)
})

test('a live address draws a generic shell and never retains its contents', async () => {
  let w = worker(2, { shellOnly: { '/admin': page('opening the site') } })
  let old = '/admin/spending?year=2026'
  let pages = await w.scope.caches.open(PAGES)
  await pages.put(
    'https://yaks.app' + old,
    new Response(page('former admin details'), {
      headers: { 'x-yak-picture': '1' },
    }),
  )
  let fresh = Promise.withResolvers<Response>()
  w.site.set('/admin/spending', () => fresh.promise)
  let drawn = await w.open(old)
  equal(drawn?.includes('opening the site'), true)
  equal(drawn?.includes(SHELL), true)
  equal(drawn?.includes('former admin details'), false)
  fresh.resolve(new Response(page('fresh admin details')))
  equal(await w.ask(old, { fresh: true }), page('fresh admin details'))
  equal(w.asked, ['/admin/spending'])

  let added: Route[] = []
  await w.install((entries) => (added.push(...entries), Promise.resolve()))
  equal(added.slice(1, 3), [
    {
      condition: { urlPattern: { pathname: '/admin' } },
      source: 'fetch-event',
    },
    {
      condition: { urlPattern: { pathname: '/admin/*' } },
      source: 'fetch-event',
    },
  ])
  await w.leave(
    '/admin',
    page('private people'),
    Date.now(),
    page('also private'),
  )
  await w.leave('/administer', page('ordinary kept page'))
  await w.activate()
  equal((await pages.keys()).map((entry) => new URL(entry.url).pathname), [
    '/administer',
  ])
})

test('a stopped worker routes its opens to the kept pictures, the paths that forget to itself, and installs where routing is refused or missing', async () => {
  let w = worker(2, { broke: '/api/report' })
  let added: Route[] = []
  equal(await w.install((r) => (added.push(...r), Promise.resolve())), true)
  equal(added, routes(['/logout']))
  w.site.set('/api/report', 'told')
  equal(
    await w.install(() => Promise.reject(new TypeError('no cache source'))),
    true,
  )
  equal(w.asked, ['/api/report'])
  equal(await w.install(), true)
  let network = worker(2, { pictures: false })
  let none: Route[] = []
  await network.install((r) => (none.push(...r), Promise.resolve()))
  equal(none, [])
})

test('opting out of static pictures keeps the bounded navigation lookup and offline pictures', async () => {
  let time = clock()
  let stalled = Promise.withResolvers<void>()
  let hold = false
  let w = worker(2, { staticPictures: false }, {
    match: (name) =>
      hold && name == PAGES ? stalled.promise : Promise.resolve(),
  }, time)
  let added: Route[] = []
  await w.install((r) => (added.push(...r), Promise.resolve()))
  // No browser-side cache route can take the navigation before the fetch
  // handler starts its timer. Same-origin requests can still skip startup.
  equal(added, [
    {
      condition: { urlPattern: { pathname: '/logout' } },
      source: 'fetch-event',
    },
    {
      condition: {
        requestMode: 'same-origin',
        requestMethod: 'GET',
        runningStatus: 'not-running',
      },
      source: 'network',
    },
  ])

  let path = '/checks'
  await w.leave(path, page('last seen'))
  w.site.set(path, page('current'))
  hold = true
  let opened = w.open(path)
  try {
    await time.advance(250)
    equal(await opened, page('current'))
  } finally {
    hold = false
    stalled.resolve()
    await w.settled()
  }
  w.navigator.onLine = false
  equal((await w.open(path))?.includes('last seen'), true)
})

test('a network-only upgrade drops old pictures without reopening any window', async () => {
  let w = worker(2, { pictures: false })
  await (await w.scope.caches.open('yak-pages')).put(
    'https://yaks.app/checks',
    new Response('a picture from the previous release'),
  )
  let reopens: string[] = []
  let clients = {
    claim: () => Promise.resolve(),
    matchAll: () =>
      Promise.resolve([{
        url: 'https://yaks.app/checks',
        navigate: (url: string) => Promise.resolve(reopens.push(url)),
      }]),
  }
  let enabled = false
  w.scope.clients = clients
  w.scope.registration = {
    navigationPreload: {
      enable: () => {
        enabled = true
        return Promise.resolve()
      },
    },
  }
  await w.activate()
  equal(enabled, true)
  equal(await w.ask('/api/apply'), null)
  await w.settled()
  equal(w.stores.has('yak-pages'), false)
  equal(reopens, [])
})

test('activation waits on no cache, which can take seconds to open after a release', async () => {
  for (let more of [{ shellOnly: { '/admin': page('opening') } }, {}]) {
    let w = worker(2, more, { open: () => new Promise(() => {}) })
    // A pending activation leaves this await unresolved, and the test fails.
    await w.activate()
  }
})

test('network-only opens use the browser request, including a slow answer or an offline failure', async () => {
  let w = worker(2, {
    pictures: false,
    failed: ({ state }) => state,
    forget: ['/login'],
  })
  let { promise, resolve } = Promise.withResolvers<Response>()
  let opened = w.ask('/checks', { mode: 'navigate', preloadResponse: promise })
  equal(w.asked, [])
  resolve(new Response('ready'))
  equal(await opened, 'ready')
  equal(
    await w.ask('/login', {
      mode: 'navigate',
      preloadResponse: Promise.resolve(new Response('sign in')),
    }),
    'sign in',
  )
  w.navigator.onLine = false
  equal(
    await w.ask('/checks', {
      mode: 'navigate',
      preloadResponse: Promise.reject(new TypeError('Load failed')),
    }),
    'offline',
  )
  equal(w.asked, [])
  w.site.set('/checks', 'network fallback')
  equal(
    await w.ask('/checks', {
      mode: 'navigate',
      preloadResponse: Promise.resolve(undefined),
    }),
    'network fallback',
  )
  equal(w.asked, ['/checks'])
})

test("an open the network cannot give is answered with the site's page saying why, and a slow one is waited for", async () => {
  let w = worker(2, {
    failed: (why) => `${why.state}: ${why.said}`,
    drew: (html) => html.includes('ours'),
  })
  let answer = (status: number, body: string) => () =>
    Promise.resolve(new Response(body, { status }))
  w.site.set('/fine', 'the page')
  w.site.set('/down', () => Promise.reject(new TypeError('Load failed')))
  w.site.set(
    '/slow',
    () => new Promise((done) => setTimeout(done, 20, new Response('at last'))),
  )
  w.site.set('/broke', answer(502, 'Error 502'))
  w.site.set('/oops', answer(500, 'ours: Something went wrong'))
  w.site.set('/gone', answer(404, 'Not here'))
  equal(await w.open('/fine'), 'the page')
  equal(await w.open('/down'), 'unreachable: TypeError: Load failed')
  equal(await w.open('/slow'), 'at last')
  equal(await w.open('/broke'), 'failed: The server answered 502')
  equal(await w.open('/oops'), 'ours: Something went wrong')
  equal(await w.open('/gone'), 'Not here')
  w.navigator.onLine = false
  equal(await w.open('/down'), 'offline: TypeError: Load failed')
})
