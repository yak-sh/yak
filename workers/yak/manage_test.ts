// A space at the apex (T-39354, T-140507): its address opens a chat with its
// Operator, its settings are behind Manage, reachable whatever app owns its
// front page, and the dashboard's old addresses move there. These requests
// use the browser's cookie and form paths, including the boundaries that keep
// another person, and another page, from changing this account.
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import {
  accepted,
  client,
  connector,
  fresh,
  kernel,
  meta,
  onPlus,
  owned,
  saveAccount,
  signedIn,
  signIn,
  spaceAct,
  unique,
} from './probe.ts'
import {
  admits,
  chatPath,
  dashboardPath,
  LOGOUT,
  MANAGE,
  managePath,
  type Setting,
  type SpaceView,
  talkPath,
  windowPath,
} from '@yaks/platform/routes'
import { WAKE } from '@yaks/store/door'
import { DASHBOARD, WHO } from '@yaks/dashboard/site-nav'
import { ACCOUNT_SIDECAR_FOLD, APP_SIDECAR_FOLD } from '@yaks/platform/names'
import { type CanvasSlot, SLOT } from '@yaks/operator/app-canvas-view'
import { AHEAD, FRAME, NAVIGATE } from '@yaks/ui/navigate'
import { system } from '@yaks/fp'
import { parseHTML } from 'linkedom'
import { mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { fetch as directoryFetch } from './directory.ts'

// Who opens which of a space's pages: its owners its settings, everyone who
// may change it its Operator's pages and the rest of them sent there, every
// member its tasks, and nobody else anything.
test("a space's pages are opened, or sent on, by the role of who asks", () => {
  let SETTINGS: SpaceView[] = [
    'apps',
    'new',
    'people',
    'connections',
    'visits',
    'selling',
    'billing',
    'domains',
    'settings',
    'trash',
  ]
  let TALK: SpaceView[] = [
    'operator',
    'dashboard',
    'updates',
    'matches',
    'versions',
  ]
  type Gate = ReturnType<typeof admits>
  let opened = (
    role: Parameters<typeof admits>[1],
    trashed = false,
    reading = true,
  ) =>
    [SETTINGS, TALK, ['tasks'] as SpaceView[]].map((views) => [
      ...new Set(views.map((v) => admits(v, role, { trashed, reading }))),
    ])
  let cases: [string, ReturnType<typeof opened>, Gate[][]][] = [
    ['owner', opened('owner'), [['page'], ['page'], ['page']]],
    ['owner, trashed', opened('owner', true), [['restore'], ['restore'], [
      null,
    ]]],
    ['editor', opened('editor'), [['operator'], ['page'], ['page']]],
    ['editor pressing', opened('editor', false, false), [[null], ['page'], [
      'page',
    ]]],
    ['editor, trashed', opened('editor', true), [[null], [null], [null]]],
    ['viewer', opened('viewer'), [[null], [null], ['page']]],
    ['nobody', opened(null), [[null], [null], [null]]],
  ]
  for (let [who, got, want] of cases) assertEquals(got, want, who)
})

// One space, built as the file loads: a homepage app, a private one, one to
// discard, and one that held `manage` before the name was reserved.
let k = await kernel()
let them = await signIn(k)
let slug = them.email.split('@')[0]
let host = `${slug}.yaks.app`
let agent = connector(k, them.cookie)
let dir = meta(k)
let get = (path: string, cookie = them.cookie) =>
  k.at('yaks.app', path, { redirect: 'manual', headers: { cookie } })
let post = (
  path: string,
  fields: Record<string, string>,
  cookie = them.cookie,
  origin = 'https://yaks.app',
) =>
  k.at('yaks.app', path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie,
      origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(fields),
  })
let at = (path: string) =>
  k.at(host, path, { headers: { cookie: them.cookie } })
let to = (path: string) => `https://yaks.app${path}`
let title = async () => {
  let [person] = await dir.query(`.entity.eid=${them.person}&?doc`)
  return (person.doc as { title: string }).title
}
let home = chatPath(slug)
let apps = managePath('apps', slug)
let settings = managePath('settings', slug)
let profile = managePath('profile')

for (let app of ['site', 'private-notes', 'discarded']) {
  await agent.tool('app_new', { space: slug, slug: app, title: app })
}
// `manage` is reserved now (directory.ts RESERVED), and an app that held the
// name before that keeps it: made under another slug, then renamed in the
// directory the way it stood before the reservation.
let held = String(
  (await agent.answer('app_new', { space: slug, slug: 'held', title: 'held' }))
    .value?.eid,
)
await dir.apply([{ entity: { eid: held }, app: { slug: 'manage' } }])
await agent.tool('app_set', { space: slug, app: 'site', home: true })
await agent.tool('app_set', {
  space: slug,
  app: 'private-notes',
  access: 'private',
})
for (
  let [app, page] of [
    ['site', '<!doctype html><h1>My front page</h1>'],
    ['manage', '<!doctype html><h1>My manage app</h1>'],
  ]
) {
  await (await client(k, host, app, them.cookie).put('/index.html', page))
    .body?.cancel()
  await agent.tool('app_deploy', { space: slug, app })
}
let other = await signIn(k)
// Other spaces the person owns, which the side's picker offers on each page.
let switches = ['connections', 'settings', 'new'].flatMap((
  page,
) => [`${page}-switch-a`, `${page}-switch-b`])
for (let space of ['chat-switch-a', ...switches]) {
  await owned(k, them.person, space)
}

// Each page of the person's as it is first drawn, before any case presses
// anything: the cases reading one share its drawing.
let first = new Map<
  string,
  Promise<{ status: number; html: string; document: Document }>
>()
let drawn = (path: string) => {
  let page = first.get(path)
  if (!page) {
    first.set(
      path,
      page = get(path).then(async (r) => {
        let html = await r.text()
        return { status: r.status, html, document: parseHTML(html).document }
      }),
    )
  }
  return page
}

test('a space’s own address is its apps’, all of it', async () => {
  assertStringIncludes(await (await at('/')).text(), '<h1>My front page</h1>')
  assertStringIncludes(
    await (await at('/manage/')).text(),
    '<h1>My manage app</h1>',
  )
})

