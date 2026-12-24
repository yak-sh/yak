// What a space's Dashboard waits on (T-3990, T-6440): one directory trip
// before the opening panels. Suggestions, Recent work and the Operator's
// activity can come later.
import { test, until } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { connector, fresh, signIn } from './probe.ts'
import {
  chatPath,
  DASHBOARD_WARM_VERSION,
  dashboardPath,
} from '@yaks/platform/routes'
import { checking } from '@yaks/browser/checking'
import { toolkits } from '@yaks/esbuild/plan'
import { NAVIGATE } from '@yaks/ui/navigate'
import { FRESH } from '@yaks/web/picture'
import { WAKE, WARM } from '@yaks/platform/door'
import type { Namespace } from '@yaks/durable-object/door'
import type { Stored } from '@yaks/workerd/cache'
import { system } from '@yaks/fp'
import { parseHTML } from 'linkedom'

// Every call through `ns`, by its path, each let through once `gate` opens.
let watched = (
  ns: Namespace,
  calls: string[],
  gate: (req: Request) => Promise<void>,
) => {
  let get = ns.get.bind(ns)
  ns.get = ((id: Parameters<Namespace['get']>[0]) => {
    let stub = get(id)
    let fetch = stub.fetch.bind(stub)
    return Object.assign(Object.create(stub), {
      fetch: async (req: Request) => {
        calls.push(new URL(req.url).pathname)
        await gate(req)
        return fetch(req)
      },
    })
  }) as Namespace['get']
}

// A colo's cache in memory.
let shelf = (): Stored => {
  let kept = new Map<string, string>()
  return {
    match: (req) =>
      Promise.resolve(
        kept.has(req.url) ? new Response(kept.get(req.url)) : undefined,
      ),
    put: async (req, res) => void kept.set(req.url, await res.text()),
  }
}

let directory: string[] = []
let operator: string[] = []
let held: Promise<void> | undefined
let activityHeld: Promise<void> | undefined
let suggestionsHeld: Promise<void> | undefined
let activityRequested = false
let suggestionsRequested = false
let builderHeld: Promise<void> | undefined
// Moved past the window a page's wake of the Operator lasts (build-door.ts
// `woken`), so the next open is the first in a while.
let skew = 0
let k = await fresh({}, (env) => {
  env.CLOCK = { ...system, now: () => Date.now() + skew }
  watched(env.STORE, directory, (req) => {
    let queries = new URL(req.url).searchParams.getAll('q')
    let offers = suggestionsHeld &&
      queries.some((q) => q.includes('dismissed_suggestions'))
    let work = activityHeld && queries.some((q) => q.includes('.deploy.app.'))
    if (offers) suggestionsRequested = true
    if (work) activityRequested = true
    return Promise.all([
      held,
      offers ? suggestionsHeld : undefined,
      work ? activityHeld : undefined,
    ]).then(() => {})
  })
  watched(env.BUILDER, operator, () => builderHeld ?? Promise.resolve())
  let notes = shelf()
  env.OPERATOR_CACHE = () => Promise.resolve(notes)
})
let them = await signIn(k)
let slug = them.email.split('@')[0]
await connector(k, them.cookie).tool('app_new', {
  space: slug,
  slug: 'notes',
  title: 'Notes',
})
let open = async () => {
  let res = await k.at('yaks.app', dashboardPath(slug), {
    headers: { cookie: them.cookie },
  })
  await res.text()
  return res.status
}

test('a Dashboard opens after one directory trip while suggestions and activity wait', async () => {
  // The first open mints the invite's code in the background (manage.ts
  // `foresee`); the page measured is one opened after it.
  await open()
  await k.settled()
  directory.length = 0
  let activity = Promise.withResolvers<void>()
  let suggestions = Promise.withResolvers<void>()
  activityHeld = activity.promise
  suggestionsHeld = suggestions.promise
  let opening = k.at('yaks.app', dashboardPath(slug), {
    headers: { cookie: them.cookie },
  })
  let response: Response | undefined
  opening.then((res) => response = res)
  let body: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    let res = await until(() => response)
    assertEquals(res.status, 200)
    body = res.body!.getReader()
    let html = new TextDecoder().decode((await body.read()).value)
    let page = parseHTML(html).document
    assertEquals(
      page.querySelector('.Dash_AppName')?.textContent,
      'Notes',
    )
    assert(page.querySelector('.Dash_Ask textarea[name=say]'))
    assertEquals(page.querySelector('.Dash_Suggests'), null)
    await until(() => activityRequested && suggestionsRequested, {
      label: 'the suggestions and activity reads',
    })
    assertEquals(directory[0], '/reads')
  } finally {
    activityHeld = undefined
    suggestionsHeld = undefined
    activity.resolve()
    suggestions.resolve()
    if (body) await body.cancel()
    else await (await opening).body?.cancel()
  }
})

