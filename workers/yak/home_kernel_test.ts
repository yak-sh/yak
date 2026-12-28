// A space's own address, through the whole kernel (T-33040). Two states, and both are
// a page rather than a redirect:
//
//   no front page   the apps this visitor may open, listed — the ordinary
//                   state, since being the first app claims nothing
//   a front page    that app, served at the bare hostname; its own `/<app>/`
//                   forwards there, and every path no other app claims is
//                   its own
//
// The asset question is what the second test exists for. A page served at `/`
// carries the address it was served at as its `<base href>` (apps.ts
// `based`), so `photo.svg` written in the page has to find the app's file.
// The test resolves the page's own relative URLs against the base the kernel
// gave it and fetches those, rather than asserting a path by hand, so a base
// that moved would fail here.
//
// The listing's rule is that it names only what the viewer may open: a
// stranger must not learn that a private app exists by reading its name, so
// anonymous, member and owner are each asked separately.

import { UPDATE_WAITING } from '@yaks/dashboard/update-waiting'
import { FRESH } from '@yaks/web/picture'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from '@std/assert'
import { parseHTML } from 'linkedom'
import { chatPath, dashboardPath, managePath } from '@yaks/platform/routes'
import {
  accepted,
  connector,
  kernel,
  pressPeople,
  seed,
  signIn,
  spaceAct,
  unique,
} from './probe.ts'

// What the cases read, made once as the file loads: one owner, and a space of
// each case's own, so that no case reads another's writes. A space and its
// apps are most of what a case would otherwise cost, and made by the first
// case they would be timed as that case's.
let world = await (async () => {
  let k = await kernel()
  let at = {
    shown: unique('shown'),
    bare: unique('bare'),
    homing: unique('homing'),
    front: unique('front'),
    trips: unique('trips'),
    reached: unique('reached'),
    whose: unique('whose'),
    crawled: unique('crawled'),
    quiet: unique('quiet'),
  }
  let them = await seed(k, [
    { slug: at.shown, apps: ['recipes', 'garden'] },
    { slug: at.bare, apps: [] },
    { slug: at.homing, apps: ['site', 'garden'] },
    { slug: at.front, apps: ['site', 'garden'] },
    { slug: at.trips, apps: ['one', 'two'] },
    { slug: at.reached, apps: [] },
    { slug: at.whose, apps: [] },
    { slug: at.crawled, apps: ['site'] },
    { slug: at.quiet, apps: ['site'] },
  ])
  let agent = connector(k, them.cookie)
  // The listed space shows a stranger an app once it is released: before, it
  // answers nothing at its address. Its garden is released, and private.
  for (let app of ['recipes', 'garden']) {
    await agent.tool('app_deploy', { space: at.shown, app })
  }
  await agent.tool('app_set', {
    space: at.shown,
    app: 'garden',
    access: 'private',
  })
  return { k, at, them, agent }
})()

// What the browser would ask for, given a page and a URL written in it: the
// page's `<base href>` resolved against the address it was served at.
let resolves = (page: string, at: string, href: string) => {
  let base = /<base href="([^"]+)">/.exec(page)?.[1]
  if (!base) throw new Error('the kernel served a page with no base')
  return new URL(href, new URL(base, new URL(at, 'https://jeff.yaks.app')))
    .pathname
}

