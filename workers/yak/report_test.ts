// A page's own breaks, through the whole kernel (probe.ts `kernel`): the
// kernel injects the reporter into every page it serves, says where the
// browser should send what it notices, and takes both shapes of report at
// `POST /api/report` — which puts an occurrence in the tracker, where
// the agent's next reply reads it (D-32318 §Errors are surfaced).
//
// The browser is the part a probe cannot boot, so the test posts what a
// browser would post; that the page carries the reporter at all is asserted
// on the served bytes.
import { PLATFORM_OBJECT } from './door.ts'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { fetch as fileFetch } from './files.ts'
import { COPY } from './page-copy.ts'
import { test, until } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import type { Bundle, Comp } from '@yaks/graph'
import { BROWSER_UA, runReporter } from './report-testing.ts'
import {
  client,
  connector,
  fresh,
  kernel,
  meta,
  seed,
  txt,
  unique,
} from './probe.ts'

let jeff59 = unique('jeff59')
let club60 = unique('club60')
let jeff61 = unique('jeff61')
let jeff64 = unique('jeff64')
let jeff62 = unique('jeff62')
let jeff63 = unique('jeff63')
let acme64 = unique('acme64')

test('a page reports its own breaks, and the agent hears', async () => {
  let k = await kernel()
  try {
    let { cookie } = await seed(k, [{ slug: jeff59, apps: ['recipes'] }])
    let agent = connector(k, cookie)
    let app = { space: jeff59, app: 'recipes' }
    let report = (body: unknown, type = 'application/json') =>
      k.at(`${jeff59}.yaks.app`, '/recipes/api/report', {
        method: 'POST',
        headers: { 'user-agent': BROWSER_UA, 'content-type': type },
        body: JSON.stringify(body),
      })

    // Every page the kernel serves carries the reporter, wherever it fits,
    // and every response says where the browser should send what it notices.
    await agent.tool('app_files', {
      ...app,
      files: [
        {
          path: 'index.html',
          content: '<!doctype html><html><head><title>R</title>' +
            '</head><body><script>boom()</script></body></html>',
        },
        { path: 'bare.html', content: '<!doctype html><h1>bare</h1>' },
        {
          path: 'thrown.html',
          content: '<h1>thrown</h1><script>boom()</script>',
        },
      ],
    })
    await agent.tool('app_deploy', app)
    let page = await k.at(`${jeff59}.yaks.app`, '/recipes/')
    let html = await page.text()
    let reporter = reporterIn(html)
    assertEquals(reporter.dataset.yakAt, '/recipes/')
    assertEquals(reporter.parentElement?.tagName, 'HEAD')
    assertEquals(reporter.parentElement?.querySelector('script'), reporter)
    assertMatch(
      page.headers.get('reporting-endpoints') ?? '',
      /yak="http.*\/recipes\/api\/report"/,
    )
    assertMatch(page.headers.get('nel') ?? '', /"report_to":"yak"/)

    // A page with no head and no body still gets it.
    assertMatch(
      await (await k.at(`${jeff59}.yaks.app`, '/recipes/bare')).text(),
      /<h1>bare<\/h1>[\s\S]*data-yak-at/,
    )
    // And with neither tag, it comes ahead of the page's own first script,
    // so a throw there is heard.
    let thrown = await (await k.at(`${jeff59}.yaks.app`, '/recipes/thrown'))
      .text()
    let scripts = [...parseHTML(thrown).document.querySelectorAll('script')]
    assertEquals(scripts[0].dataset.yakAt, '/recipes/')
    assert(scripts.slice(1).some((script) => script.textContent == 'boom()'))

    // What the injected script posts, and what the browser posts on its own.
    assertEquals(
      (await report({
        message: 'boom is not a function',
        stack: 'at /recipes/:1',
        url: `https://${jeff59}.yaks.app/recipes/`,
        line: 1,
      })).status,
      204,
    )
    assertEquals(
      (await report([{
        type: 'csp-violation',
        url: `https://${jeff59}.yaks.app/recipes/`,
        body: {
          effectiveDirective: 'script-src',
          blockedURL: 'https://evil.example/x.js',
          documentURL: `https://${jeff59}.yaks.app/recipes/`,
        },
      }], 'application/reports+json')).status,
      204,
    )
    // Junk is the sender's bug, not a break in the app: nothing is written.
    assertEquals((await report('not a report')).status, 204)

    // A look-up leaves them unseen: its words are the list, and the list as
    // data is the files.
    let list = await agent.answer('app_files', { ...app, op: 'list' })
    assert(!list.text.includes('unseen'))
    let entries = list.value?.files
    assert(Array.isArray(entries))
    assertEquals(entries.map((file) => file.path), [
      'bare.html',
      'index.html',
      'theme.css',
      'thrown.html',
    ])

    // Both reach the agent, once, on its next reply that writes…
    // …on a platform tool's answer, which is prose (T-33812): the generic
    // tier answers a described value, and words appended to it would be
    // something else.
    let told = await agent.tool('app_files', {
      ...app,
      op: 'write',
      path: 'told.txt',
      content: 'told',
    })
    assertMatch(
      told,
      /exception recipes v\d+: page \/recipes\/ — boom is not a/,
    )
    assertMatch(
      told,
      /exception recipes v\d+: csp-violation \/recipes\/ — script-src https:\/\/evil/,
    )
    assertEquals(
      told.match(/ exception recipes v\d+: /g)?.length ?? 0,
      2,
      'two, and only two',
    )
    assert(
      !(await agent.tool('app_files', { ...app, op: 'discard' })).includes(
        'unseen',
      ),
      'served once',
    )

    // A page in a loop cannot flood the door. Every POST spends the allowance,
    // including one with no break to file. Two windows' worth holds even at a
    // minute boundary.
    let statuses = await Promise.all(
      Array.from({ length: 61 }, () => report('not a report')),
    )
    assert(statuses.some((r) => r.status == 429), 'the door said stop')
    let listed = await agent.tool('app_errors', app)
    assertEquals(listed.split('\n').filter((l) => l.startsWith('- ')).length, 2)
  } finally {
    await k.stop()
  }
})