test('attribution tags open the Dashboard without redirecting to chat', async () => {
  let path = dashboardPath(slug)
  let address = new URL(checking(`https://yaks.app${path}`))
  let res = await k.at('yaks.app', path + address.search, {
    redirect: 'manual',
    headers: { cookie: them.cookie },
  })
  let body = await res.text()
  assertEquals(res.status, 200)
  assertEquals(res.headers.get('location'), null)
  assert(parseHTML(body).document.querySelector('.Dash_AskBox'))
  let campaign = await k.at(
    'yaks.app',
    path + '?utm_campaign=dashboard&fbclid=click',
    {
      method: 'HEAD',
      redirect: 'manual',
      headers: { cookie: them.cookie },
    },
  )
  await campaign.body?.cancel()
  assertEquals(campaign.status, 200)
})

test('a platform administrator visiting without a seat sees the Dashboard without its app tiles', async () => {
  let res = await k.at('yaks.app', dashboardPath(slug), {
    headers: { cookie: k.owner.cookie, [NAVIGATE]: '1' },
  })
  assertEquals(res.status, 200)
  let page = parseHTML(await res.text()).document
  assert(page.querySelector('.Dash_Ask textarea[name=say]'))
  assertEquals(page.querySelector('.Dash_AppName'), null)
})

test('the promoted version warms the Dashboard renderer and compiles its toolkit before redirecting to sign-in', async () => {
  let version = crypto.randomUUID()
  let metadata = k.env.CF_VERSION_METADATA
  k.env.CF_VERSION_METADATA = { id: version }
  let { ASSETS: assets, ESBUILD: compiler } = k.env
  let kit = {
    '@yaks/client': {
      files: { 'mod.ts': 'export let query = () => []' },
      dependencies: {},
      version: `warm-${version}`,
    },
  }
  k.env.ASSETS = {
    fetch: (req) => {
      let path = new URL(req.url).pathname
      return path == '/_compiler/packages.json'
        ? Promise.resolve(Response.json(kit))
        : path == '/_compiler/toolkit.json'
        ? Promise.resolve(Response.json(toolkits(kit)))
        : assets.fetch(req)
    },
  }
  let packed: string[] = []
  k.env.ESBUILD = {
    fetch: async (req: Request) => {
      packed.push((await req.json()).package.version)
      let entry = `${'d'.repeat(64)}.js`
      return Response.json({
        entries: { '@yaks/client': entry },
        modules: { [entry]: 'export let query = () => []' },
        imports: [],
        links: { [entry]: [] },
        tarballs: {},
      })
    },
  } as unknown as typeof compiler
  let ray = '0123456789abcdef-ORD'
  let warm = async (wanted: string) => {
    let response = await k.at('yaks.app', dashboardPath(slug), {
      method: 'HEAD',
      headers: { [DASHBOARD_WARM_VERSION]: wanted, 'cf-ray': ray },
      redirect: 'manual',
    })
    await response.body?.cancel()
    assertEquals(response.status, 303)
    return response.headers
  }
  try {
    let stale = await warm(crypto.randomUUID())
    await k.settled()
    assertEquals(packed, [])
    let live = await warm(version)
    await warm(version)
    await k.settled()
    assertEquals(packed, [`warm-${version}`])
    assertEquals(live.get('location'), stale.get('location'))
    assert(!stale.get('server-timing')?.includes('page_modules;'))
    assert(live.get('server-timing')?.includes('page_modules;'))
    assert(
      live.get('server-timing')?.includes(
        `dashboard_version;desc="${version}"`,
      ),
    )
    assert(live.get('server-timing')?.split(', ').includes('hops;dur=0'))
    let page = await k.at('yaks.app', dashboardPath(slug), {
      headers: { cookie: them.cookie },
    })
    await page.body?.cancel()
    let timing = page.headers.get('server-timing') ?? ''
    assert(timing.match(/dashboard_warm_age;dur=\d+/))
    assert(timing.includes(`desc="${ray}"`))
  } finally {
    k.env.CF_VERSION_METADATA = metadata
    k.env.ASSETS = assets
    k.env.ESBUILD = compiler
  }
})

test('a legacy Dashboard chat link keeps its query when it moves', async () => {
  let query = '?say=Find%20my%20notes&utm_source=agent-check'
  let res = await k.at('yaks.app', dashboardPath(slug) + query, {
    redirect: 'manual',
    headers: { cookie: them.cookie },
  })
  await res.body?.cancel()
  assertEquals(res.status, 301)
  assertEquals(
    res.headers.get('location'),
    `https://yaks.app${chatPath(slug)}${query}`,
  )
})