test('the apex opens the space’s Dashboard, whose Operator and Manage are under it', async () => {
  let first = await get(MANAGE)
  assertEquals(first.status, 302)
  assertEquals(first.headers.get('location'), to(dashboardPath(slug)))
  // The space's own address is its Dashboard (T-3702), its Operator's new
  // chat is under it, and Manage is its settings (D-473).
  assertEquals(home, `/${slug}/operator`)
  let dashboard = await get(dashboardPath(slug))
  assertEquals(dashboard.status, 200)
  assert(
    parseHTML(await dashboard.text()).document.querySelector(
      '.Talk_View:not([hidden]) [data-dashboard-view]',
    ),
  )
  let landed = await drawn(home)
  assertEquals(landed.status, 200)
  let { document } = landed
  assert(document.querySelector('.Talk [data-conversation]'))
  assertEquals(
    [...document.querySelectorAll('a')].find((a) => a.textContent == 'Manage')
      ?.getAttribute('href'),
    apps,
  )
  assertStringIncludes(
    (await drawn(apps)).html,
    `href="https://${host}/private-notes/"`,
  )
  assertEquals((await get(`${MANAGE}/${slug}/missing`)).status, 404)
  // A name no space holds is nothing, and none may take a name the apex
  // serves a page at.
  assertEquals((await get('/no-such-space')).status, 404)
  assertEquals((await get(`/${slug}/apps`)).status, 404)
  await assertRejects(
    () => agent.answer('space_new', { slug: 'gallery', title: 'Gallery' }),
    Error,
    'kept for yaks.app itself',
  )
  let login = await k.at('yaks.app', MANAGE, { redirect: 'manual' })
  assertEquals(login.status, 303)
  assertEquals(
    new URL(login.headers.get('location')!).searchParams.get('return'),
    to(MANAGE),
  )
  await login.body?.cancel()
})

// A kernel of the file's own, for what the shared one cannot show, booted as
// the file loads: its clock held, so a case cools a wake's window at once; a
// key for a payment provider, as a platform taking sellers holds; and every
// read of its directory, in order.
let now = Date.now()
let reads: string[] = []
let site = await fresh({ STRIPE_KEY: 'sk_test_side' }, (env) => {
  env.CLOCK = { ...system, now: () => now }
  env.DIRECTORY = {
    fetch: (req) => {
      if (req.method == 'GET') reads.push(new URL(req.url).pathname)
      return directoryFetch(req, env)
    },
  }
})

// A person of their own on `site`, and their space's Operator's wakes.
let wakeProbe = async () => {
  let person = await signIn(site)
  let slug = person.email.split('@')[0]
  let builder = site.builder((await site.dir.space(slug))!.eid)
  await site.settled()
  let wakes = 0
  let fetch = builder.fetch.bind(builder)
  builder.fetch = (r) => (new URL(r.url).pathname == WAKE && wakes++, fetch(r))
  let cool = () => void (now += 10_000)
  return {
    slug,
    cool,
    signInAgain: () => signIn(site, person.email),
    wakes: () => wakes,
    ask: async (path: string, cookie = person.cookie) => {
      let answer = await site.at('yaks.app', path, {
        redirect: 'manual',
        headers: { cookie },
      })
      await site.settled()
      return answer
    },
  }
}

test('signing in again does not wake the Operator before the destination needs it', async () => {
  let { cool, signInAgain, wakes } = await wakeProbe()
  cool()
  await signInAgain()
  assertEquals(wakes(), 0)
})

test('the apex and a space’s pages share a speculative Operator wake', async () => {
  let { slug, ask, cool, wakes } = await wakeProbe()
  let apps = managePath('apps', slug)
  await (await ask(MANAGE)).body?.cancel()
  await (await ask(apps)).body?.cancel()
  assertEquals(wakes(), 1)
  cool()
  await (await ask(MANAGE, '')).body?.cancel()
  assertEquals(wakes(), 1)
  await (await ask(apps)).body?.cancel()
  assertEquals(wakes(), 2)
})

test('the home sign-in check opts into waking only the signed-in Operator', async () => {
  let { slug, ask, wakes } = await wakeProbe()
  let who = async (path: string, cookie?: string) => {
    let { signedIn, dashboard } = await (await ask(path, cookie)).json()
    return { signedIn, dashboard, wakes: wakes() }
  }
  let opening = `${WHO}?${DASHBOARD}`
  assertEquals(await who(opening, ''), {
    signedIn: false,
    dashboard: undefined,
    wakes: 0,
  })
  assertEquals(await who(WHO), {
    signedIn: true,
    dashboard: undefined,
    wakes: 0,
  })
  assertEquals(await who(opening), {
    signedIn: true,
    dashboard: dashboardPath(slug),
    wakes: 1,
  })
})

// Where the dashboard was, letters and answers still send people: each page
// moves to its own, the space in the path, the rest of the query kept, and a
// form posted there kept a form.
let ID = '0b5e6a52-3c1d-4f2e-9a8b-7c6d5e4f3a2b'
test('a space’s pages share a frame, so a press on another draws its heading at once', async () => {
  let { document } = await drawn(managePath('connections', slug))
  let frame = document.querySelector(`template[data-frame="/manage/${slug}"]`)
  assertEquals(
    frame?.innerHTML.includes(`>${slug}<`) &&
      !!document.querySelector(`a[data-hold][href="/manage/${slug}/apps"]`),
    true,
  )
})

test('a space’s chat pages share a frame, so a press on another conversation draws at once', async () => {
  let { document } = await drawn(home)
  let under = chatPath(slug, '').replace(/\/$/, '')
  let frame = document.querySelector<HTMLTemplateElement>(
    `#content > template[${FRAME}~="${under}"]`,
  )?.content
  assertEquals(
    frame?.querySelector('[role="status"]')?.textContent,
    'Loading…',
  )
})

test('a chat page draws its frame at once for another space’s Operator, as its space picker opens it', async () => {
  let other = 'chat-switch-a'
  let { document } = await drawn(home)
  let path = chatPath(other)
  assert(document.querySelector(`a[data-space-choice][href="${path}"]`))
  assertEquals(
    document.querySelector<HTMLTemplateElement>(
      `#content > template[${FRAME}~="${path}"]`,
    )?.content.querySelector('[role="status"]')?.textContent,
    'Loading…',
  )
})

test('a space’s chat pages hold Manage’s frame, so a press on Manage draws at once', async () => {
  let { document } = await drawn(home)
  let frames = [
    ...document.querySelectorAll<HTMLTemplateElement>(
      `#content > template[${FRAME}]`,
    ),
  ]
  let apps = managePath('apps', slug)
  let first = frames.find((t) =>
    t.getAttribute(FRAME)!.split(' ').some((p) => apps.startsWith(`${p}/`))
  )?.content
  assertEquals(
    [
      first?.querySelector('.Desk_Head')?.textContent?.includes(slug),
      first?.querySelector('[role="status"]')?.textContent,
      !!document.querySelector(`a[data-hold][href="${apps}"]`),
    ],
    [true, 'Loading…', true],
  )
})