// A refusal the door answered on purpose is the platform working, so it files
// nothing; a page that threw still lands (C-32652 item 3, T-32655).
test('a refusal the door meant is not a break', async () => {
  let k = await kernel()
  try {
    let { cookie } = await seed(k, [{ slug: club60, apps: ['runs'] }])
    let agent = connector(k, cookie)
    let app = { space: club60, app: 'runs' }
    let report = (body: unknown) =>
      k.at(`${club60}.yaks.app`, '/runs/api/report', {
        method: 'POST',
        headers: {
          'user-agent': BROWSER_UA,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })

    // A signed-out visitor clicks the app's own button: the door says no on
    // purpose, and the guide's flow follows `signIn` to the sign-in page.
    let no = await k.at(`${club60}.yaks.app`, '/runs/api/apply', {
      method: 'POST',
      body: JSON.stringify([]),
    })
    assertEquals(no.status, 401)
    let said = await no.text()
    assertEquals(JSON.parse(said).error.code, 'not_a_writer')

    // What the reporter posts about that — and what it posts about a page
    // that threw, which is a break at the same door.
    assertEquals(
      (await report({
        message: `401 /runs/api/apply: ${said}`,
        url: `https://${club60}.yaks.app/runs/`,
        status: 401,
        answer: said,
      })).status,
      204,
    )
    assertEquals(
      (await report({
        message: 'boom is not a function',
        stack: 'at /runs/:1',
        url: `https://${club60}.yaks.app/runs/`,
      })).status,
      204,
    )
    // The same no, left uncaught by the page: the rejection carries the
    // status client.js threw it with, and is the same no.
    assertEquals(
      (await report({
        message: 'unhandled rejection: sign in to change this app',
        url: `https://${club60}.yaks.app/runs/`,
        status: 401,
      })).status,
      204,
    )

    // And the same rule for a no the app answered (C-32869 item 5, T-32874):
    // the app's worker asked an outside service with a key its owner
    // mistyped, was told 401, and answered the page a sentence in its own
    // words. That is the app working; an outside service does not spell its
    // no the way our doors spell theirs, so the rule reads the status.
    assertEquals(
      (await report({
        message: '401 /runs/weather: the weather service refused our key',
        url: `https://${club60}.yaks.app/runs/`,
        status: 401,
        answer: 'the weather service refused our key',
      })).status,
      204,
    )
    // A 5xx the app answered is nobody's choice, and still lands.
    assertEquals(
      (await report({
        message: '500 /runs/weather: undefined is not an object',
        url: `https://${club60}.yaks.app/runs/`,
        status: 500,
        answer: 'undefined is not an object',
      })).status,
      204,
    )

    // A page can catch and show a query error. Its 400 is an app bug, even
    // though an access denial at the same door is an expected refusal.
    let query = await k.at(`${club60}.yaks.app`, '/runs/api/query?.book', {
      headers: { 'x-yak-version': '1' },
    })
    assertEquals(query.status, 400)
    assertStringIncludes(await query.text(), 'unknown prop: .book')
    // Replays can carry a release header. A malformed request still answers
    // its caller without opening an app repair.
    for (
      let [search, message] of [
        ['.book=&.created=', '.book= is written !book'],
        ['q=.book%26.created%3D', '.created= is written !created'],
        ['.book&.created&live=1', '/query needs a query'],
      ]
    ) {
      let outside = await k.at(
        `${club60}.yaks.app`,
        '/runs/api/query?' + search,
        { headers: { 'x-yak-version': '1' } },
      )
      assertEquals(outside.status, 400)
      assertStringIncludes(await outside.text(), message)
    }
    // Through app_set, as its owner closes it.
    await agent.tool('app_set', { ...app, access: 'private' })
    let denied = await k.at(`${club60}.yaks.app`, '/runs/api/query?.book')
    assertEquals(denied.status, 401)
    await denied.body?.cancel()

    let told = await agent.tool('app_errors', app)
    assert(!told.includes('not_a_writer'), 'the refusal filed nothing')
    assert(!told.includes('unhandled rejection'), 'nor its uncaught throw')
    assert(!told.includes('refused our key'), "the app's own no filed nothing")
    assert(!told.includes('is written'), 'malformed filters filed nothing')
    assert(!told.includes('needs a query'), 'a missing query filed nothing')
    assertMatch(told, /boom is not a function/)
    assertMatch(told, /undefined is not an object/)
    assertStringIncludes(
      told,
      'GET /runs/api/query?.book — unknown prop: .book',
    )
    assertEquals(
      told.split('\n').filter((l) => l.startsWith('- ')).length,
      3,
      'the query failure and both page breaks',
    )
  } finally {
    await k.stop()
  }
})

// A break names the deploy it happened on. The directory's read cache is 30
// seconds wide and private to an isolate, so a version bump made anywhere
// else is invisible to an ordinary read — which is how the ninth user test's
// first throw after a deploy filed as `weather v1` while the deploy had just
// answered v2 (C-32869 item 4). The report path reads past the cache.
test('a break names the version the app is serving', async () => {
  let k = await kernel()
  try {
    let { cookie, eids } = await seed(k, [{
      slug: jeff61,
      apps: ['recipes'],
    }])
    let agent = connector(k, cookie)
    let app = { space: jeff61, app: 'recipes' }
    await agent.tool('app_files', {
      ...app,
      files: [{ path: 'index.html', content: '<h1>Recipes</h1>' }],
    })
    await agent.tool('app_deploy', app)

    // Serving the app puts its row in the read cache.
    await (await k.at(`${jeff61}.yaks.app`, '/recipes/')).body?.cancel()
    // A bump through the graph tier, which is NOT the door that empties that
    // cache — so the kernel is now holding a version the app has moved past,
    // exactly as it is in the seconds after somebody else's deploy.
    await meta(k).apply([
      { entity: { eid: eids[`${jeff61}/recipes`] }, app: { version: 9 } },
    ])

    await (await k.at(`${jeff61}.yaks.app`, '/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'boom is not a function',
        url: `https://${jeff61}.yaks.app/recipes/`,
      }),
    })).body?.cancel()

    let told = await agent.tool('app_errors', app)
    assertMatch(
      told,
      /recipes v9: page \/recipes\/ — boom is not a function/,
    )
  } finally {
    await k.stop()
  }
})