test('a Dashboard sends its apps and ask box before suggestions and activity', async () => {
  let res = await k.at('yaks.app', dashboardPath(slug), {
    headers: { cookie: them.cookie },
  })
  let body = res.body!.getReader()
  let decode = new TextDecoder()
  let first = decode.decode((await body.read()).value)
  let opening = parseHTML(first).document
  assertEquals(opening.querySelector('.Dash_AppName')?.textContent, 'Notes')
  assert(opening.querySelector('.Dash_Ask textarea[name=say]'))
  assertEquals(opening.querySelector('.Dash_Suggests'), null)
  assertEquals(opening.querySelector('.Dash_Updates'), null)
  let suggestions = decode.decode((await body.read()).value)
  let withSuggestions = parseHTML(first + suggestions).document
  assert(withSuggestions.querySelector('.Dash_Ask .Dash_Suggests a[data-ask]'))
  assertEquals(withSuggestions.querySelector('.Dash_Updates'), null)
  let last = decode.decode((await body.read()).value)
  let full = parseHTML(first + suggestions + last).document
  assert(full.querySelector('.Dash_Work'))
  assert(full.querySelector('.Dash_Updates'))
  assert(full.querySelector('.Dash script[data-page-graph]'))
  assertEquals((await body.read()).done, true)
  assert(
    opening.head.querySelector('script')?.hasAttribute('data-yak-head-start'),
  )
  // The sidebar is hidden on a phone. Its layout helper must not prevent
  // the apps and ask box from painting while the helper's module loads.
  assert(opening.querySelector('[data-fit-list]'))
  let fit = opening.querySelector('script[type="module"][src*="_fit-list.js"]')
  assert(fit)
  assertEquals(fit.hasAttribute('blocking'), false)
})

test('a Dashboard fetched whole finishes without asking for activity or suggestions', async () => {
  await open()
  await k.settled()
  let waiting = Promise.withResolvers<void>()
  builderHeld = activityHeld = suggestionsHeld = waiting.promise
  try {
    let whole: Record<string, string>[] = [
      { [NAVIGATE]: '1' },
      { 'sec-fetch-mode': 'cors' },
      { [FRESH]: '1', 'sec-fetch-mode': 'same-origin' },
    ]
    for (let headers of whole) {
      activityRequested = suggestionsRequested = false
      operator.length = 0
      let res = await k.at('yaks.app', dashboardPath(slug), {
        headers: { ...headers, cookie: them.cookie },
      })
      assertEquals(res.status, 200)
      let page = parseHTML(await res.text()).document
      let dashboard = page.querySelector('[data-dashboard-deferred]')!
      assertEquals(
        dashboard.querySelector('.Dash_AppName')?.textContent,
        'Notes',
      )
      assert(dashboard.querySelector('.Dash_Ask textarea[name=say]'))
      assert(dashboard.querySelector('script[data-page-graph]'))
      assert(dashboard.querySelector('.Dash_Updates'))
      assertEquals(dashboard.querySelector('.Dash_Updates .Dash_None'), null)
      assertEquals(dashboard.querySelector('.Dash_Suggests'), null)
      assertEquals(suggestionsRequested, false)
      assertEquals(activityRequested, false)
      assertEquals(operator.filter((p) => p.startsWith('/operator/')), [])
    }
  } finally {
    builderHeld = activityHeld = suggestionsHeld = undefined
    waiting.resolve()
  }
})

test('a Dashboard whose Operator is slow is sent whole, its activity pending', async () => {
  await open()
  let release = () => {}
  builderHeld = new Promise((done) => release = done)
  try {
    let res = await k.at('yaks.app', dashboardPath(slug), {
      headers: { cookie: them.cookie },
    })
    let page = parseHTML(await res.text()).document
    assert(page.querySelector('.Dash_Updates'))
    assertEquals(page.querySelector('.Dash_Updates .Dash_None'), null)
    assert(page.querySelector('.Dash script[data-page-graph]'))
    assert(page.querySelector('script[src*="away"]'))
  } finally {
    builderHeld = undefined
    release()
  }
})

test('a Dashboard starts its Operator before the directory answers', async () => {
  await open()
  skew += 60_000
  let release = () => {}
  held = new Promise((done) => release = done)
  operator.length = 0
  let page = open()
  // The colo's note, read as the page starts, wakes the Operator while the
  // directory still holds the page's read.
  try {
    await until(() => operator.includes(WAKE), {
      label: 'the Operator wake before the directory answers',
    })
  } finally {
    // Left ahead, the clock makes each alarm the Builder sets by its own
    // Date.now() due at once, and it rings without end.
    skew = 0
    held = undefined
    release()
    assertEquals(await page, 200)
  }
})

test('a full chat prepares its Builder while admission reads the seat', async () => {
  await open()
  await k.settled()
  let directoryRead = Promise.withResolvers<void>()
  held = directoryRead.promise
  operator.length = 0
  let full = k.at('yaks.app', chatPath(slug) + '?conversation=1', {
    headers: { cookie: them.cookie },
  })
  try {
    await until(() => operator.includes(WARM))
    assertEquals(operator, [WARM])
  } finally {
    held = undefined
    directoryRead.resolve()
    let response = await full
    assertEquals(response.status, 200)
    await response.text()
  }
  assert(operator.includes('/api/query'))
})