// The frame a press on `to` draws from the page at `from`, as navigate's
// `frameOf` finds it: the first whose path holds `to`.
let frameFrom = async (from: string, to: string) => {
  let { document } = await drawn(from)
  return [...document.querySelectorAll<HTMLTemplateElement>(
    `#content template[${FRAME}]`,
  )].find((t) =>
    t.getAttribute(FRAME)!.split(' ').some((p) => to.startsWith(`${p}/`))
  )?.content
}

test('every signed-in page holds the person’s own pages’ frame, so a press on one draws at once', async () => {
  let friends = managePath('friends')
  for (let from of [managePath('billing', slug), profile, home]) {
    let frame = await frameFrom(from, friends)
    assertEquals(
      [
        frame?.querySelector('.Desk_Head')?.textContent?.includes(
          'Your account',
        ),
        frame?.querySelector('[role="status"]')?.textContent,
      ],
      [true, 'Loading…'],
      from,
    )
  }
})

test('the person’s own pages name the side’s space over a press on its pages', async () => {
  let frame = await frameFrom(profile, apps)
  assertEquals(frame?.querySelector('.Desk_Head')?.textContent, slug)
})

test('Manage uses the platform icons for a space that has a logo', async () => {
  let slug = 'branded-space'
  let eid = await owned(k, them.person, slug)
  await dir.apply([{
    entity: { eid },
    space_logo: { sha: 'a'.repeat(64), type: 'image/png' },
  }])
  let page = await get(managePath('settings', slug))
  assertEquals(page.status, 200)
  let { document } = parseHTML(await page.text())
  for (
    let [rel, name] of [['icon', 'favicon-32'], [
      'apple-touch-icon',
      'apple-touch-icon',
    ]]
  ) {
    let links = [...document.querySelectorAll(`link[rel~="${rel}"]`)]
    assertEquals(links.length, 1)
    assertStringIncludes(links[0].getAttribute('href')!, `/${name}.`)
  }
})

// A page's contents list as it arrives, before any script: whether it shows,
// and each entry's words where its heading is the anchor it links to.
let arrives = async (path: string) => {
  let { document } = await drawn(path)
  let nav = document.querySelector('.Desk_Contents') as HTMLElement
  let entries = [...nav.querySelector('.Contents_List')!.querySelectorAll('a')]
    .map((a) =>
      document.getElementById(a.getAttribute('href')!.slice(1))?.textContent ==
        a.textContent &&
      a.textContent
    )
  return { shown: !nav.hidden, entries }
}

test('a page arrives with its contents filled, beside it only once it has a few sections', async () => {
  assertEquals(await arrives(settings), {
    shown: true,
    entries: ['Logo', 'General', 'Face recognition', 'Delete this space'],
  })
  assertEquals(await arrives(managePath('billing', slug)), {
    shown: false,
    entries: ['Plan', 'This month'],
  })
})

// A space picker opens the same page in another owned space: its frame
// draws at once, never the old space's rows.
let switchFrames = (page: Setting, opens: Setting, title: string) =>
  test(`${title} offers a loading frame for its other owned spaces`, async () => {
    let targets = [`${page}-switch-a`, `${page}-switch-b`]
    let { status, document } = await drawn(managePath(page, slug))
    assertEquals(status, 200)
    for (let target of targets) {
      let path = managePath(opens, target)
      assert(document.querySelector(`a[data-space-choice][href="${path}"]`))
      let loading = document.querySelector<HTMLTemplateElement>(
        `template[${FRAME}~="${path}"]`,
      )?.content
      assertEquals(loading?.querySelector('h1')?.textContent, title)
      assertEquals(
        loading?.querySelector('[role="status"]')?.textContent,
        `Loading ${title.toLowerCase()}…`,
      )
      assert(!loading?.querySelector(`[data-view="${opens}"]`))
    }
  })
switchFrames('connections', 'connections', 'Connections')
switchFrames('settings', 'settings', 'Space settings')
switchFrames('new', 'apps', 'Apps')

test('an app alone in the window frames its own address under a way back to the Dashboard', async () => {
  let res = await get(windowPath(slug, 'site/notes?q=tea')!)
  assertEquals(res.status, 200)
  let { document } = parseHTML(await res.text())
  assertEquals(
    document.querySelector('iframe.AppWindow_Frame')?.getAttribute('src'),
    `https://${host}/site/notes?q=tea`,
  )
  assertEquals(
    document.querySelector('.AppWindow_Back')?.getAttribute('href'),
    dashboardPath(slug),
  )
})

test('the dashboard’s old addresses move to their pages', async () => {
  let billing = `/manage/${slug}/billing?paid=1`
  for (
    let [from, was, now, method] of [
      [host, '/_yaks', dashboardPath(slug)],
      [host, '/_yaks/', dashboardPath(slug)],
      [host, '/_yaks/billing?paid=1', billing],
      ['yaks.app', `/manage/billing?space=${slug}&paid=1`, billing],
      ['yaks.app', '/manage/settings', `/manage/${slug}/settings`],
      ['yaks.app', '/manage/connect', managePath('agents')],
      [
        'yaks.app',
        `/manage/people?space=${slug}`,
        `/manage/${slug}/people`,
        'POST',
      ],
      // The Operator's pages moved to the space's own address (D-473).
      ['yaks.app', `/manage/${slug}?app=site`, `${home}?app=site`],
      ['yaks.app', `/manage/${slug}/operator/new`, home],
      ['yaks.app', `/manage/${slug}/operator/${ID}`, chatPath(slug, ID)],
      [
        'yaks.app',
        `/manage/${slug}/updates`,
        talkPath('updates', slug),
        'POST',
      ],
      // The chat moved under the space's address (T-3702): a link to a
      // conversation from before still opens it.
      ['yaks.app', `/${slug}?app=site`, `${home}?app=site`],
      ['yaks.app', `/${slug}/${ID}`, chatPath(slug, ID)],
      ['yaks.app', `/${slug}/dashboard`, dashboardPath(slug)],
      ['yaks.app', '/manage/updates?waiting', '/updates?waiting'],
      ['yaks.app', `/manage/updates?space=${slug}`, `/updates?space=${slug}`],
      ['yaks.app', `/updates?space=${slug}`, talkPath('updates', slug)],
    ]
  ) {
    let res = await k.at(from, was, {
      method,
      redirect: 'manual',
      headers: { cookie: them.cookie, origin: 'https://yaks.app' },
    })
    await res.body?.cancel()
    assertEquals(
      [res.status, res.headers.get('location')],
      [method ? 308 : 301, to(now)],
      was,
    )
  }
  assertEquals((await k.at(host, '/_yaks/missing')).status, 404)
})