// An old tab keeps the version injected into its page, even after a deploy.
// Both the beacon and the report door must carry it without consulting the
// app's latest version. Each break is tagged with the page it happened on.
test('a break names the page version that ran, not the newest release', async () => {
  let k = await kernel()
  try {
    let { cookie, eids } = await seed(k, [{
      slug: jeff64,
      apps: ['recipes'],
    }])
    let agent = connector(k, cookie)
    let page = `https://${jeff64}.yaks.app/recipes/`
    let files = client(k, `${jeff64}.yaks.app`, 'recipes', cookie)
    await files.put(
      '/index.html',
      '<!doctype html><html><head></head><body></body></html>',
    )
    await agent.tool('app_deploy', { space: jeff64, app: 'recipes' })
    let html = await (await k.at(`${jeff64}.yaks.app`, '/recipes/')).text()
    let reporter = reporterIn(html)
    let version = Number(reporter.dataset.yakVersion)
    assert(
      Number.isInteger(version),
      'the served page names its reporter version',
    )
    let code = reporter.textContent ?? ''
    let old = browser(code, page, version)
    await meta(k).apply([
      {
        entity: { eid: eids[`${jeff64}/recipes`] },
        app: { version: version + 1 },
      },
    ])
    old.blocked('SCRIPT', `${page}old.js`)
    // Zero is also a page version, not an absent value.
    let first = browser(code, page, 0)
    first.blocked('SCRIPT', `${page}first.js`)
    let reports = [...await old.reported(), ...await first.reported()]
    assertEquals(reports.map((b) => b.version), [version, 0])
    await (await k.at(`${jeff64}.yaks.app`, '/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA, 'content-type': 'application/json' },
      body: JSON.stringify(reports),
    })).body?.cancel()
    await (await k.at(`${jeff64}.yaks.app`, '/recipes/api/query?.book', {
      headers: { 'x-yak-version': String(version) },
    })).body?.cancel()
    let told = await agent.tool('app_errors', {
      space: jeff64,
      app: 'recipes',
    })
    assertStringIncludes(
      told,
      `recipes v${version}: page /recipes/ — failed to load script ${page}old.js`,
    )
    assertStringIncludes(
      told,
      `recipes: page /recipes/ — failed to load script ${page}first.js`,
    )
    assertStringIncludes(
      told,
      `recipes v${version}: GET /recipes/api/query?.book — unknown prop: .book`,
    )
    let afterFirst = await agent.tool('app_errors', {
      space: jeff64,
      app: 'recipes',
      seen: ['v0'],
    })
    assertStringIncludes(afterFirst, 'archived 1')
    assertStringIncludes(afterFirst, 'old.js')
    assert(!afterFirst.includes('first.js'))
    assert(
      !told.includes(`recipes v${version + 1}:`),
      'the newest release did not run in these tabs',
    )
  } finally {
    await k.stop()
  }
})