test('a space with no front page lists what you may open', async () => {
  let { k, at: { shown: jeff21, bare: bare21Space }, them } = world
  let at = (cookie?: string) =>
    k.at(`${jeff21}.yaks.app`, '/', {
      redirect: 'manual',
      headers: cookie ? { cookie } : {},
    })

  // A stranger: the public app by name, the private one not even as a
  // name, a way in, and what this place is.
  let out = await at()
  assertEquals(out.status, 200)
  let cold = await out.text()
  assertStringIncludes(cold, 'href="/recipes/"')
  assert(!cold.includes('garden'), cold)
  // yaks.app's feedback and site search answer only there.
  let apexOnly = /data-yak-sidecar|_jump\./
  assert(!apexOnly.test(cold), cold)
  assert(!cold.includes('Ask a space owner for access'), cold)
  assertStringIncludes(cold, `https://${jeff21}.yaks.app/_yaks/signin`)
  let signin = await k.at(`${jeff21}.yaks.app`, '/_yaks/signin')
  assertEquals(signin.status, 200)
  // It names the space as its landing page does.
  let called = parseHTML(cold).document.querySelector('h1')!.textContent
  assertStringIncludes(await signin.text(), `Sign in to ${called}`)
  assertStringIncludes(cold, 'What is yaks.app?')
  // Nothing about choosing a front page: the choice is not a stranger's.
  // The words move (7b586b44 reworded them); what has to hold is that only
  // the owner is offered the choice, so both halves name the thing the
  // block is about rather than the sentence it says it in.
  assert(!cold.includes('front page'), cold)

  // The owner is shown the space's Dashboard here, each app at this same
  // address, kept by no cache and installable from this address.
  let mine = await at(them.cookie)
  assertEquals(mine.status, 200)
  assertEquals(mine.headers.get('cache-control'), 'private, no-store')
  let drawn = await mine.text()
  assert(!apexOnly.test(drawn), drawn)
  let page = parseHTML(drawn).document
  let tiles = [...page.querySelectorAll('.Dash_App')].map((a) =>
    a.getAttribute('href')
  )
  assertEquals(tiles.toSorted(), ['/garden/', '/recipes/'])
  let manifest = page.querySelector('link[rel=manifest]')!.getAttribute('href')!
  let installs = await k.at(`${jeff21}.yaks.app`, manifest, {
    headers: { cookie: them.cookie },
  })
  let { start_url, scope, display } = await installs.json()
  assertEquals([start_url, scope, display], ['/', '/', 'standalone'])
  let shut = await k.at(`${jeff21}.yaks.app`, manifest)
  await shut.body?.cancel()
  assertEquals(shut.status, 404)
  // The live Dashboard's door reaches every space a person has, so it does
  // not answer at a space's address.
  let door = await k.at(
    `${jeff21}.yaks.app`,
    '/manage/account/reach/query?q=.app',
    { headers: { cookie: them.cookie } },
  )
  await door.body?.cancel()
  assertEquals(door.status, 404)

  // Someone signed in who is nobody here sees what the stranger sees, minus
  // the sign-in and the pitch: they have an account already.
  let ann = await signIn(k, `ann-${crypto.randomUUID().slice(0, 8)}@yaks.app`)
  let guest = await (await at(ann.cookie)).text()
  assertStringIncludes(guest, 'href="/recipes/"')
  assert(!guest.includes('garden'), guest)
  assert(!guest.includes('Ask a space owner for access'), guest)
  assert(!guest.includes('What is yaks.app?'), guest)

  // A space with nothing in it is still a space, and still a 200: the
  // owner is sent to the dashboard and the public landing is neutral.
  let empty = await k.at(`${bare21Space}.yaks.app`, '/')
  assertEquals(empty.status, 200)
  assertEquals(empty.headers.get('x-robots-tag'), 'noindex')
  assertEquals(
    parseHTML(await empty.text()).document.title,
    'Sign in · yaks.app',
  )
  let ready = await k.at(`${bare21Space}.yaks.app`, '/', {
    headers: { cookie: them.cookie },
    redirect: 'manual',
  })
  assertEquals(ready.status, 200)
  assertStringIncludes(await ready.text(), 'No apps in ')

  // An API address is still a machine door when no app answers there: a
  // missing space, a bare space with no front app, and a missing named app
  // all refuse in JSON. Returning the human 404 page here made clients
  // parse an entire HTML document as an unexpected defect.
  for (
    let [host, path] of [
      ['nowhere21.yaks.app', '/api/query'],
      [`${bare21Space}.yaks.app`, '/api/query'],
      [`${jeff21}.yaks.app`, '/missing/api/query'],
    ]
  ) {
    let missing = await k.at(host, path)
    assertEquals(missing.status, 404, `${host}${path}`)
    assertStringIncludes(
      missing.headers.get('content-type') ?? '',
      'application/json',
    )
    assertEquals(await missing.json(), {
      error: { code: 'not_found', message: 'no app at that address' },
    })
  }

  // Only the bare address lists. A path under a space with no front page
  // names nothing, and says so.
  let deep = await k.at(`${jeff21}.yaks.app`, '/nothing/at/all')
  assertEquals(deep.status, 404)
  assertStringIncludes(await deep.text(), 'No apps at this address')
  // A hostname nobody made is still nobody's.
  assertEquals((await k.at('nowhere.yaks.app', '/')).status, 404)
})