test('an icon linked from the setup page downloads from the apex', async () => {
  let setup = await (await get(managePath('agents'))).text()
  let icon = new URL(/href="([^"]+)" download="yaks-app.png"/.exec(setup)![1])
  let download = await k.at(icon.hostname, icon.pathname)
  assertEquals(
    download.headers.get('content-disposition'),
    'attachment; filename="yaks-app.png"',
  )
  assert((await download.arrayBuffer()).byteLength < 10_000)
})

test('Agents reads the person’s grants in its first directory trip', async () => {
  await (await get(managePath('agents'))).body?.cancel()
  let page = await get(managePath('agents'))
  await page.body?.cancel()
  assertStringIncludes(page.headers.get('server-timing') ?? '', 'hops;dur=1,')
})

test('the name is the person’s, saved on their Profile', async () => {
  let named = await saveAccount(k, them, { name: 'Dana' })
  assertEquals(named.status, 200)
  assertEquals((await named.json())[0].account.name, 'Dana')
  assertEquals(await title(), 'Dana')
  assertStringIncludes(await (await get(profile)).text(), 'value="Dana"')
})

// The side collapses to a rail of its icons (T-151458): the choice is the
// person's, kept on their row, so every settings page of theirs draws it;
// each icon keeps its name as its title and its words. The Operator's page
// draws the same side, folded the same.
test('the side collapses to its icons on every settings page, and opens again', async () => {
  let fold = (sidebar: string, back: string, accept = 'text/html') =>
    k.at('yaks.app', profile, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie: them.cookie,
        origin: 'https://yaks.app',
        accept,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ sidebar, back }),
    })
  let drawn = async (path: string) =>
    parseHTML(await (await get(path)).text()).document
  let people = managePath('people', slug)
  let folded = await fold('collapsed', people)
  assertEquals(folded.status, 303)
  assertEquals(folded.headers.get('location'), to(people))
  for (let path of [people, profile, chatPath(slug)]) {
    let page = await drawn(path)
    assert(page.querySelector('#menu.Sidebar-rail'), path)
    let links = [...page.querySelectorAll('#menu .SideNav_Link')]
    assert(links.length > 3, path)
    for (let a of links) {
      let label = a.querySelector('.SideNav_Label')?.textContent
      assert(a.closest('.SideNav')!.classList.contains('SideNav-rail'), label)
      assert(
        a.querySelector('.Icon, img, .Identity_Avatar'),
        `${label} has an icon`,
      )
      assertEquals(a.getAttribute('data-tip'), label)
    }
    let button = page.querySelector('#menu .Sidebar_Folder')!
    assertEquals(button.getAttribute('aria-expanded'), 'false')
    assertEquals(button.getAttribute('aria-label'), 'Expand the sidebar')
  }
  // As the page's script sends it: kept, and nothing more drawn.
  let opened = await fold('open', people, '*/*')
  assertEquals(opened.status, 204)
  let page = await drawn(people)
  assertEquals(page.querySelector('#menu.Sidebar-rail'), null)
  assertEquals(page.querySelector('#menu .SideNav-rail'), null)
  // A form never sends the person off these pages.
  for (let back of ['https://elsewhere.test/manage', '/help']) {
    assertEquals(
      (await fold('open', back)).headers.get('location'),
      to(profile),
    )
  }
})

let secondBrowser = await signIn(k, them.email)