// A page that dies on its first import (T-32909, C-32905 items 2 and 8): the
// module 404'd, the app store held no open error, and the person was left
// looking at a heading and empty space. The browser is the part a probe
// cannot boot, so this holds the two halves where they live — the door files
// the break the reporter posts for a file that never loaded, and the reporter
// every page is served carries the soft state, and the capture-phase listener
// that catches such a break at all.
test('a page that dies on its first import says so', async () => {
  let k = await kernel()
  try {
    let { cookie } = await seed(k, [{ slug: jeff62, apps: ['weather'] }])
    let files = client(k, `${jeff62}.yaks.app`, 'weather', cookie)
    let agent = connector(k, cookie)
    let app = { space: jeff62, app: 'weather' }

    // The installed copy's own shape: a shell, and a module beside it that is
    // not there, named by an address the page computes, which the deploy
    // cannot read (@yaks/platform/asset-url `unfound`).
    await files.put(
      '/index.html',
      '<!doctype html><html><head><title>W</title></head><body>' +
        '<h1>Weather</h1><script type="module">' +
        "import(['.', 'app.js'].join('/'))</script></body></html>",
    )
    await agent.tool('app_deploy', app)
    let page = await k.at(`${jeff62}.yaks.app`, '/weather/')
    let shell = await page.text()
    let reporter = reporterIn(shell)
    assertEquals(reporter.dataset.yakAt, '/weather/')
    assertEquals(
      (await k.at(`${jeff62}.yaks.app`, '/weather/app.js')).status,
      404,
    )

    let address = `https://${jeff62}.yaks.app/weather/`
    let opened = browser(
      reporter.textContent ?? '',
      address,
      Number(reporter.dataset.yakVersion),
    )
    opened.blocked('SCRIPT', address + 'app.js', 'module')
    await until(() => opened.drawn.length, { label: 'the soft state' })
    assertEquals(opened.drawn.map((el) => el.textContent), [
      'Something went wrong. Try reloading the page.',
    ])
    let reports = await opened.filed()
    assertEquals(reports.length, 1)
    // What the reporter posts for that, and the one break it becomes.
    assertEquals(
      (await k.at(`${jeff62}.yaks.app`, '/weather/api/report', {
        method: 'POST',
        headers: {
          'user-agent': BROWSER_UA,
          'content-type': 'application/json',
        },
        body: JSON.stringify(reports[0]),
      })).status,
      204,
    )
    let told = await agent.tool('app_errors', app)
    assertEquals(
      told.split('\n').filter((l) => l.startsWith('- ')).length,
      1,
      'one break, not none',
    )
    assertMatch(told, /page \/weather\/ — failed to load script/)
    assertStringIncludes(told, `https://${jeff62}.yaks.app/weather/app.js`)
  } finally {
    await k.stop()
  }
})