// Asking for a new app and setting up an agent are separate destinations.
test('management separates app creation from agent setup', async () => {
  let { k, at: { bare: bare22Space }, them: { cookie } } = world
  let at = (view: Parameters<typeof managePath>[0]) =>
    k.at('yaks.app', managePath(view, bare22Space), { headers: { cookie } })
  let library = await (await at('apps')).text()
  assert(!library.includes('<textarea'), library)
  assert(!library.includes('type="file"'), library)
  // The page is the apex's: its words go to the space's Operator there, and
  // a drop to the space's own door.
  let fresh = await (await at('new')).text()
  assertStringIncludes(
    fresh,
    `action="${managePath('operator', bare22Space)}"`,
  )
  assertStringIncludes(
    fresh,
    `action="https://${bare22Space}.yaks.app/deploy"`,
  )
  assert(!fresh.includes('build.js'), fresh)
  assert(!fresh.includes('name="agent"'), fresh)
  let setup = await (await at('agents')).text()
  assertEquals(
    parseHTML(setup).document.querySelector('h1')?.textContent,
    'Agents',
  )
  assertStringIncludes(setup, 'Connect another agent')
  assertStringIncludes(setup, 'name="agent"')
  assert(!setup.includes('<textarea'), setup)
})

// The New app screen is a shortcut into the person's Operator conversation:
// its form, posted as the browser posts it, lands there.
test("the New app screen's words open the person's conversation", async () => {
  let { k, at: { bare: space }, them: { cookie } } = world
  let page = await (await k.at('yaks.app', managePath('new', space), {
    headers: { cookie },
  })).text()
  let form = parseHTML(page).document.querySelector('form:has(textarea)')!
  let body = new FormData()
  for (let input of form.querySelectorAll('input[type=hidden]')) {
    body.set(input.getAttribute('name')!, input.getAttribute('value')!)
  }
  body.set('say', 'a list of the chores')
  let sent = await k.at('yaks.app', form.getAttribute('action')!, {
    method: 'POST',
    body,
    headers: { cookie, origin: 'https://yaks.app' },
  })
  assertEquals(sent.status, 303)
  let to = sent.headers.get('location')!
  assertEquals(to, chatPath(space, to.split('/').at(-1)))
})

test('Settings and the app page move the front page and restore the dashboard', async () => {
  let { k, at: { homing: slug }, them } = world
  let at = managePath('settings', slug)
  let here = (await k.dir.space(slug))!
  let space = here.eid
  let site = (await k.dir.app(here, 'site'))!.eid
  let garden = (await k.dir.app(here, 'garden'))!.eid
  let chosen = async () =>
    parseHTML(
      await (await k.at(k.host, at, { headers: { cookie: them.cookie } }))
        .text(),
    )
      .document.querySelector('#your-home option[selected]')
      ?.getAttribute('value')
  let choose = (home: string) =>
    spaceAct(k, them, space, { spaceSettings: { home } })
  let appFrontPage = (
    app: string,
    home: boolean,
    who: Pick<typeof them, 'person' | 'cookie'> = them,
  ) => spaceAct(k, who, space, { appFrontPage: { app, home } })
  assertEquals(await chosen(), '')
  assertEquals((await choose('garden')).status, 200)
  assertEquals(await chosen(), 'garden')
  assertEquals((await appFrontPage(site, true)).status, 200)
  assertEquals(await chosen(), 'site')
  assertEquals((await appFrontPage(garden, false)).status, 200)
  assertEquals(await chosen(), 'site')
  assertEquals((await appFrontPage(site, false, await signIn(k))).status, 403)
  assertEquals((await appFrontPage(site, false)).status, 200)
  assertEquals(await chosen(), '')
  await choose('site')
  assertEquals((await choose('')).status, 200)
  assertEquals(await chosen(), '')
  let root = await k.at(`${slug}.yaks.app`, '/', {
    redirect: 'manual',
    headers: { cookie: them.cookie },
  })
  assertEquals(root.status, 200)
  assertStringIncludes(await root.text(), 'href="/garden/"')
  let dashboard = await k.at(k.host, dashboardPath(slug), {
    headers: { cookie: them.cookie },
  })
  assertEquals(dashboard.status, 200)
  assertStringIncludes(await dashboard.text(), 'data-dashboard-view=')
})