test('the pill fold follows the person between platform pages and hosted apps', async () => {
  let save = (
    hostname: string,
    path: string,
    cookie: string,
    tucked: boolean,
  ) =>
    k.at(hostname, path, {
      method: 'POST',
      headers: {
        cookie,
        origin: `https://${hostname}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ person: them.person, tucked }),
    })
  let shown = async (response: Promise<Response>, selector: string) => {
    let page = await response
    assertEquals(page.status, 200)
    let pill = parseHTML(await page.text()).document.querySelector(selector)
    assert(pill, selector)
    return pill
  }
  let platform = (path: string, cookie = secondBrowser.cookie) =>
    shown(get(path, cookie), '#sidecar')
  let hosted = (path: string) =>
    shown(
      k.at(host, path, { headers: { cookie: secondBrowser.cookie } }),
      'script[data-yak-sidecar]',
    )

  let hidden = await save('yaks.app', ACCOUNT_SIDECAR_FOLD, them.cookie, true)
  assert(hidden.ok, await hidden.text())
  let shared = await get(ACCOUNT_SIDECAR_FOLD, secondBrowser.cookie)
  assertEquals(shared.headers.get('cache-control'), 'private, no-store')
  let { person, tucked } = await shared.json()
  assertEquals({ person, tucked }, { person: them.person, tucked: true })
  assertEquals((await get(ACCOUNT_SIDECAR_FOLD, '')).status, 401)
  for (let path of [profile, home, apps]) {
    let pill = await platform(path)
    assert(pill.hasAttribute('data-tucked'), path)
    assertEquals(
      pill.querySelector('.Sidecar_Yak')?.getAttribute('aria-expanded'),
      'false',
    )
  }
  for (let path of ['/', '/manage/']) {
    assertEquals(
      (await hosted(path)).getAttribute('data-sidecar-fold'),
      'true',
    )
  }
  assert(!(await platform(profile, other.cookie)).hasAttribute('data-tucked'))
  let anotherPerson = await save(
    'yaks.app',
    ACCOUNT_SIDECAR_FOLD,
    other.cookie,
    false,
  )
  assertEquals(anotherPerson.status, 409)
  assert((await platform(profile)).hasAttribute('data-tucked'))

  let opened = await save(
    host,
    `/manage/api/${APP_SIDECAR_FOLD}`,
    secondBrowser.cookie,
    false,
  )
  assert(opened.ok, await opened.text())
  assert(!(await platform(profile, them.cookie)).hasAttribute('data-tucked'))
  assertEquals((await hosted('/')).getAttribute('data-sidecar-fold'), 'false')
})

// What sits at the right of the conversation (frame.ts `Aside`) is put away
// and opened again by its toggle: the choice is the person's, kept on their
// row, so every page of theirs draws it so.
test('the aside is put away and opened again, and every page keeps it', async () => {
  let chat = chatPath(slug)
  let drawn = async () => {
    let { document } = parseHTML(await (await get(chat)).text())
    let button = document.querySelector('.Frame_Bar .Frame_AsideFolder')!
    return [
      document.querySelector('#aside')!.closest('.Shell')!.classList
        .contains('Shell-shut'),
      button.getAttribute('aria-expanded'),
      button.getAttribute('aria-label'),
    ]
  }
  assertEquals(await drawn(), [false, 'true', 'Hide the conversation panel'])
  let shut = await keepAside({ aside: 'shut', back: chat })
  assertEquals(shut.status, 303)
  assertEquals(shut.headers.get('location'), to(chat))
  assertEquals(await drawn(), [true, 'false', 'Show the conversation panel'])
  await keepAside({ aside: 'open', back: chat })
  assertEquals(await drawn(), [false, 'true', 'Hide the conversation panel'])
})

// Its edge dragged (frame.ts `grip`, @yaks/ux/resize) keeps the width on the
// person's row, which every page draws, and the fold leaves alone; a width
// of nothing gives it back the page's own.
test('the aside keeps the width its edge was dragged to on every page', async () => {
  let drawn = async (path: string) => {
    let { document } = parseHTML(await (await get(path)).text())
    let grip = document.querySelector('.Frame_Grip')!
    return [
      document.querySelector('#aside')!.getAttribute('style'),
      grip.getAttribute('role'),
      grip.getAttribute('aria-controls'),
      grip.getAttribute('aria-valuenow'),
    ]
  }
  let chat = chatPath(slug)
  assertEquals(await drawn(chat), [null, 'separator', 'aside', null])
  let kept = await keepAside({ aside_width: '432' }, '*/*')
  assertEquals(kept.status, 204)
  let wide = ['--shell-aside:432px', 'separator', 'aside', '432']
  assertEquals(await drawn(chat), wide)
  await keepAside({ aside: 'shut', back: chat })
  await keepAside({ aside: 'open', back: chat })
  assertEquals(await drawn(chat), wide)
  await keepAside({ aside_width: '' }, '*/*')
  assertEquals(await drawn(chat), [null, 'separator', 'aside', null])
})

// What the aside's toggle and grip send to keep how the person has it.
let keepAside = (body: Record<string, string>, accept = 'text/html') =>
  k.at('yaks.app', profile, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: them.cookie,
      origin: 'https://yaks.app',
      accept,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(body),
  })

// The space's Settings: its address and homepage, its name, and the way to
// delete it; none of it the person's own name.
test('a space’s Settings save its address and its name through the page graph', async () => {
  let name = await title()
  let space = (await dir.query(`.space.slug=${slug}`))[0].entity.eid
  let page = (await drawn(settings)).html
  assertStringIncludes(page, `data-save="${settings}"`)
  assertStringIncludes(page, `href="https://yaks.app/space/${slug}/delete"`)
  assertStringIncludes(page, `href="${managePath('trash', slug)}"`)
  let save = (change: Record<string, unknown>) =>
    spaceAct(k, them, space, { spaceSettings: change })
  assertEquals((await save({ slug })).status, 200)
  let refused = await save({ slug: 'Not An Address' })
  assertEquals(refused.status, 400)
  assertStringIncludes((await refused.json()).message, 'lowercase letters')
  await save({ title: 'Peterson Reunion 2027', slug })
  let { document } = parseHTML(await (await get(settings)).text())
  assertEquals(
    document.querySelector('input[name=title][maxlength="60"]')?.getAttribute(
      'value',
    ),
    'Peterson Reunion 2027',
  )
  assertEquals(await title(), name)
  // The posts the page no longer makes are no page's.
  assertEquals((await post(settings, { title: 'Posted' })).status, 404)
})

test('the Apps menu confirms a move to trash and lets the owner undo it', async () => {
  let { document } = await drawn(apps)
  let row = document.querySelector('[data-name=private-notes]')!
  let menu = row.querySelector('.Menu_List')!
  let action = menu.lastElementChild!
  assertEquals(action.textContent, 'Move to trash')
  assertEquals(
    action.previousElementSibling?.classList.contains('Menu_Rule'),
    true,
  )
  let dialog = document.getElementById(action.getAttribute('popovertarget')!)!
  assertStringIncludes(dialog.textContent!, 'Move private-notes to trash?')
  assertStringIncludes(
    dialog.textContent!,
    'You can restore this app from the trash.',
  )
  let app = dialog.querySelector('[name=trashApp]')!.getAttribute('value')!
  let moved = await post(apps, { trashApp: app })
  assertEquals(moved.status, 303)
  let cookie = moved.headers.getSetCookie().find((c) =>
    c.startsWith('yak_said=')
  )!
  let page = await get(apps, `${them.cookie}; ${cookie.split(';')[0]}`)
  let answer = parseHTML(await page.text()).document
  assertEquals(answer.querySelector('[data-name=private-notes]'), null)
  let undo = answer.querySelector('[name=restoreApp]')!
  assertEquals(undo.textContent, 'Undo')
  assertEquals(undo.getAttribute('value'), app)
  assertEquals((await post(apps, { restoreApp: app })).status, 303)
  assertStringIncludes(
    await (await get(apps)).text(),
    'data-name="private-notes"',
  )
})

test('the Apps menu changes chat for one app and reflects changes from app_set', async () => {
  let settings = async () => {
    let { document } = parseHTML(await (await get(apps)).text())
    let row = document.querySelector('[data-name=private-notes]')!
    let item = [...row.querySelectorAll('[role=menuitem]')].find((i) =>
      i.textContent == 'Operator chat'
    )!
    let dialog = document.getElementById(item.getAttribute('popovertarget')!)!
    return {
      chatApp: dialog.querySelector('[name=chatApp]')!.getAttribute('value')!,
      value: dialog.querySelector('[name=chat] option[selected]')!.getAttribute(
        'value',
      ),
    }
  }
  let { chatApp, value } = await settings()
  assertEquals(value, 'off')
  assertEquals((await post(apps, { chatApp, chat: 'signed-in' })).status, 303)
  assertEquals((await settings()).value, 'signed-in')
  let change = (chat: string) =>
    agent.tool('app_set', { space: slug, app: chatApp, chat })
  await change('anyone')
  await assertRejects(() => change('unknown'))
  assertEquals((await settings()).value, 'anyone')
  await change('off')
  assertEquals((await settings()).value, 'off')
})

test('the Apps menu renames an app where it stands', async () => {
  let { document } = await drawn(apps)
  let row = document.querySelector('[data-name=private-notes]')!
  let menu = document.getElementById(row.getAttribute('data-context-menu')!)!
  let rename = [...menu.querySelectorAll('[role=menuitem]')].find((i) =>
    i.textContent == 'Rename'
  )!
  let dialog = document.getElementById(rename.getAttribute('popovertarget')!)!
  assertStringIncludes(
    dialog.textContent!,
    'Its address stays /private-notes/.',
  )
  let app = dialog.querySelector('[name=renameApp]')!.getAttribute('value')!
  assertEquals(
    (await post(apps, { renameApp: app, title: 'Notes' })).status,
    303,
  )
  assertStringIncludes(await (await get(apps)).text(), 'data-name="Notes"')
  await post(apps, { renameApp: app, title: 'private-notes' })
})

test('a deleted app comes back from the Trash', async () => {
  let discarded = (await dir.query('.app.slug=discarded'))[0].entity.eid
  let space = (await dir.query(`.space.slug=${slug}`))[0].entity.eid
  await agent.tool('app_delete', { space: slug, app: 'discarded' })
  let trash = managePath('trash', slug)
  assertStringIncludes(
    await (await get(trash)).text(),
    `data-restore="${discarded}"`,
  )
  await agent.tool('app_new', { space: slug, slug: 'discarded', title: 'New' })
  let restored = await spaceAct(k, them, space, {
    restoreBinned: { item: discarded },
  })
  assertEquals(restored.status, 200)
  assertStringIncludes(
    (await restored.json())[0].restoreBinned.said,
    'Its previous address was /discarded/; it is now /discarded-2/.',
  )
  assertStringIncludes(
    await (await get(apps)).text(),
    `href="https://${host}/discarded-2/"`,
  )
})

// An Operator conversation opens in its chat app. Its side holds the space's
// apps, each opening a chat about it with the app beside it, and Updates
// opens beside it.
test('the chat’s side opens each app beside it, and Updates', async () => {
  let chat = await drawn(home)
  assertEquals(chat.status, 200)
  assertStringIncludes(chat.html, `href="${home}?app=site"`)
  let path = `${home}?app=site`
  let about = parseHTML(await (await get(path)).text()).document
  assertEquals(
    about.querySelector('iframe[data-frame=live]')?.getAttribute('src'),
    `https://${host}/site/`,
  )
  assertEquals(about.querySelector('[name=made][checked]')?.id, 'made-preview')
  for (let query of ['', '&conversation=html']) {
    let document = parseHTML(
      await (await get(`${path}&tab=commands${query}`)).text(),
    ).document
    assertEquals(
      document.querySelector('[name=made][checked]')?.id,
      'made-does',
    )
    assertEquals(
      document.querySelector('[data-side-app][aria-current=page]')
        ?.getAttribute('href'),
      path,
    )
  }
  let updates = await get(talkPath('updates', slug))
  assertEquals(updates.status, 200)
  assertStringIncludes(await updates.text(), 'aria-current="page"')
})

// Somebody else, naming this space, is shown nothing of it, and `/manage`
// opens their own. Nobody but its owner moves the space, and no other page
// names them.
test('nobody else sees or changes the space', async () => {
  let signedOut = await get(settings, '')
  assertEquals(signedOut.status, 303)
  let back = new URL(signedOut.headers.get('location')!)
  assertEquals(back.searchParams.get('return'), to(settings))
  // Every other page of it is as much nobody's (`admits`, above).
  let hidden = await get(apps, other.cookie)
  assertEquals(hidden.status, 404)
  assert(!(await hidden.text()).includes('private-notes'))
  assertEquals((await get(home, other.cookie)).status, 404)
  assertEquals(
    (await get(talkPath('updates', slug), other.cookie)).status,
    404,
  )
  assertEquals(
    (await get(MANAGE, other.cookie)).headers.get('location'),
    to(dashboardPath(other.email.split('@')[0])),
  )
  let name = await title()
  let away = { space: `away-${crypto.randomUUID().slice(0, 6)}` }
  assertEquals((await post(settings, away, '')).status, 303)
  assertEquals((await post(settings, away, other.cookie)).status, 404)
  assertEquals(
    (await post(settings, away, them.cookie, 'https://other.yaks.app'))
      .status,
    403,
  )
  assertEquals(
    (await post(profile, { name: 'C' }, them.cookie, 'https://x.yaks.app'))
      .status,
    403,
  )
  assertEquals(await dir.query(`.space.slug=${away.space}`), [])
  assertEquals(await title(), name)
  assertStringIncludes(await (await at('/')).text(), '<h1>My front page</h1>')
})

// The person's own pages: a new space, the one they open first, and signing
// out, each through the form its page posts.
test('a person makes a space, opens it first, and signs out', async () => {
  let ada = await signIn(k)
  let fresh = `n${crypto.randomUUID().slice(0, 6)}`
  let post = (path: string, fields: Record<string, string>) =>
    k.at('yaks.app', path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        cookie: ada.cookie,
        origin: 'https://yaks.app',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields),
    })
  let opens = async (cookie = ada.cookie) =>
    (await k.at('yaks.app', MANAGE, {
      redirect: 'manual',
      headers: { cookie },
    }))
      .headers.get('location')
  let own = ada.email.split('@')[0]
  let mine = `https://yaks.app${dashboardPath(own)}`
  assertEquals(await opens(), mine)
  // Her one free space on the Plus plan makes room for another.
  let [first] = await meta(k).query(`.space.slug=${own}`)
  await onPlus(k, first.entity.eid)

  let made = await post(managePath('space'), { title: 'Books', slug: fresh })
  assertEquals(made.status, 303)
  let theirs = `https://yaks.app${chatPath(fresh)}`
  assertEquals(made.headers.get('location'), theirs)
  assertEquals(await opens(), mine)

  await saveAccount(k, ada, { first: fresh })
  assertEquals(await opens(), `https://yaks.app${dashboardPath(fresh)}`)

  let out = await post(LOGOUT, {})
  assertEquals(out.status, 303)
  let cookie = out.headers.get('set-cookie')!.split(';')[0]
  assertEquals(
    new URL((await opens(cookie))!).pathname,
    '/login',
  )
})