// The reporter as a served page carries it: the first of the platform's
// inline scripts (page-script.ts).
let reporterIn = (html: string): HTMLScriptElement => {
  let { document } = parseHTML(html)
  let reporter = document.querySelector<HTMLScriptElement>(
    'script[data-yak-at]',
  )
  assert(reporter, 'the page carries its reporter')
  return reporter
}

// Not everything in a page is the app's. Cloudflare's assets layer injects
// its analytics beacon into every page we serve and cannot be told not to
// from here (T-32487); an ad blocker in the visitor's browser blocks it, and
// six of those filed as a person's app being broken (T-32953). The browser is
// the part a probe cannot boot, so the reporter the kernel serves is run
// here, over a page that is only what this script touches: where it was
// injected, what it beacons, and the body it draws the soft state on.
let browser = (code: string, page: string, version = 1) => {
  let beacons: Blob[] = []
  let drawn: { textContent: string }[] = []
  let ears: Record<string, { hear: (e: unknown) => void; capture: boolean }[]> =
    {}
  let body = {
    innerText: '',
    querySelector: () => null,
    append: (el: { textContent: string }) => drawn.push(el),
  }
  let doc = {
    currentScript: {
      dataset: { yakAt: new URL(page).pathname, yakVersion: String(version) },
    },
    baseURI: page,
    readyState: 'complete',
    querySelector: () => null,
    body,
    documentElement: body,
    createElement: () => ({ style: {}, setAttribute: () => {} }),
    visibilityState: 'visible',
    addEventListener: () => {},
  }
  // The server refuses each file the page failed to load, which is what makes
  // the miss news (T-124011); nothing else is ever answered, and a page that
  // stops waiting hears why.
  let gone = new Set<string>()
  let win = {
    fetch: (url?: string, init?: RequestInit) =>
      init?.signal?.aborted
        ? Promise.reject(init.signal.reason)
        : gone.has(String(url))
        ? Promise.resolve(new Response(null, { status: 404 }))
        : Promise.reject(new TypeError('Load failed')),
  }
  runReporter(code, page, win, {
    document: doc,
    sendBeacon: (_, b) => (beacons.push(b), true),
    addEventListener: (
      name: string,
      hear: (e: unknown) => void,
      capture = false,
    ) => (ears[name] ??= []).push({ hear, capture }),
    removeEventListener: () => {},
  })
  let filed = () =>
    Promise.all(beacons.map(async (b) => JSON.parse(await b.text())))
  return {
    // A file that never loaded, on the element it never loaded into: that
    // event fires on the element and does not bubble, which is why the
    // reporter listens in the capture phase (T-32909).
    blocked: (tagName: string, src: string, type?: string) => {
      gone.add(src)
      for (let { hear, capture } of ears.error ?? []) {
        if (capture) hear({ target: { tagName, src, type } })
      }
    },
    // The page asks and gives up waiting for the answer.
    late: (url: string) =>
      win.fetch(url, {
        signal: AbortSignal.abort(
          new DOMException('timed out', 'TimeoutError'),
        ),
      }),
    // The person leaves the page, which says whatever the reporter held.
    leave: () => ears.pagehide?.forEach(({ hear }) => hear({})),
    filed,
    reported: async () => {
      await until(() => beacons.length > 0, { label: 'the report beacon' })
      return filed()
    },
    drawn,
  }
}