test('the front page is served at the space root', async () => {
  let { k, at: { front: jeff23 }, agent } = world
  await agent.tool('app_set', { space: jeff23, app: 'site', home: true })
  // A page written the way a site is: a relative image and stylesheet, and
  // a relative link to a place that is no file.
  let photo = '<svg xmlns="http://www.w3.org/2000/svg"/>'
  let page = '<!doctype html><html><head>' +
    '<link rel="stylesheet" href="style.css">' +
    '</head><body><h1>Her business</h1><img src="photo.svg">' +
    '<a href="about">About</a></body></html>'
  // And the files a site grants authority over its name with, and its
  // robots file, written and released with the rest (what each is for is
  // below).
  let claims = [
    '/.well-known/acme-challenge/token',
    '/.well-known/pki-validation/ca3.txt',
    '/.well-known/assetlinks.json',
    '/.well-known/apple-app-site-association',
    '/.well-known/apple-developer-merchantid-domain-association',
    '/.well-known/security.txt',
  ]
  let files = {
    'index.html': page,
    'photo.svg': photo,
    'style.css': 'h1 { color: peru }',
    'deep/note.txt': 'down a directory',
    'robots.txt': 'User-agent: *\nDisallow:',
    'sitemap.xml':
      `<urlset><url><loc>https://${jeff23}.yaks.app/about</loc></url></urlset>`,
    ...Object.fromEntries(claims.map((c) => [c.slice(1), 'the app said so'])),
  }
  await agent.tool('app_files', {
    space: jeff23,
    app: 'site',
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  })
  await agent.tool('app_deploy', { space: jeff23, app: 'site' })

  // Its owner is shown the same page, not the Dashboard, whose old address
  // here still leads to yaks.app.
  let owners = await k.at(`${jeff23}.yaks.app`, '/', {
    redirect: 'manual',
    headers: { cookie: world.them.cookie },
  })
  assertEquals(owners.status, 200)
  assertStringIncludes(await owners.text(), 'Her business')
  let old = await k.at(`${jeff23}.yaks.app`, '/_yaks', { redirect: 'manual' })
  await old.body?.cancel()
  assertEquals(
    old.headers.get('location'),
    `https://yaks.app${dashboardPath(jeff23)}`,
  )
  // The root is the app: 200 with its page, not a 302 into `/site/`.
  let root = await k.at(`${jeff23}.yaks.app`, '/', { redirect: 'manual' })
  assertEquals(root.status, 200)
  let served = await root.text()
  assertStringIncludes(served, '<h1>Her business</h1>')
  // Its reporter's doors are at the root as well — report.js reads them
  // off its tag, so the tag has to name the address the page was served at.
  assertStringIncludes(
    served,
    '<script data-yak-at="/" data-yak-version="1" data-yak-open=',
  )

  // The page's own relative URLs, resolved as a browser would and then
  // fetched — from the root, and from a pretty path under it, where a
  // relative URL would otherwise resolve against the page's depth.
  for (let at of ['/', '/about', '/deep/anything']) {
    let served = await k.at(`${jeff23}.yaks.app`, at)
    assertEquals(served.status, 200, at)
    let drawn = await served.text()
    assertStringIncludes(drawn, '<h1>Her business</h1>')
    for (
      let [href, want] of [
        ['photo.svg', photo],
        ['style.css', 'h1 { color: peru }'],
      ]
    ) {
      let to = resolves(drawn, at, href)
      let got = await k.at(`${jeff23}.yaks.app`, to)
      assertEquals(got.status, 200, `${at} -> ${to}`)
      assertEquals(await got.text(), want, to)
    }
  }
  // A file down a directory, and a root-absolute address a page might
  // carry: the front page answers for every path no app claims.
  for (let path of ['/style.css', '/deep/note.txt']) {
    assertEquals((await k.at(`${jeff23}.yaks.app`, path)).status, 200, path)
  }
  // Every path no app claims — except `/.well-known/`, which is the
  // platform's on a hostname of ours (@yaks/platform/routes `platform`). That is where a
  // site grants authority over its own name, and this name is not the
  // space's to grant on: `assetlinks.json` would hand a native Android app
  // the right to intercept URLs for `jeff.yaks.app`, and an
  // `acme-challenge` token would pass HTTP-01 at a public CA and yield a
  // trusted certificate for it. So the front page answers none of them,
  // however ordinary the file looks — the home app included, since it is
  // the app that would otherwise get them all.
  // domain_test.ts holds the other half: on a hostname one app owns
  // outright the name is theirs, so the authority is theirs to grant.
  for (let path of claims) {
    let r = await k.at(`${jeff23}.yaks.app`, path)
    assertEquals(r.status, 404, `${path} reached the app`)
    assertEquals((await r.text()).includes('the app said so'), false, path)
  }
  // `robots.txt` is about the whole host too and is still the app's, which
  // is the line the rule is actually drawn on: a robots file grants nobody
  // anything, and the site's face is the home app. It is the obvious thing
  // to sweep in beside the others, so it is held here on purpose.
  let robots = await k.at(`${jeff23}.yaks.app`, '/robots.txt')
  assertEquals(robots.status, 200)
  assertEquals(await robots.text(), 'User-agent: *\nDisallow:')
  let sitemap = await k.at(`${jeff23}.yaks.app`, '/sitemap.xml')
  assertEquals(sitemap.status, 200)
  assertEquals(await sitemap.text(), files['sitemap.xml'])
  // Under the app's own prefix it is a file like any other: a grant is read
  // at the root, and this is not the root.
  let own = await k.at(`${jeff23}.yaks.app`, '/site/.well-known/security.txt')
  assertEquals(own.status, 200)
  assertEquals(await own.text(), 'the app said so')
  // Its store's doors answer at the root too — named by the hostname and
  // nothing else, the way they are on a custom domain (domain_test.ts).
  let rows = await k.at(`${jeff23}.yaks.app`, '/api/graph')
  assertStringIncludes((await rows.json()).db, `do:${jeff23}/site.`)
  // But `/<x>/api/…` named an app that is not here: a page asking a store
  // at a wrong address hears a 404, never HTML it cannot parse.
  let missing = await k.at(`${jeff23}.yaks.app`, '/gone/api/query')
  assertEquals(missing.status, 404)
  assertEquals(await missing.json(), {
    error: { code: 'not_found', message: 'no app at that address' },
  })

  // Its own `/<app>/` forwards here rather than serving the same page at a
  // second address, and takes the query string with it.
  for (let at of ['/site', '/site/', '/site/?a=1']) {
    let sent = await k.at(`${jeff23}.yaks.app`, at, { redirect: 'manual' })
    assertEquals(sent.status, 302, at)
    assertEquals(
      sent.headers.get('location'),
      at.endsWith('?a=1') ? '/?a=1' : '/',
      at,
    )
    await sent.body?.cancel()
  }
  // Deeper under that prefix is no forward: a link someone holds to a file
  // lands on the file.
  let deep = await k.at(`${jeff23}.yaks.app`, '/site/deep/note.txt', {
    redirect: 'manual',
  })
  assertEquals(deep.status, 200)
  assertEquals(await deep.text(), 'down a directory')

  // Precedence, stated: the space's apps own the first path segment, and
  // the front page answers what is left. `/garden` is the garden app even
  // though the front page answers for any other path.
  let sibling = await k.at(`${jeff23}.yaks.app`, '/garden', {
    redirect: 'manual',
  })
  assertEquals(sibling.status, 302)
  assertEquals(sibling.headers.get('location'), '/garden/')
  assertEquals((await k.at(`${jeff23}.yaks.app`, '/garden/')).status, 404)

  // The front page moves, and the addresses move with it: the app that was
  // it serves at its own prefix again — no stale forward — and the root is
  // the new one's.
  await agent.tool('app_set', { space: jeff23, app: 'garden', home: true })
  let back = await k.at(`${jeff23}.yaks.app`, '/site/', {
    redirect: 'manual',
  })
  assertEquals(back.status, 200)
  assertStringIncludes(await back.text(), '<h1>Her business</h1>')
  assertStringIncludes(
    (await (await k.at(`${jeff23}.yaks.app`, '/api/graph')).json()).db,
    `do:${jeff23}/garden.`,
  )
})