// The Billing page (T-131895), through the kernel: the space's own allowances.
test('billing shows the space’s allowances', async () => {
  let slug = `b${crypto.randomUUID().slice(0, 6)}`
  let other = await owned(k, them.person, slug, 'Books')
  let month = new Date().toISOString().slice(0, 7)
  await meta(k).apply([
    { entity: { eid: other }, meter: { month, emails: 30 } },
  ])
  let html = await (await get(managePath('billing', slug))).text()
  for (
    let text of [
      'Nothing is billed.',
      '0 of 5',
      'Models and voice',
      'from this space’s budget',
      '0% used',
      '30 of 100',
    ]
  ) assertStringIncludes(html, text)
  assert(!html.includes('Built-in builds'))
})

test('old connection detail links redirect to hashes without losing search or testing context', async () => {
  for (let key of ['add', 'connect']) {
    let response = await get(
      `${managePath('connections', slug)}?${key}=hubspot&enable=hubspot&q=crm`,
    )
    assertEquals(response.status, 303)
    assertEquals(
      response.headers.get('location'),
      to(`${managePath('connections', slug)}?enable=hubspot&q=crm#hubspot`),
    )
  }
})

test('a connection detail fetch returns the service modal at the existing page door', async () => {
  let response = await get(
    `${managePath('connections', slug)}?detail=openrouter`,
  )
  assertEquals(response.status, 200)
  let { document } = parseHTML(await response.text())
  let dialog = document.querySelector('dialog[data-modal-key="openrouter"]')!
  assert(dialog)
  assert(dialog.querySelector('.Modal_Body'))
  assertStringIncludes(dialog.textContent!, 'OpenRouter')
})