test("the platform's own scripts are never the app's break", async () => {
  let k = await kernel()
  try {
    let { cookie } = await seed(k, [{ slug: jeff63, apps: ['weather'] }])
    let agent = connector(k, cookie)
    let app = { space: jeff63, app: 'weather' }
    let page = `https://${jeff63}.yaks.app/weather/`
    let code = await Deno.readTextFile(
      new URL('./public/report.js', import.meta.url),
    )

    // The beacon the edge injected, blocked in the visitor's browser. It is
    // on nobody's origin but Cloudflare's, so it is not the app's file: the
    // reporter says nothing, and draws nothing over a page that is fine.
    let noise = browser(code, page)
    noise.blocked(
      'SCRIPT',
      'https://static.cloudflareinsights.com/beacon.min.js/v1',
    )
    assertEquals(await noise.filed(), [], 'the platform filed nothing')
    assertEquals(noise.drawn.length, 0, 'and drew no sorry over the page')

    // The app's own module, on the app's own origin: filed exactly as it was,
    // and the page that died for the want of it says so (T-32909).
    let own = browser(code, page)
    own.blocked('SCRIPT', `${page}app.js`)
    let filed = await own.reported()
    assertEquals(filed.length, 1, "the app's own break, filed")
    assertStringIncludes(
      filed[0].message,
      `failed to load script https://${jeff63}.yaks.app/weather/app.js`,
    )

    // A query the page gave up on includes the filter that stalled, without
    // exposing query strings from other API doors in the exception store. It
    // is held while the page may ask again, and said as the page is left.
    let query = browser(code, page)
    await query.late(`${page}api/query?.player&.created.by=ada`).catch(() => {})
    assertEquals(await query.filed(), [], 'held while the page may ask again')
    query.leave()
    let failures = await query.filed()
    assertEquals(failures.length, 1, 'and said as the page is left')
    assertStringIncludes(
      failures[0].message,
      '/weather/api/query?.player&.created.by=ada',
    )
    await until(() => own.drawn.length, { label: 'the soft state' })
    assertEquals(own.drawn.length, 1, 'and the soft state over the shell')

    // And what the door makes of everything the two pages sent: one break.
    for (let body of [...await noise.filed(), ...filed]) {
      await (await k.at(`${jeff63}.yaks.app`, '/weather/api/report', {
        method: 'POST',
        headers: {
          'user-agent': BROWSER_UA,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })).body?.cancel()
    }
    let told = await agent.tool('app_errors', app)
    assertEquals(
      told.split('\n').filter((l) => l.startsWith('- ')).length,
      1,
      "one break, and it is the app's",
    )
    assertStringIncludes(told, '/weather/app.js')
    assert(!told.includes('cloudflareinsights'), 'the beacon filed nothing')
  } finally {
    await k.stop()
  }
})

// Whose break it is (T-33234). Jeff, 2026-09-03: "That's not just noise;
// it's a bug".
//
// The catch-all used to file by route: whatever app the URL named wore every
// failure that escaped it. So one of our platform deploys evicting a Store
// object threw into whatever `GET /<app>/api/ws` was open, and that was
// written into a customer's store as a regression that never happened —
// stamped with their version, charged against their metered writes, and
// pushed to every member of their space, at our deploy rate rather than their
// usage.
//
// A DO eviction is not something a probe can stage, and a list of transient
// error messages is the narrow fix that leaked last time (unseen.ts
// `shaped`). The line is structural instead: the app's code runs at exactly
// one seam (dispatch.ts `ran`), which files its own breaks, so nothing that
// escapes to the catch-all was ever the app's. The break staged here is one
// file service call while serving a page — and it proves what an eviction would:
// our code fell over on the app's address, with no app code near it. Only the
// page's own: a copy.json that cannot be read is reported at its read and the
// page served as written (apps.ts `copyFor`), and the catch-all's report of
// the same fault would then wait out the reporter's window as its repeat.
let platformBreak = await (async () => {
  let captured: Bundle[] = [], failing = ''
  let k = await fresh({
    ERRORS: {
      send: (rows) => {
        captured.push(...rows)
        return Promise.resolve()
      },
    },
  }, (env) => {
    let files = env.FILES
    env.FILES = {
      fetch: (req) => {
        let page = !new URL(req.url).pathname.endsWith(`/${COPY}`)
        if (failing == 'files' && page) {
          throw new Error('file service unavailable')
        }
        return files ? files.fetch(req) : fileFetch(req, env)
      },
    }
    let store = env.STORE.get.bind(env.STORE)
    env.STORE.get = (id) => {
      let stub = store(id)
      return {
        fetch: (req: Request) =>
          failing == 'query' && String(id) != PLATFORM_OBJECT &&
            new URL(req.url).pathname == '/query'
            ? Promise.resolve(Response.json({
              error: 'Error',
              message: 'query store unavailable',
            }, { status: 503 }))
            : stub.fetch(req),
      }
    }
    let get = env.BLOBS.get.bind(env.BLOBS)
    env.BLOBS.get = (...args) => {
      if (failing == 'bucket') throw new Error('bucket unavailable')
      return get(...args)
    }
  })
  try {
    let { cookie } = await seed(k, [{ slug: acme64, apps: ['shop'] }])
    let agent = connector(k, cookie)
    let app = { space: acme64, app: 'shop' }
    // Notes, so saying what the app is reads its bytes from the bucket.
    await agent.tool('app_files', {
      ...app,
      files: [
        {
          path: 'vocab.json',
          // Describe the vocabulary and supply artwork so app_errors shows
          // only the app's breaks.
          content: JSON.stringify({
            $defs: {
              note: { description: 'A note', properties: { body: txt } },
            },
          }),
        },
        { path: 'NOTES.md', content: 'A shop.' },
        {
          path: 'icon.svg',
          content:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1">' +
            '<rect width="1" height="1" fill="blue"/></svg>',
        },
      ],
    })
    await agent.tool('app_deploy', app)
    return {
      k,
      captured,
      cookie,
      app,
      fail: (what: '' | 'query' | 'bucket' | 'files') => {
        failing = what
      },
    }
  } catch (error) {
    await k.stop()
    throw error
  }
})()

test("the platform's own break is ours, not the app's", async () => {
  let { k, captured, cookie, app, fail } = platformBreak
  try {
    let agent = connector(k, cookie)
    let errors = async () =>
      (await agent.tool('app_errors', app)).split('\n')[0]

    fail('files')
    let broke = await k.at(`${acme64}.yaks.app`, '/shop/')
    fail('')
    let requestId = broke.headers.get('x-request-id')
    assert(requestId)
    assertStringIncludes(await broke.text(), `Request ID: ${requestId}`)
    assertEquals(broke.status, 500, 'the visitor got the soft page')

    // Nothing in the customer's store: no entity asserting their app broke,
    // no version stamped, no metered write, nothing pushed to their space.
    assertEquals(
      await errors(),
      'no open errors',
      "the platform's own break was filed as the app's",
    )

    // The platform catch delivers through the tracker queue, tagged with the
    // door and request id, without attributing our failure to an app.
    let ours = captured.filter((row) =>
      String(
        (row.error as Comp | undefined)?.tags &&
          ((row.error as Comp).tags as Comp).request,
      ).includes(`${acme64}.yaks.app`)
    )
    assertEquals(ours.length, 1)
    assertEquals(((ours[0].error as Comp).tags as Comp).request_id, requestId)
    assertEquals(typeof (ours[0].during as Comp).request, 'string')
    let recovered = await k.at(`${acme64}.yaks.app`, '/shop/')
    assertEquals(recovered.status, 200)
    await recovered.body?.cancel()
    assertStringIncludes(await agent.tool('app_versions', app), 'v1 (live)')

    // A platform failure while answering a page's query still belongs to
    // the platform, rather than being attributed to the app's release.
    fail('query')
    let query = await k.at(`${acme64}.yaks.app`, '/shop/api/query?.note')
    fail('')
    assertEquals(query.status, 503)
    assertStringIncludes(await query.text(), 'query store unavailable')
    assertEquals(await errors(), 'no open errors')
    assert(
      captured.some((row) =>
        (row.exception as Comp | undefined)?.value == 'query store unavailable'
      ),
    )

    // Discovery can fail before a named connector tool begins: `initialize`
    // reads what each app in reach says about itself from the bucket, inside
    // the protocol handler (standing.ts). That failure is ours, reported with
    // the request's tags, never a 500 the handler answers and nobody hears.
    fail('bucket')
    let hello = await k.at(k.host, '/mcp', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    fail('')
    assertEquals(hello.status, 500)
    let helloId = hello.headers.get('x-request-id')
    await hello.body?.cancel()
    let latest = captured.filter((row) => row.error).at(-1)!
    assertEquals((latest.exception as Comp).value, 'bucket unavailable')
    assertEquals(
      ((latest.error as Comp).tags as Comp).request,
      `POST ${k.host}/mcp`,
    )
    assertEquals(((latest.error as Comp).tags as Comp).request_id, helloId)
  } finally {
    fail('')
    await k.stop()
  }
})

// A page's error says what it was wrapped around, such as what a live
// connection that never resumed was waiting on (@yaks/sync `Dropped`), and
// both copies keep it: the space's and the platform's.
test('a break keeps the cause the page said', async () => {
  let captured: Bundle[] = []
  let k = await fresh({
    ERRORS: {
      send: (rows) => {
        captured.push(...rows)
        return Promise.resolve()
      },
    },
  })
  try {
    let slug = unique('jeff65')
    let { cookie } = await seed(k, [{ slug, apps: ['recipes'] }])
    await connector(k, cookie).tool('app_files', {
      space: slug,
      app: 'recipes',
      files: [{ path: 'index.html', content: '<h1>Recipes</h1>' }],
    })
    let cause = 'it has not reopened: 7 attempts; HTTP probe returned 426'
    await (await k.at(`${slug}.yaks.app`, '/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA, 'content-type': 'application/json' },
      body: JSON.stringify({
        message: `wss://${slug}.yaks.app/recipes/api/ws closed (1006)`,
        cause,
        url: `https://${slug}.yaks.app/recipes/`,
        mechanism: 'onerror',
      }),
    })).body?.cancel()
    let said = await until(() => {
      let rows = captured.filter((row) =>
        String((row.exception as Comp | undefined)?.value).includes('(1006)')
      )
      return rows.length == 2 ? rows : undefined
    })
    assertEquals(said.map((row) => (row.exception as Comp).cause), [
      cause,
      cause,
    ])
  } finally {
    await k.stop()
  }
})
