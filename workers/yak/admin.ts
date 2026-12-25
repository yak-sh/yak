import { ledgerOf } from './visit.ts'
import { type Row } from '@yaks/platform/directory-row'
import {
  buildsView,
  invitesView,
  type Reading,
  rowsSearch,
} from '@yaks/admin/admin-directory-view'
import { operatorTimingView } from '@yaks/operator/operator-timing-view'
import { bound as trackerAt } from '@yaks/tracker/remote'
import { timings } from '@yaks/tracker/timings'
import { minted } from '@yaks/graph'
import { line } from '@yaks/query'
import { askOf } from '@yaks/connections/connections-page'
import { platformSpace, SLUG } from '@yaks/platform/names'
import {
  contractAdmin,
  supportHours,
} from '@yaks/selling/support-contract-view'
import {
  allSupport,
  setupWaiting,
  supportFor,
  todayOf,
} from './support-contracts.ts'
import { empty, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import { funnelSearch, funnelView } from '@yaks/visits/admin-funnel-view'
// The platform admin's pages, at /admin on the apex. Its people, spaces and
// apps are the directory's own store in the inspector, at /admin/_web, and a
// space's Operator store is at /admin/<space>/_web (`inspecting`). The pages
// here are those that count or change something no single row says. The
// Invites page says who signed up through whose invite and the month each
// first app gave, and who was given the starter and when. The Visitor builds
// page says how many builds the home page's box opened today against the
// day's cap, what each spent against its budget and which were kept by
// signing up (newcomer.ts, D-146737).
// The Visits page counts every space's and app's visits together, test
// spaces apart, from one platform-wide analytics read (views.ts `platformOf`).
// The Letters page lists the outreach trials (@yaks/mail/outreach-trial):
// what every space's Operator would email its people, one letter a space
// beside what it was told, never sent.
// The Calls page is where the admin picks how every Operator's calls are
// answered (@yaks/speech/ui `CallsCard`): its form posts to a door of its
// own (speech.ts `callsDoor`), so the desk itself still only reads.
//
// Only an owner of the `yak` space sees any of it, signed in by the platform's
// session cookie; anybody else is told nothing is here, and an agent reads the
// same rows through `yak admin query yak/platform`. It only reads. A page here
// reads only what it draws, each count down the side as a count, and holds no
// socket; the inspector holds one, and each query and socket it opens is
// recorded. Test accounts are left out unless asked for.
//
// An invite, a starter and a visitor's build are drawn by the worker's registry
// (@yaks/directory/directory-view); this file draws the desk around them.

import { bound, type Env } from './env.ts'
import {
  type Directory,
  directory,
  directoryOf,
  fetch as directoryFetch,
  spaceOf,
  stamping,
} from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { freeBudgetOf } from '@yaks/billing/budget'
import { opened } from './newcomer.ts'
import { sessionAt, type Who } from './session.ts'
import { recorded } from '@yaks/admin/action'
import { drawn } from './render/mod.ts'
import {
  type Counts,
  countsOf,
  type Figures,
  gather,
  indexed,
  shownAt,
  uses,
} from '@yaks/admin/census'
import { appSpace } from '@yaks/platform/directory-types'
import { writers } from '@yaks/dashboard/stamps'
import { createElement as h, Fragment, type ReactNode } from 'react'
import { Form, Head, Search } from '@yaks/ui/parts'
import { esc } from '@yaks/html/escape'
import { markup } from '@yaks/html'
import { lost, oops, shell } from './pages.ts'
import { adminFrame, deskFrame, FRAMED } from '@yaks/dashboard/frame'
import { LIVE } from '@yaks/web/picture'
import { icons } from '@yaks/dashboard/icons'
import {
  type AdminPage,
  adminPages,
  type AdminView,
  isList,
} from '@yaks/dashboard/admin-nav'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { NOT_ON, platformOf, statsFor, statsOf } from './views.ts'
import { DAYS } from '@yaks/cloudflare/view-queries'
import { appVisits, botTabs } from '@yaks/visits/visits-view'
import {
  type FunnelDoor,
  funnelDoor as funnelAnswer,
  funnelOf,
} from '@yaks/visits/admin-funnel'
import { lettersAt } from '@yaks/admin/admin-letters-view'
import { replayEvents, replaysAt } from '@yaks/admin/admin-replays-view'
import { receipted, spendingPage } from '@yaks/admin/admin-spending'
import { visitsPage } from '@yaks/visits/admin-visits-page'
import { GRAPH } from './operator-graph.ts'
import { caught } from '@yaks/workerd/defects'
import { keyed as withPlatformKeys } from './platform-keys.ts'
import { builderOf, carried, INSPECT, storeInspect } from './build-door.ts'
import { directoryStore, meta } from './speaks.ts'
import { KERNEL } from '@yaks/store/meta'
import { vouched } from '@yaks/platform/caller'
import type { Inspecting } from '@yaks/operator/operator-inspect'
import {
  ADMIN,
  ADMIN_CONNECTIONS,
  adminConnectionsPath,
  adminPath,
  type MarkedApp,
} from '@yaks/platform/routes'
import { lookingAhead } from '@yaks/ui/ahead'
import { keepingOf } from './replays.ts'
import { admin } from './tool.ts'
import { adminWho } from './asking.ts'
import { browsingAdmin } from './browse.ts'
import type { Item } from '@yaks/dashboard/places'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { brand } from '@yaks/site/mascot'
import { type Clock, clock } from '@yaks/workerd/timing'

export let PATH = ADMIN

// What every space is given free each month: the platform space's word.
let freeOf = (d: Reading) =>
  freeBudgetOf(d.census.spaces.find((r) => platformSpace(r.space)))

export let read = (
  env: Host,
  census: Figures,
  tests: boolean,
  counts: Counts = { people: 0, spaces: 0, apps: 0, invites: 0, builds: 0 },
  ready = false,
): Reading => {
  let freeMonthly = freeBudgetOf(
    census.spaces.find((r) => platformSpace(r.space)),
  )
  return {
    env,
    drawn,
    census,
    counts,
    uses: uses(census),
    writers: writers([...census.people, ...census.agents]),
    spaces: new Map(
      census.spaces.map((r) => [r.entity.eid, { ...spaceOf(r), freeMonthly }]),
    ),
    apps: new Map(census.apps.map((r) => [r.entity.eid, r])),
    tests,
    ready,
  }
}

// The desk: the three lists down the side, each with how many it holds, the
// funnel below them, the invites with how many signed up through one, and the
// visitors' builds with how many there have been.
let desk = (
  d: Reading,
  heading: string | { title: string; tabs?: ReactNode; search?: ReactNode },
  current: AdminPage | null,
  body: ReactNode,
  kicker: ReactNode = null,
  status = 200,
) => {
  let { title, tabs, search } = typeof heading == 'string'
    ? { title: heading }
    : heading
  let nav = adminPages(d.tests).map(({ key, href, icon, title }): Item => ({
    href,
    icon: icons[icon],
    label: title,
    names: title,
    // Each list is a census read. A press draws its frame at once.
    held: false,
    count: isList(key) || key == 'invites' || key == 'builds'
      ? d.counts[key]
      : undefined,
    current: current == key,
  }))
  return shell(
    d.env,
    esc(title),
    null,
    status,
    markup(deskFrame({
      sidebar: h(Sidebar, {
        label: 'Directory',
        brand: brand(url(d.env)),
        home: url(d.env, '/'),
        sections: [{ id: 'side-directory', label: 'Directory', items: nav }],
      }),
      title,
      sub: 'Admin',
      search,
      tabs,
      actions: search && kicker,
      head: h(
        Head,
        { [LIVE]: '', className: 'Desk_Head' },
        kicker,
        h(Head.Title, { mod: 'page' }, title),
      ),
      content: body,
      class: 'Directory_Content',
      framed: [adminFrame],
    })),
    { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' },
    FRAMED,
    '',
    { skin: d.skin },
  )
}

// A page @yaks/platform read and drew, on the desk.
let drawnOn = (d: Reading, key: AdminPage, view: AdminView) =>
  desk(d, view, key, view.body, null, view.status)

// Who visited these apps of one space, each drawn as its owner's Visits page
// draws it (@yaks/visits/visits-view), read as the admin.
let visiting = async (
  env: Env,
  slug: string,
  apps: Row[],
  bots: boolean,
) => {
  if (!apps.length) return null
  let eids = apps.map((a) => a.entity.eid)
  let now = Date.now()
  let one = apps.length == 1 ? statsOf(env, eids[0], DAYS, now, bots) : null
  let read = one
    ? one.then((s) => new Map([[eids[0], s]]))
    : statsFor(env, eids, DAYS, now, bots)
  let counts = read && await read.catch((e) => {
    caught(e, { request: 'admin visits' })
    return e instanceof Error ? e : new Error(String(e))
  })
  let site = `https://${spaceHost(env, slug)}`
  return h(
    Fragment,
    null,
    !counts
      ? h(Form.Hint, null, NOT_ON)
      : counts instanceof Error
      ? h(Form.Hint, null, `Visits could not be counted: ${counts.message}`)
      : apps.flatMap((a) => {
        let n = counts.get(a.entity.eid)
        return n ? [appVisits(marked(a), n, site)] : []
      }),
  )
}

// An app as the owner's pages name it.
let marked = (r: Row): MarkedApp => ({
  eid: r.entity.eid,
  slug: r.app!.slug ?? r.former?.slug ?? '',
  title: r.doc?.title ?? '',
})

// Who visited an app, or each app of a space.
let visitsAt = async (
  d: Reading,
  dir: Directory,
  env: Env,
  eid: string,
  bots: boolean,
) => {
  let space = await dir.at(eid)
  let apps = await dir.read(
    space
      ? line`.app.space=${eid}&.fields=app,doc.title,former`
      : line`.entity.eid=${eid}&.app&.fields=app,doc.title,former`,
  ) as Row[]
  let home = space ?? (apps[0] && await dir.at(appSpace(apps[0])))
  if (!home) return null
  let name = space ? space.slug : `${home.slug}/${marked(apps[0]).slug}`
  return desk(
    d,
    { title: `Visits to ${name}`, tabs: botTabs(bots) },
    'visits',
    await visiting(env, home.slug, apps, bots) ?? empty('No apps yet'),
  )
}

// A space's support contract: its terms and the hours worked.
let contractAt = async (d: Reading, dir: Directory, env: Env, eid: string) => {
  let space = await dir.at(eid)
  if (!space) return null
  let [support, retry] = await Promise.all([
    supportFor(env, space),
    setupWaiting(env, space),
  ])
  let ended = ['canceled', 'incomplete_expired'].includes(
    space.plan?.status ?? '',
  )
  return desk(
    d,
    `Support for ${space.slug}`,
    'support-contracts',
    contractAdmin(
      space.slug,
      support?.contract,
      support ?? undefined,
      ended ? undefined : space.plan?.subscription,
      todayOf(env),
      retry,
    ),
  )
}

// What the admin is to a space's Builder object: the platform's
// administrative access, which it checks against the directory again.
let vouch = (person: string) => ({
  person,
  role: null,
  administrative: true,
})

// A space's Operator, asked as the admin: its answer, or what kept it from one.
let asking = <K extends Inspecting['read']>(
  env: Env,
  space: Space,
  person: string,
  asked: Omit<Inspecting, 'space'> & { read: K },
) =>
  storeInspect(env, space, vouch(person), asked).catch((e): Error => {
    caught(e, { request: `admin operator ${asked.read}` })
    return e instanceof Error ? e : new Error(String(e))
  })

let spendingRead = async (
  env: Env,
  space: Space,
  person: string,
  open?: string,
) => {
  let spending = await asking(env, space, person, {
    read: 'spending',
    details: true,
    open,
  })
  if (spending instanceof Error) return spending
  let dir = directoryOf(env.STORE)
  return await receipted((q) => dir.read(q), spending)
}

// A store inspected: the browsing app and the inspector over every row of it
// (config.ts `inspectorPlugins`), mounted as an app's is (web.ts) with its
// reads at `api`: a space's Operator store at `/admin/<space>`, and the
// directory's own at `/admin`. It only reads: there is no `/apply` here, and
// the page names no owner to write as. Each read is recorded first, and one
// that cannot be is refused.
let INSPECTED = /^(?:([^/]+)\/)?(?:(_web)(?:\/(.*))?|api\/(query|vocab|ws))$/
let inspecting = async (
  req: Request,
  env: Env,
  dir: Directory,
  person: string,
  [, eid, page, file = '', door]: (string | undefined)[],
): Promise<Response> => {
  let space = eid && minted(eid) ? await dir.at(eid) : null
  if (eid && !space) return lost(env)
  if (page) {
    let { DIRECTORY_INSPECTOR, INSPECTOR, webAsset, webPage } = await import(
      './web.ts'
    )
    return file.startsWith('web/')
      ? webAsset(req, env, file.slice('web/'.length))
      : webPage(
        req,
        env,
        eid ? `${PATH}/${eid}` : PATH,
        person,
        eid ? INSPECTOR : DIRECTORY_INSPECTOR,
      )
  }
  // An app's page is on the same site, so its socket would carry the cookie.
  if (
    door == 'ws' && req.headers.get('origin') != new URL(req.url).origin
  ) return new Response(null, { status: 403 })
  let who: Who = vouch(person)
  if (
    door != 'vocab' &&
    !await recorded(
      stamping(env),
      who,
      space
        ? { operation: 'operator_inspect', space: space.eid }
        : { operation: 'directory_inspect' },
    )
  ) return oops(env, undefined, true)
  if (!space) return directoryAnswer(req, env, who, door as Asked)
  let { storeAnswer } = await import('./operator-page.ts')
  return storeAnswer(req, env, space, who, door as Asked, { [INSPECT]: '1' })
}
type Asked = 'query' | 'vocab' | 'ws'

// The directory's own answer to the inspector. Its socket is the one the
// kernel opens for a person's reads, which here reads every row.
let directoryAnswer = async (
  req: Request,
  env: Env,
  who: Who,
  door: Asked,
): Promise<Response> => {
  let store = meta(env).door ?? directoryStore(env)
  let headers = { ...vouched(who), ...KERNEL }
  if (door == 'ws') {
    return req.headers.get('upgrade') == 'websocket'
      ? store('/person/ws', carried('https://store/person/ws', req), headers)
      : new Response("This is the directory's WebSocket.", { status: 426 })
  }
  let answer = await store(
    door == 'vocab' ? '/api/vocab' : '/query' + new URL(req.url).search,
    {},
    headers,
  )
  let kept = new Response(answer.body, answer)
  kept.headers.set('cache-control', 'private, no-store')
  return kept
}

// What the funnel is read with (@yaks/visits/admin-funnel).
let funnelAt = (env: Env, dir: Directory): FunnelDoor => ({
  env,
  dir,
  ledger: ledgerOf(env),
  who: (req, roleOf) => adminWho(env, req, roleOf),
  operator: async (space, q) => {
    let answer = await builderOf(env, space)(
      () =>
        new Request(`https://builder${GRAPH}`, {
          method: 'POST',
          headers: {
            'x-yak-kernel': '1',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ q }),
        }),
      { replayable: true },
    )
    if (!answer.ok) {
      await answer.body?.cancel()
      throw Error(
        `first app attribution for ${space}: Operator returned ${answer.status}`,
      )
    }
    return await answer.json() as Row[]
  },
})

/** The funnel as data, at `/api/funnel`. */
export let funnelDoor = (req: Request, env: Env): Promise<Response> =>
  funnelAnswer(
    req,
    funnelAt(env, directory(bound(env.DIRECTORY, directoryFetch, env))),
  )

// The subject is used only for the page's read model. The caller remains
// the platform admin and never receives a session for the subject. Each
// inspection is recorded before it is drawn, and one that cannot be is
// refused.
let inspectConnections = async (
  asked: URL,
  env: Env,
  dir: Directory,
  who: Who,
) => {
  let slug = asked.searchParams.get('space') ?? ''
  let person = asked.searchParams.get('person') ?? ''
  if (!SLUG.test(slug) || !minted(person)) return lost(env)
  let seats = await dir.seats(person, 'owner')
  let seat = seats.find(({ space }) => !space.trashed && space.slug == slug)
  if (!seat || !await dir.hasPerson(person)) return lost(env)
  let { space } = seat
  let operation = 'connections_inspect'
  let action = { operation, space: space.eid, target: person }
  if (!await recorded(stamping(env), who, action)) {
    return oops(env, undefined, true)
  }
  let [{ desk }, { connectionsRow }, { pickable }] = await Promise.all([
    import('./desk-pages.ts'),
    import('./connections.ts'),
    import('./side.ts'),
  ])
  let [row, name, spaces] = await Promise.all([
    connectionsRow(
      env,
      dir,
      { person, role: 'owner' },
      space,
      askOf(asked.searchParams),
      { readOnly: true },
    ),
    dir.nameAt(person),
    pickable(dir, person),
  ])
  return desk(
    {
      space: slug,
      spaceEid: space.eid,
      spaces,
      view: 'connections',
      apps: [],
      drawn: [row],
    },
    env,
    { path: adminConnectionsPath(slug, person), name: name || person },
  )
}

// Where an address from before the inspector drew the directory's rows and an
// Operator's conversations is now, or null for a page still here. The
// spending audit (`format=json`) is read where it was.
let movedTo = (rest: string, q: URLSearchParams): string | null => {
  let [head, part, open] = rest.split('/')
  if (!rest || isList(rest)) {
    return `${PATH}/_web/${q.has('tests') ? 'tests' : rest || 'people'}`
  }
  // The conversations the spaces that spend had, newest first.
  if (rest == 'sessions') return `${PATH}/spending`
  if (!minted(head)) return null
  if (!part) return `${PATH}/_web/${head}`
  return part == 'operator' && q.get('format') != 'json'
    ? `${PATH}/${head}/_web/${open || 'sessions'}`
    : null
}

/** The admin's pages, at {@link PATH}, or null for any other path. */
export let answer = async (
  req: Request,
  env: Env,
  path: string,
  dir: Directory,
  c: Clock = clock(),
): Promise<Response | null> => {
  if (!adminPath(path)) return null
  // A look ahead (a pointer resting on a link, a browser's prefetch) is
  // answered with nothing to hold: a pointer passing down a list's rows would
  // ask the directory, and the Spending page many Operators,
  // a row at a time. A press draws the frame at once and reads the page then.
  if (lookingAhead(req)) return new Response(null, { status: 204 })
  let asked = new URL(req.url)
  let reading = req.method == 'GET' || req.method == 'HEAD'
  let inspection = path == ADMIN_CONNECTIONS
  // Signed out: sent to sign in and handed back here. Signed in as anybody
  // but the platform's admin: nothing is here, the same as a wrong address.
  let visitor = reading && await browsingAdmin(req, env)
  let who: string | null
  let signedIn = async () => {
    let person = visitor || (await sessionAt(req, env))?.person
    if (!person) return null
    return await admin({ dir, person }) ? person : ''
  }
  let via: string | undefined
  if (inspection && reading && req.headers.has('authorization')) {
    let meta = await dir.platform()
    let offered = meta &&
      await adminWho(env, req, (person) => dir.role(meta, person))
    who = offered?.role == 'owner' ? offered.person : ''
    via = offered?.via
  } else {
    who = await signedIn()
  }
  if (who == null) {
    return new Response(null, {
      status: 302,
      headers: {
        location: `/login?return=${
          encodeURIComponent(asked.pathname + asked.search)
        }`,
      },
    })
  }
  if (!who || !reading) return lost(env)
  if (inspection) {
    let by: Who = { person: who, role: 'owner', ...via ? { via } : {} }
    return inspectConnections(asked, env, dir, by)
  }
  let rest = path.slice(PATH.length + 1)
  let moved = movedTo(rest, asked.searchParams)
  if (moved) {
    return new Response(null, { status: 302, headers: { location: moved } })
  }
  let inspected = INSPECTED.exec(rest)
  if (inspected) return inspecting(req, env, dir, who, inspected)
  if (rest == 'replays/events') {
    return await replayEvents(keepingOf(env), asked.searchParams) ?? lost(env)
  }
  let tests = asked.searchParams.has('tests')
  let ready = await indexed(dir)
  let [counts, at, panes] = await c.time('directory_read', () =>
    Promise.all([
      countsOf(dir, tests, ready),
      shownAt(dir, rest, tests, ready),
      dir.panes(who),
    ]))
  let census = await c.time(
    'directory_gather',
    () => gather(dir, at.shown, ready),
  )
  let d = c.measure(
    'directory_summary',
    () => read(env, census, tests, counts, ready),
  )
  d.skin = panes.skin
  if (rest == 'invites') {
    return desk(
      d,
      {
        title: 'Invites',
        search: rowsSearch('Search invites and starters', 'section.Stack'),
      },
      'invites',
      invitesView(d),
    )
  }
  if (rest == 'builds') {
    return desk(
      d,
      { title: 'Visitor builds', search: rowsSearch('Search visitor builds') },
      'builds',
      buildsView(d, await opened(dir)),
    )
  }
  if (rest == 'support-contracts') {
    let rows = await allSupport(env)
    return desk(
      d,
      {
        title: 'Support contracts',
        search: rows.length > 0 && rowsSearch('Search support contracts'),
      },
      'support-contracts',
      rows.length
        ? listCard(rows.map((r) =>
          linkedRow(
            `${PATH}/support-contracts/${r.contract.space}`,
            r.slug,
            supportHours(r),
          )
        ))
        : empty('No support contracts'),
    )
  }
  if (rest == 'operator-timings') {
    let turn = asked.searchParams.get('turn') ?? undefined
    let title = 'Operator timings'
    if (turn && !minted(turn)) {
      return desk(d, title, rest, empty('That turn is missing.'), null, 404)
    }
    try {
      let parts = await timings(
        trackerAt(env.TRACKER, env.TRACKER_SECRET),
        turn,
      )
      return desk(
        d,
        {
          title,
          search: parts.length > 0 && h(Search, {
            label: 'Search Operator timings',
            items: turn ? 'tbody tr' : '.Rows_Item',
          }),
        },
        rest,
        operatorTimingView(parts, `${PATH}/${rest}`, turn),
      )
    } catch (error) {
      caught(error, { request: 'operator timings' })
      return desk(
        d,
        title,
        rest,
        empty('Operator timings are unavailable.'),
        null,
        503,
      )
    }
  }
  if (rest == 'calls') {
    let { calls, platformCalls } = await import('./speech.ts')
    let { CallsCard } = await import('@yaks/speech/ui')
    let offer = calls(await withPlatformKeys(env), await platformCalls(env))
    return desk(
      d,
      'Calls',
      rest,
      // Saved in place by the kit's Save bar (@yaks/ux save-browser), which
      // shows the save at once and posts in the background: a press never
      // waits on the write and a redirect, which took 245 ms of one.
      h(
        Form,
        { method: 'post', action: '/api/operator-calls', 'data-save': 'calls' },
        h(CallsCard, { offer }),
      ),
    )
  }
  if (rest == 'spending') {
    return drawnOn(
      d,
      rest,
      await spendingPage({
        dir,
        ready,
        free: freeOf(d),
        spending: (space) => spendingRead(env, space, who),
        creditKey: async () => (await withPlatformKeys(env)).ELEVENLABS_API_KEY,
      }),
    )
  }
  if (rest == 'visits') {
    let bots = asked.searchParams.has('bots')
    return drawnOn(d, rest, await visitsPage(dir, platformOf(env), bots))
  }
  let [section, inside] = rest.split('/')
  let found = inside && minted(inside)
    ? section == 'visits'
      ? await visitsAt(d, dir, env, inside, asked.searchParams.has('bots'))
      : section == 'support-contracts'
      ? await contractAt(d, dir, env, inside)
      : null
    : null
  if (found) return found
  if (section == 'letters') {
    return drawnOn(d, section, await lettersAt(dir, inside))
  }
  if (section == 'replays') {
    return drawnOn(
      d,
      section,
      await replaysAt(
        keepingOf(env).rows,
        inside ?? '',
        asked.searchParams,
      ),
    )
  }
  if (rest == 'funnel') {
    let days = Number(asked.searchParams.get('days')) || 7
    let f = await funnelOf(funnelAt(env, dir), days).catch((e) => {
      caught(e, { request: 'admin funnel' })
      return e instanceof Error ? e : new Error(String(e))
    })
    return desk(
      d,
      {
        title: 'Funnel',
        search: f && !(f instanceof Error) && funnelSearch(),
      },
      'funnel',
      funnelView(f, days),
    )
  }
  let [eid, part, ...past] = rest.split('/')
  let space = part == 'operator' && !past.length && await dir.at(eid)
  if (!space) {
    return desk(
      d,
      'Not in the directory',
      null,
      empty('Nothing in the directory has that id'),
      null,
      404,
    )
  }
  // The same bounded spending read as the page, with every helper retained
  // for audits rather than the page's first few and a combined remainder.
  let spending = await spendingRead(
    env,
    space,
    who,
    asked.searchParams.get('conversation') ?? undefined,
  )
  return spending instanceof Error
    ? Response.json({ message: spending.message }, { status: 503 })
    : Response.json(spending)
}