test('the Manage pages put their primary actions beside the page title', async () => {
  for (
    let [view, title, action] of [
      ['apps', 'Apps', 'New app'],
      ['connections', 'Connections', 'New connection'],
      ['people', 'People', 'Invite someone'],
      ['domains', 'Domains', 'New domain'],
      ['operator', 'Operator settings', 'Open chat'],
      ['billing', 'Billing', null],
    ] as const
  ) {
    let { status, document } = await drawn(managePath(view, slug))
    assertEquals(status, 200)
    let searchable = view != 'operator' && view != 'billing'
    let heading = document.querySelector(
      searchable ? '.Frame_Bar' : '.Desk_Head',
    )!
    assert(
      heading.querySelector('.Head_Eyebrow, .Toolbar_Sub')?.textContent?.trim(),
    )
    assertEquals(heading.querySelector('h1')?.textContent, title)
    assertEquals(
      heading.querySelector('a.Button-go')?.textContent ?? null,
      action,
    )
    if (searchable) {
      assert(
        heading.querySelector('form[role=search] input[aria-controls=content]'),
      )
      assert(!document.querySelector('#content form[role=search]'))
      if (action) {
        assert(heading.querySelector('form[role=search] ~ a.Button-go'))
      }
    }
  }
})

test('an app chat switch follows the chosen space’s installed copy', async () => {
  let target = 'copied-site'
  await owned(k, them.person, target)
  let source =
    (await dir.query(`.app.space.space.slug=${slug}&.app.slug=site`))[0]
  let copy = await agent.answer('app_new', {
    space: target,
    slug: 'kitchen',
    title: 'Kitchen',
  })
  await dir.apply([{
    entity: { eid: String(copy.value?.eid) },
    installed: { of: source.entity.eid, version: 1 },
  }])
  // Where a switch from an app no copy of which is there goes is
  // @yaks/dashboard/space-switch_test.ts's ('app absent').
  let destination = `${chatPath(target)}?app=kitchen`
  let { document } = parseHTML(await (await get(`${home}?app=site`)).text())
  let choice = document.querySelector(`[data-space-choice="${target}"]`)
  let href = choice!.getAttribute('href')!
  let response = await get(href)
  assertEquals(response.status, 302)
  assertEquals(response.headers.get('location'), to(destination))

  let frame = await k.at('yaks.app', href, {
    headers: { cookie: them.cookie, [NAVIGATE]: '1', [AHEAD]: 'prefetch' },
  })
  assertEquals(frame.status, 200)
  assertEquals(frame.headers.get('content-location'), destination)
  let { document: opened } = parseHTML(await frame.text())
  let slot = opened.querySelector('[data-operator-opening]')!
  assert(slot)
  assert(!slot.hasAttribute('data-operator-stream'))
  let conversation = new URL(destination, to('/'))
  conversation.searchParams.set('conversation', '1')
  let full = slot.getAttribute('data-operator-opening')!
  assertEquals(new URL(full, to('/')).pathname, conversation.pathname)
  assertEquals(
    Object.fromEntries(new URL(full, to('/')).searchParams),
    Object.fromEntries(conversation.searchParams),
  )
  let loaded = await get(full)
  assertEquals(loaded.status, 200)
  let { document: filled } = parseHTML(await loaded.text())
  assert(filled.querySelector('script[data-operator-chat]'))
  assertEquals(
    filled.querySelector('[data-view="app-canvas"]')?.getAttribute(
      'data-app',
    ),
    'kitchen',
  )
})

test('an app chat navigation can draw before fetching the conversation', async () => {
  let visits: [string, Record<string, string>][] = [
    ['site', { [NAVIGATE]: '1' }],
    ['site', { [NAVIGATE]: '1', [AHEAD]: 'prefetch' }],
    ['', { 'sec-fetch-mode': 'cors' }],
  ]
  for (let [app, headers] of visits) {
    let frame = await k.at('yaks.app', app ? `${home}?app=${app}` : home, {
      headers: { cookie: them.cookie, ...headers },
    })
    assertEquals(frame.status, 200)
    let { document } = parseHTML(await frame.text())
    let slot = document.querySelector('[data-operator-opening]')!
    assert(slot)
    assert(!slot.hasAttribute('data-operator-stream'))
    let canvas = document.querySelector(`template[${SLOT}]`)
    assert(canvas)
    let scope: CanvasSlot = JSON.parse(canvas.getAttribute(SLOT)!)
    assertEquals([scope.here, scope.person], [home, them.person])
    assert(document.querySelector('[data-side-app]'))
    assertEquals(
      document.querySelector('[data-view="app-canvas"]')?.getAttribute(
        'data-app',
      ),
      app || undefined,
    )
    let full = slot.getAttribute('data-operator-opening')!
    assertEquals(full, `${home}?conversation=1${app ? `&app=${app}` : ''}`)
    let loaded = await get(full)
    assertEquals(loaded.status, 200)
    let { document: filled } = parseHTML(await loaded.text())
    assert(filled.querySelector('script[data-operator-chat]'))
  }
})

let sharedPicker = await (async () => {
  let visitor = await signIn(site)
  let host = await signIn(site)
  let shared = await site.dir.own(host.person)
  await meta(site).apply([
    { entity: { eid: host.person }, doc: { title: 'Jules' } },
    {
      entity: { eid: mint() },
      member: { space: shared.eid, person: visitor.person, role: 'editor' },
    },
  ])
  await site.settled()
  return {
    host,
    reads,
    slug: shared.slug,
    open: () =>
      site.at('yaks.app', chatPath(visitor.email.split('@')[0]), {
        headers: {
          cookie: visitor.cookie,
          [NAVIGATE]: '1',
          [AHEAD]: 'prefetch',
        },
      }),
  }
})()

test('the Operator frame draws shared spaces from its first directory trip', async () => {
  let before = sharedPicker.reads.length
  let response = await sharedPicker.open()
  assertEquals(response.status, 200)
  let { document } = parseHTML(await response.text())
  let choice = document.querySelector(
    `[data-space-choice="${sharedPicker.slug}"]`,
  )
  assertStringIncludes(choice?.textContent ?? '', 'You’re a member')
  assertEquals(sharedPicker.reads.slice(before), ['/reads'])
})