// A browser asks every site for /favicon.ico, whether or not a page names an
// icon: a space answers it with the platform's, unless its own app has a file.
test('a space answers /favicon.ico with the platform icon', async () => {
  let { k, at } = world
  let icon = await k.at(`${at.bare}.yaks.app`, '/favicon.ico', {
    redirect: 'manual',
  })
  assertEquals(icon.status, 302)
  assertStringIncludes(icon.headers.get('location') ?? '', 'favicon-32')
})

// A private front page is for its members, but a stranger's browser still asks
// the host for /favicon.ico. It gets the platform's icon, not a sign-in page
// (T-4422).
test('a private front page answers a stranger’s /favicon.ico with the platform icon', async () => {
  let { k } = world
  let slug = unique('icon')
  let them = await seed(k, [{ slug, apps: ['site'] }])
  let agent = connector(k, them.cookie)
  await agent.tool('app_set', { space: slug, app: 'site', home: true })
  await agent.tool('app_deploy', { space: slug, app: 'site' })
  await agent.tool('app_set', { space: slug, app: 'site', access: 'private' })
  let icon = await k.at(slug + '.yaks.app', '/favicon.ico', {
    redirect: 'manual',
  })
  assertEquals(icon.status, 302)
  assertStringIncludes(icon.headers.get('location') ?? '', 'favicon-32')
})