test('owners invited through People can manage the space and invite others', async () => {
  // `other`, nobody in the person's own space, is asked into this one.
  let second = other
  let third = await signIn(k)
  let space = 'coowners'
  await owned(k, them.person, space)
  let people = managePath('people', space)
  let page = parseHTML(await (await get(people)).text())
  assert(page.document.querySelector('input[name=role][value="owner"]'))

  let invite = await post(people, { invite: second.email, role: 'owner' })
  assertEquals(invite.status, 303)
  await accepted(k, second.email, second.cookie)
  // Which of its pages an owner opens is `admits`'s, above; one drawn for
  // the second shows their seat reaches it.
  let theirs = await get(people, second.cookie)
  assertEquals(theirs.status, 200)
  await theirs.body?.cancel()
  assertEquals(
    (await post(people, { invite: third.email, role: 'editor' }, second.cookie))
      .status,
    303,
  )
  await accepted(k, third.email, third.cookie)
  let members = (await k.dir.space(space))!
  assertEquals(await k.dir.role(members, third.person), 'editor')
  assertEquals(
    (await post(people, { invite: third.email, role: 'owner' }, second.cookie))
      .status,
    303,
  )
  assertEquals(await k.dir.role(members, third.person), 'owner')
  let remove = (email: string) =>
    connector(k, third.cookie).tool('member_remove', { space, email })
  await remove(them.email)
  let departures = await Promise.allSettled([
    remove(second.email),
    remove(third.email),
  ])
  assertEquals(departures.filter((r) => r.status == 'fulfilled').length, 1)
  assertEquals((await k.dir.owners(members)).length, 1)
})

test('a named chat leaves its composer and missing page to the conversation read', async () => {
  let path = chatPath(slug, crypto.randomUUID())
  let frame = await k.at('yaks.app', path, {
    headers: { cookie: them.cookie, [NAVIGATE]: '1' },
  })
  assertEquals(frame.status, 200)
  let { document } = parseHTML(await frame.text())
  let slot = document.querySelector('[data-operator-opening]')!
  assert(slot.hasAttribute('data-operator-thread'))
  assertEquals(document.querySelector('#ask'), null)
  let full = slot.getAttribute('data-operator-opening')!
  assertEquals(full, `${path}?conversation=1`)
  for (let address of [path, full]) {
    let missing = await get(address)
    assertEquals(missing.status, 404)
    assertStringIncludes(await missing.text(), 'Conversation unavailable')
  }
})

// The platform's own space is a seat like any other to its owner: the side's
// selector offers it, as the admin's directory lists it, and its pages open.
test('the yak space’s owner finds it in the selector, and its pages open', async () => {
  let page = parseHTML(await (await get(profile, k.owner.cookie)).text())
  let offered = [...page.document.querySelectorAll('.Sidebar_Whose a')]
    .map((a) => a.getAttribute('href'))
  assert(offered.includes(`${profile}?space=yak`), String(offered))
  for (let path of [chatPath('yak'), managePath('settings', 'yak')]) {
    let res = await get(path, k.owner.cookie)
    assertEquals(res.status, 200, path)
    await res.body?.cancel()
  }
})

test('every manage page’s side lists the same entries', async () => {
  // Selling shows only where the platform takes sellers, as `site`, with a
  // key for its payment provider, does.
  let { cookie } = sharedPicker.host
  let side = async (path: string) => {
    let res = await site.at('yaks.app', path, { headers: { cookie } })
    let { document } = parseHTML(await res.text())
    return [...document.querySelectorAll('.SideNav_Tree .SideNav_Label')]
      .map((a) => a.textContent)
  }
  let space = await side(managePath('settings', sharedPicker.slug))
  assert(space.includes('Selling'), String(space))
  assertEquals(await side(managePath('profile')), space)
})

// People who came for an app of this space's and have no space of their own
// (D-523): a buyer, one more for the button, and one let into the space.
let used = (await k.dir.app((await k.dir.space(slug))!, 'private-notes'))!
let customer = async () => {
  let person = crypto.randomUUID()
  // Whose customer they are is the platform's to write (`app_customer`).
  await k.dir.stamp({
    entities: [{
      entity: { eid: person },
      person: {},
      email: { address: `${unique('buyer')}@example.net` },
      doc: { title: 'Bea Buyer' },
    }, {
      entity: { eid: identityEid('app_customer', [used.eid, person]) },
      app_customer: { app: used.eid, person },
    }],
  })
  return { person, cookie: await signedIn(k, person) }
}
let bea = await customer(), cy = await customer(), mo = await customer()
await dir.apply([{
  entity: { eid: crypto.randomUUID() },
  member: { space: used.space, person: mo.person, role: 'editor' },
}])
let owns = (person: string) => k.dir.seats(person, 'owner')

test('a person with no space is sent to their account page, and gets no space', async () => {
  let paths = [
    MANAGE,
    managePath('billing'),
    managePath('friends'),
    managePath('profile', 'none') + '?space=none',
    '/login',
  ]
  for (let path of paths) {
    let res = await get(path, bea.cookie)
    if (path.startsWith(profile)) assertEquals(res.status, 200, path)
    else assertEquals(res.headers.get('location'), to(profile), path)
    await res.body?.cancel()
  }
  assertEquals(await owns(bea.person), [])
})

test('their account page shows who they are and the apps they use, with no space beside it', async () => {
  let res = await get(profile, bea.cookie)
  let { document } = parseHTML(await res.text())
  assertEquals(res.status, 200)
  assertEquals(document.querySelector('.Sidebar'), null)
  assertEquals(document.querySelector('select'), null)
  assertEquals(
    document.querySelector('input[name=name]')?.getAttribute('value'),
    'Bea Buyer',
  )
  assert(document.querySelector(`a[href="https://${host}/private-notes/"]`))
  assertStringIncludes(
    document.querySelector('main')!.textContent!,
    'Start building on yaks.app',
  )
})

test('Start building makes one space, however often it is pressed', async () => {
  let press = async () => {
    let res = await post(profile, { start: '1' }, cy.cookie)
    await res.body?.cancel()
    return [res.status, res.headers.get('location')]
  }
  let first = await press()
  let again = await press()
  let [seat, ...more] = await owns(cy.person)
  assertEquals(more, [])
  assertEquals(first, [303, to(chatPath(seat.space.slug))])
  assertEquals(again, first)
})

test('a member with no space of their own still opens the space they work in', async () => {
  let res = await get(MANAGE, mo.cookie)
  await res.body?.cancel()
  assertEquals(res.headers.get('location'), to(dashboardPath(slug)))
  assertEquals(await owns(mo.person), [])
})