// Every trip to the directory is a wait from wherever the request landed, so a
// dashboard page asks everything it can at once: who the person is, where they
// sit, the space with every app in it, and the rows of a page's own, by the
// walk to the space's address.
test('a space offers its public releases to crawlers on its own host', async () => {
  let { k, at, agent, them } = world
  let locations = async (space: string, headers?: HeadersInit) => {
    let host = `${space}.yaks.app`
    let robots = await k.at(host, '/robots.txt')
    assertEquals(robots.status, 200)
    let text = await robots.text()
    assertStringIncludes(text, 'Disallow: /*/api/')
    let map = new URL(/^Sitemap: (.+)$/m.exec(text)![1])
    assertEquals(map.href, `https://${host}/sitemap.xml`)
    let response = await k.at(map.host, map.pathname, { headers })
    assertEquals(response.status, 200)
    assertEquals(
      response.headers.get('content-type'),
      'application/xml; charset=utf-8',
    )
    let xml = await response.text()
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
  }
  assertEquals(await locations(at.shown, { cookie: them.cookie }), [
    `https://${at.shown}.yaks.app/`,
    `https://${at.shown}.yaks.app/recipes/`,
    `https://${at.shown}.yaks.app/recipes/llms.txt`,
  ])
  // A home app without crawler files gives way to the space's defaults.
  await agent.tool('app_files', {
    space: at.crawled,
    app: 'site',
    files: [{ path: 'index.html', content: '<h1>Hers</h1>' }],
  })
  await agent.tool('app_deploy', { space: at.crawled, app: 'site' })
  await agent.tool('app_set', { space: at.crawled, app: 'site', home: true })
  assertEquals(await locations(at.crawled), [
    `https://${at.crawled}.yaks.app/`,
    `https://${at.crawled}.yaks.app/llms.txt`,
  ])
  assertEquals(
    (await k.at(`${at.crawled}.yaks.app`, '/nothing.txt')).status,
    404,
  )
})

test('a private-only space hides its name and apps from crawlers by default', async () => {
  let { k, at: { quiet: slug }, agent } = world
  let host = `${slug}.yaks.app`
  let title = 'Private space title'
  await agent.tool('app_deploy', { space: slug, app: 'site' })
  await agent.tool('space_set', { space: slug, title })
  await agent.tool('app_set', { space: slug, app: 'site', access: 'private' })
  for (let home of [false, true]) {
    await agent.tool('app_set', { space: slug, app: 'site', home })
    let open = () => k.at(host, '/')
    let page = await open()
    assertEquals(page.status, 200)
    assertEquals(page.headers.get('x-robots-tag'), 'noindex')
    let body = await page.text()
    assert(!body.includes(title))
    assert(!body.includes('href="/site/"'))
    assert(!body.includes('Ask a space owner for access'))
    assertEquals((await k.at(host, '/sitemap.xml')).status, 404)
    assert(
      !(await (await k.at(host, '/robots.txt')).text()).includes('Sitemap:'),
    )
    await agent.tool('space_set', { space: slug, public_name: true })
    let named = await open()
    assertEquals(named.headers.get('x-robots-tag'), 'noindex')
    assertStringIncludes(await named.text(), title)
    assertEquals((await k.at(host, '/sitemap.xml')).status, 404)
    await agent.tool('space_set', { space: slug, public_name: false })
  }
})

test('the Operator landing sends its editor while the Builder is still reading the conversation', async () => {
  let { k, at: { trips: slug }, them: { cookie } } = world
  let builder = k.builder((await k.dir.space(slug))!.eid)
  let original = builder.fetch
  let conversation = Promise.withResolvers<void>()
  let requested: string[] = []
  builder.fetch = async (req) => {
    let path = new URL(req.url).pathname
    requested.push(path)
    if (path == '/api/query') await conversation.promise
    return original.call(builder, req)
  }
  try {
    let page = await k.at('yaks.app', chatPath(slug), {
      headers: { cookie, 'sec-fetch-mode': 'navigate' },
    })
    assertEquals(page.status, 200)
    let stream = page.body!.getReader()
    let first = new TextDecoder().decode((await stream.read()).value)
    let { document } = parseHTML(first)
    assert(document.querySelector('[data-operator-stream]'))
    assert(document.querySelector('#ask textarea[name=say]'))
    assertEquals(document.querySelector('script[data-operator-answer]'), null)
    assert(document.querySelector('[data-side-view]'))
    conversation.resolve()
    let tail = new TextDecoder().decode((await stream.read()).value)
    assertStringIncludes(tail, 'data-operator-answer')
    assertEquals((await stream.read()).done, true)
    assertEquals(requested.filter((p) => p.startsWith('/operator/')), [])
    assertEquals(requested.filter((p) => p == '/api/query').length, 1)
  } finally {
    conversation.resolve()
    builder.fetch = original
  }
})

test('the dashboard sends its frame while every Builder is still reading Updates', async () => {
  let { k, at: { trips, reached }, them: { cookie } } = world
  let held = Promise.withResolvers<void>()
  let counts: string[] = []
  let builders = await Promise.all([trips, reached].map(async (slug) => {
    let builder = k.builder((await k.dir.space(slug))!.eid)
    let original = builder.fetch
    builder.fetch = async (req) => {
      let path = new URL(req.url).pathname
      if (path == '/api/query') {
        if ((await req.clone().text()).includes(UPDATE_WAITING)) {
          counts.push(slug)
        }
        await held.promise
      }
      return original.call(builder, req)
    }
    return () => builder.fetch = original
  }))
  try {
    let page = await k.at('yaks.app', dashboardPath(trips), {
      headers: { cookie, 'sec-fetch-mode': 'navigate' },
    })
    assertEquals(page.status, 200)
    let stream = page.body!.getReader()
    let { document } = parseHTML(
      new TextDecoder().decode((await stream.read()).value),
    )
    assert(document.querySelector('[data-side-view]'))
    assertEquals(counts, [])
    held.resolve()
    while (!(await stream.read()).done);
  } finally {
    held.resolve()
    builders.forEach((restore) => restore())
  }
})

test('a dashboard page reads the directory in one trip', async () => {
  let { k, at: { trips: slug, reached: other }, them, agent } = world
  let { cookie } = them
  // Somebody else invited to the space and to an app, and another space's
  // Operator let in, so the People page and the Operator's settings have rows
  // of their own to name.
  let guest = await signIn(k)
  await agent.tool('member_add', { space: slug, email: guest.email })
  await agent.tool('member_add', {
    space: slug,
    email: guest.email,
    app: 'one',
  })
  let let_in = await pressPeople(k, them, slug, 'operatorAdmit', {
    operator: (await k.dir.space(other))!.eid,
    role: 'viewer',
  })
  assertEquals(let_in, { status: 200, said: 'Saved.' })
  let timing = async (path: string) => {
    await k.settled()
    let page = await k.at('yaks.app', path, { headers: { cookie } })
    await page.body?.cancel()
    assertEquals(page.status, 200)
    return page.headers.get('server-timing') ?? ''
  }
  let trips = async (path: string) =>
    /hops;dur=(\d+)/.exec(await timing(path))?.[1]
  for (
    let view of [
      'apps',
      'new',
      'settings',
      'billing',
      'trash',
      'connections',
      'domains',
    ] as const
  ) {
    assertEquals(await trips(managePath(view, slug)), '1', view)
  }
  // People also reads roles from the app with the guest's grant.
  let people = await timing(managePath('people', slug))
  assertEquals(/hops;dur=(\d+)/.exec(people)?.[1], '2')
  assertMatch(people, /directory_wait;dur=\d+/)
  assertMatch(people, /store_wait;dur=\d+/)
  // The dashboard's preferences come from the directory. The browser reads
  // the persona through the page graph after those preferences are available.
  let settings = await timing(managePath('operator', slug))
  assertEquals(/hops;dur=(\d+)/.exec(settings)?.[1], '1')
  // An explicit browser open sends the editor before the conversation.
  let opening = await k.at('yaks.app', chatPath(slug) + '?conversation=1', {
    headers: { cookie, 'sec-fetch-mode': 'navigate' },
  })
  assertEquals(opening.status, 200)
  let stream = opening.body!.getReader()
  let first = new TextDecoder().decode((await stream.read()).value)
  let shell = parseHTML(first).document
  let pending = shell.querySelector('[data-operator-opening]')!
  assert(pending.hasAttribute('data-operator-stream'))
  let early = shell.querySelector('#ask textarea[name=say]')!
  assert(early && !early.hasAttribute('readonly'))
  assertEquals(shell.querySelector('script[data-operator-answer]'), null)
  let tail = parseHTML(new TextDecoder().decode((await stream.read()).value))
    .document
  assertEquals((await stream.read()).done, true)
  let streamed = parseHTML(
    JSON.parse(
      tail.querySelector('script[data-operator-answer]')!.textContent!,
    ),
  ).document
  assertEquals(
    streamed.querySelector('#ask textarea')?.closest('[data-early-draft]')
      ?.getAttribute('data-key'),
    early.closest('[data-early-draft]')?.getAttribute('data-key'),
  )
  assertEquals(
    streamed.querySelector('[data-operator-opening]'),
    null,
  )
  let script = streamed.querySelector('script[data-operator-chat]')!
  assertMatch(script.textContent!, /act: 'opened'/)
  // Pending, and silent, until its script mounts the conversation.
  let mount = streamed.querySelector(
    `[data-operator-mount="${script.getAttribute('data-operator-chat')}"]`,
  )!
  assertEquals(mount.getAttribute('data-yak-loading'), 'chat')
  assert(
    mount.querySelector('[data-yak-loading-words]')!.hasAttribute('hidden'),
  )
  let path = pending.getAttribute('data-operator-opening')!
  let drawn = await k.at('yaks.app', path, { headers: { cookie } })
  let chat = drawn.headers.get('server-timing') ?? ''
  assert(
    parseHTML(await drawn.text()).document.querySelector(
      'script[data-operator-chat]',
    ),
  )
  assertEquals(/hops;dur=(\d+)/.exec(chat)?.[1], '2')
  assertMatch(chat, /operator_wait;dur=\d+/)
  let plain = pending.querySelector('noscript a')!.getAttribute('href')!
  let withoutScript = await k.at('yaks.app', plain, {
    headers: { cookie, 'sec-fetch-mode': 'navigate' },
  })
  assert(
    parseHTML(await withoutScript.text()).document.querySelector(
      'script[data-operator-chat]',
    ),
  )
  // A kept picture's fetch reads the page whole before writing it, so it
  // gets the conversation in place, never a frame that draws it after.
  let whole = parseHTML(
    await (await k.at('yaks.app', chatPath(slug), {
      headers: { cookie, 'sec-fetch-mode': 'same-origin', [FRESH]: '1' },
    })).text(),
  ).document
  assert(whole.querySelector('script[data-operator-chat]'))
  assertEquals(whole.querySelector('[data-operator-opening]'), null)
  // A page of the person's own asks only about them, at once.
  for (let view of ['profile', 'shared'] as const) {
    assertEquals(await trips(managePath(view)), '1', view)
  }
  // Their own space's connections also say which outside services hold a
  // grant from them, asked beside the directory's reads, once, and the wait
  // on them is said.
  let own = await k.at('yaks.app', managePath('connections'), {
    headers: { cookie },
  })
  await own.body?.cancel()
  let at = new URL(own.headers.get('location')!, 'https://yaks.app')
  let said = await timing(at.pathname)
  assertEquals(/hops;dur=(\d+)/.exec(said)?.[1], '1')
  assertMatch(said, /oauth_wait;dur=\d+/)
})

// A space with no front page answers its bare address from the one read that
// routed it: its listing to a stranger, and its Dashboard to its owner.
test("a space's listing reads the directory in one trip", async () => {
  let { k, at: { shown: slug }, them: { cookie } } = world
  for (let headers of [{}, { cookie }] as Record<string, string>[]) {
    await k.settled()
    let page = await k.at(`${slug}.yaks.app`, '/', {
      headers,
      redirect: 'manual',
    })
    assertEquals(page.status, 200)
    assertStringIncludes(await page.text(), 'href="/recipes/"')
    assertEquals(
      /hops;dur=(\d+)/.exec(page.headers.get('server-timing') ?? '')?.[1],
      '1',
    )
  }
})

test('the selector tells an editor they are a member of the shared space', async () => {
  let { k, at: { whose: slug }, them, agent } = world
  let guest = await signIn(k)
  await agent.tool('member_add', {
    space: slug,
    email: guest.email,
    role: 'editor',
  })
  await accepted(k, guest.email, guest.cookie)
  let rows = async (cookie: string) => {
    await k.settled()
    let page = await k.at('yaks.app', managePath('profile'), {
      headers: { cookie },
    })
    return parseHTML(await page.text()).document
      .querySelector(`[data-space-choice="${slug}"]`)?.textContent ?? ''
  }
  assert((await rows(them.cookie)).includes(slug))
  assert(!(await rows(them.cookie)).includes('You’re a member'))
  assert((await rows(guest.cookie)).includes('You’re a member'))
})
