import { ledgerOf } from './visit.ts'
import { type Row } from '@yaks/platform/directory-row'
import {
  around,
  buildsView,
  card,
  grouped,
  invited,
  invitesView,
  type Reading,
  referrals,
  refOf,
  rowsSearch,
  slugOf,
} from '@yaks/admin/admin-directory-view'
import { operatorTimingView } from '@yaks/operator/operator-timing-view'
import { bound as trackerAt } from '@yaks/tracker/remote'
import { timings } from '@yaks/tracker/timings'
import { minted } from '@yaks/graph'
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
import { possessive } from '@yaks/text'
import {
  detailRow,
  empty,
  linkedRow,
  listCard,
} from '@yaks/dashboard/page-parts'
import { funnelSearch, funnelView } from '@yaks/visits/admin-funnel-view'
// The platform admin's directory (T-124291): every person, space and app on
// yaks.app and what each uses, at /admin on the apex. A person's row says
// what the spaces they own spent this month (each against its own budget), the
// storage and apps of the spaces they own, and when they were last active; a
// space's says its own spend, storage, apps and latest use; an app's, its
// requests, visits, storage, version, owners, last deploy, last write to its
// store, last error and latest use. Each opens to a page of its own. The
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
// Only an owner of the `yak` space sees it, signed in by the platform's
// session cookie (`staff`); anybody else is told nothing is here, and an
// agent reads the same rows through `yak admin query yak/platform`. It only
// reads, and only what a page draws: a list's page of rows, in the order and
// with the test accounts left out as the directory works them out
// (@yaks/platform/directory-derived), each count down the side as a count,
// and the rows those rows point at by key (`gather`). Nothing is written and
// there is no socket, so an open tab costs the directory nothing. What a row says is
// kept on the rows as the app changes (@yaks/directory/used, usage.ts), so no
// store, tracker or analytics read waits under a list.
//
// The rows and pages are drawn by the worker's registry (@yaks/platform/directory-view);
// this file counts what each uses and draws the desk around them.
//
// A space's page opens on its Operator's conversations, every person's, each
// read and drawn as its own chat app reads and draws it (operator-page.ts
// `conversationOf`, `column`), with everything its model was told and
// offered, for inspecting while the Operator's prompts change (T-137672). They are read from the space's
// Builder object, which lets the admin in by the platform's administrative
// vouch. The Sessions page lists them across the most recently active spaces,
// newest first, each opening on that same page.

import { bound, type Env } from './env.ts'
import {
  appAbout,
  type Directory,
  directory,
  directoryOf,
  fetch as directoryFetch,
  idOf,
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
  activeSpaces,
  type Counts,
  countsOf,
  type Figures,
  gather,
  indexed,
  PAGE,
  type Page,
  seatPerson,
  seatSpace,
  shownAt,
  uses,
} from '@yaks/admin/census'
import { appSpace } from '@yaks/platform/directory-types'
import { personName, writers } from '@yaks/dashboard/stamps'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Card, Form, Group, Head, Search } from '@yaks/ui/parts'
import { esc } from '@yaks/html/escape'
import { markup, raw } from '@yaks/html'
import { lost, oops, shell } from './pages.ts'
import { adminFrame, deskFrame, FRAMED } from '@yaks/dashboard/frame'
import { LIVE } from '@yaks/web/picture'
import { icons } from '@yaks/dashboard/icons'
import {
  type AdminPage,
  adminPages,
  type AdminView,
  directoryLists as LISTS,
  isList,
  type List,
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
import { OPERATORS, receipted, spendingPage } from '@yaks/admin/admin-spending'
import { visitsPage } from '@yaks/visits/admin-visits-page'
import { GRAPH } from './operator-graph.ts'
import { caught } from '@yaks/workerd/defects'
import { keyed as withPlatformKeys } from './platform-keys.ts'
import { builderOf, INSPECT, storeInspect } from './build-door.ts'
import { type Listed, listed } from '@yaks/operator/operator-view'
import type { Inspecting } from '@yaks/operator/operator-inspect'
import {
  ADMIN,
  ADMIN_CONNECTIONS,
  adminConnectionsPath,
  adminPath,
  type MarkedApp,
} from '@yaks/platform/routes'
import { NAMES } from '@yaks/ui/navigate'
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

// Who may read it: an owner of the meta space, by the platform session cookie
// and nothing else, never a bearer token, which is what an agent holds. Null
// for nobody signed in, '' for somebody who is not the admin.
export let staff = async (req: Request, env: Env, dir: Directory) => {
  let person = (await sessionAt(req, env))?.person
  if (!person) return null
  return await admin({ dir, person }) ? person : ''
}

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

let tested = (d: Reading) => d.tests ? '?tests=1' : ''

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

// One page of a list, searched: a word finds every row that says it, and the
// next page starts after the last row this one draws.
export let listing = (
  d: Reading,
  key: List,
  q: string,
  { rows: found, hidden, next }: Page,
) => {
  let what = LISTS[key].title.toLowerCase()
  let asked = (more: Record<string, string>) => {
    let at = new URLSearchParams({
      ...q ? { q } : {},
      ...d.tests ? { tests: '1' } : {},
      ...more,
    }).toString()
    return `${PATH}/${key}${at ? `?${at}` : ''}`
  }
  let toggle = d.tests
    ? h('a', {
      className: 'Directory_Toggle',
      [NAMES]: LISTS[key].title,
      href: `${PATH}/${key}${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    }, 'Leave out test accounts')
    : hidden
    ? h('a', {
      className: 'Directory_Toggle',
      [NAMES]: LISTS[key].title,
      href: `${PATH}/${key}?tests=1${q ? `&q=${encodeURIComponent(q)}` : ''}`,
    }, `Show ${hidden} more from test accounts`)
    : null
  return h(
    Fragment,
    null,
    toggle,
    found.length
      ? card(found.map((r) => drawn(r, 'Directory.List.Tile', around(d, r))))
      : empty(q ? `Nothing here says “${q}”` : `No ${what} yet`),
    next &&
      h('a', {
        className: 'Directory_Toggle',
        [NAMES]: LISTS[key].title,
        href: asked({ after: next }),
      }, `Next ${PAGE}`),
  )
}

export let list = (d: Reading, key: List, q: string, found: Page) =>
  desk(
    d,
    {
      title: LISTS[key].title,
      search: h(
        Search,
        {
          label: `Search ${LISTS[key].title.toLowerCase()}`,
          defaultValue: q,
          action: `${PATH}/${key}`,
          'data-search-get': '',
        },
        d.tests && h(Form.Hidden, { name: 'tests', value: '1' }),
      ),
    },
    key,
    listing(d, key, q, found),
  )

export let possessions = (d: Reading, r: Row) => {
  let c = d.census
  let byId = (eid: string) =>
    [...c.people, ...c.spaces, ...c.apps].find((x) => x.entity.eid == eid)
  let seats = c.seats.filter((s) => seatPerson(s) == r.entity.eid)
  let held = (role: string) =>
    seats.filter((s) => s.member!.role == role)
      .flatMap((s) => byId(seatSpace(s)) ?? [])
  let owns = new Set(held('owner').map((s) => s.entity.eid))
  let brought = invited(d).filter((i) =>
    idOf(i.referral!.inviter!) == r.entity.eid
  )
  return h(
    Fragment,
    null,
    grouped(d, 'Owner of', held('owner')),
    grouped(d, 'Editor of', held('editor')),
    grouped(d, 'Viewer of', held('viewer')),
    grouped(d, 'Apps', c.apps.filter((a) => owns.has(appSpace(a)))),
    brought.length
      ? h(Fragment, null, h(Group, null, 'Invited'), referrals(d, brought))
      : null,
  )
}

// Who visited these apps of one space, each drawn as its owner's Visits page
// draws it (@yaks/visits/visits-view), read as the admin.
let visiting = async (env: Env, d: Reading, apps: Row[], bots: boolean) => {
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
  let site = `https://${spaceHost(d.env, slugOf(d, appSpace(apps[0])))}`
  return h(
    Fragment,
    null,
    h(Group, null, 'Visits'),
    botTabs(bots),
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

// One row's page: its own facts, drawn by its renderer, then what it holds.
export let page = async (
  d: Reading,
  dir: Directory,
  r: Row,
  env: Env,
  bots = false,
) => {
  let c = d.census
  let byId = (eid: string) =>
    [...c.people, ...c.spaces, ...c.apps].find((x) => x.entity.eid == eid)
  let ctx: Record<string, unknown> = around(d, r)
  let more: ReactElement | null = r.person ? possessions(d, r) : null
  let key: List = r.person ? 'people' : r.space ? 'spaces' : 'apps'
  if (r.space) {
    let seats = c.seats.filter((s) => seatSpace(s) == r.entity.eid)
    let held = (role: string) =>
      seats.filter((s) => s.member!.role == role)
        .flatMap((s) => byId(seatPerson(s)) ?? [])
    ctx.owners = held('owner').map((p) => refOf(d, p))
    let space = spaceOf(r)
    let apps = c.apps.filter((a) => appSpace(a) == r.entity.eid)
    let [support, retry, visits] = await Promise.all([
      supportFor(env, space),
      setupWaiting(env, space),
      visiting(env, d, apps, bots),
    ])
    let subscription = space.plan?.status == 'canceled' ||
        space.plan?.status == 'incomplete_expired'
      ? undefined
      : space.plan?.subscription
    more = h(
      Fragment,
      null,
      h(
        'p',
        null,
        h(
          'a',
          { href: `${PATH}/${r.entity.eid}/operator` },
          `${
            possessive(spaceOf(r).operator)
          } conversations, and what its model was told`,
        ),
      ),
      h(
        'p',
        null,
        h(
          'a',
          { href: `${PATH}/${r.entity.eid}/_web`, target: '_blank' },
          `Inspect ${possessive(spaceOf(r).operator)} store`,
        ),
      ),
      contractAdmin(
        space.slug,
        support?.contract,
        support ?? undefined,
        subscription,
        todayOf(env),
        retry,
      ),
      grouped(d, 'Owners', held('owner')),
      held('owner').map((owner) =>
        h(
          'p',
          { key: owner.entity.eid },
          h(
            'a',
            { href: adminConnectionsPath(space.slug, owner.entity.eid) },
            `View Connections as ${personName(owner)}`,
          ),
        )
      ),
      grouped(d, 'Editors', held('editor')),
      grouped(d, 'Viewers', held('viewer')),
      grouped(d, 'Apps', apps),
      visits,
    )
  }
  if (r.app) {
    let home = byId(appSpace(r))
    let from = r.installed?.of ? d.apps.get(idOf(r.installed.of)) : undefined
    let [deploys, visits] = await Promise.all([
      dir.deploys(appAbout(r)),
      visiting(env, d, [r], bots),
    ])
    ctx.home = home ? refOf(d, home) : undefined
    ctx.from = from ? refOf(d, from) : undefined
    ctx.deploys = deploys.length
    ctx.message = deploys.find((v) => v.version == r.app!.version)?.message ??
      undefined
    let copies = c.apps.filter((a) =>
      a.installed?.of && idOf(a.installed.of) == r.entity.eid
    )
    more = h(Fragment, null, visits, grouped(d, 'Installed as', copies))
  }
  return desk(
    d,
    (r.app && r.doc?.title) || refOf(d, r).name,
    key,
    h(Fragment, null, raw(drawn(r, 'Directory.Page', ctx)), more),
    h(
      'a',
      {
        className: 'Head_Address',
        href: `${PATH}/${key}${tested(d)}`,
        [NAMES]: LISTS[key].title,
      },
      LISTS[key].title,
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
let failed = (e: Error) => empty(`The Operator could not be read: ${e.message}`)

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

// A space's Operator, inspected: every person's conversation with it and the
// work each started, or, with `open`, one of them drawn as its chat app
// draws it. Each is read when asked, so a reload shows what has happened.
let operatorPage = async (
  d: Reading,
  env: Env,
  r: Row,
  person: string,
  open: string,
) => {
  let space = spaceOf(r)
  let home = `${PATH}/${r.entity.eid}/operator`
  let back = (to: string, said: string) =>
    h('a', {
      className: 'Head_Address',
      href: `${to}${tested(d)}`,
      [NAMES]: said,
    }, said)
  if (!open) {
    let items = await asking(env, space, person, { read: 'work' })
    return desk(
      d,
      {
        title: `${possessive(space.operator)} conversations`,
        search: !(items instanceof Error) && items.length > 0 &&
          rowsSearch('Search conversations'),
      },
      'spaces',
      items instanceof Error ? failed(items) : items.length
        ? h(
          Card,
          { as: 'div' },
          raw(listed(items, (w) => `${home}/${w.open}`)),
        )
        : empty('Nobody has talked to this Operator yet'),
      back(`${PATH}/${r.entity.eid}`, space.slug),
    )
  }
  // Read and drawn as the chat app reads and draws it.
  let { column, conversationOf } = await import('./operator-page.ts')
  let talked = await conversationOf(
    env,
    space,
    vouch(person),
    open,
    { everyone: true, opens: home },
  ).catch((e) => {
    caught(e, { request: 'admin operator conversation' })
    return e instanceof Error ? e : new Error(String(e))
  })
  let found = !(talked instanceof Error) && !!talked.html
  return desk(
    d,
    talked instanceof Error || !talked.title
      ? 'Not a conversation'
      : talked.title,
    'spaces',
    talked instanceof Error
      ? failed(talked)
      : found
      ? column(talked.html)
      : empty('This Operator has no conversation with that id'),
    back(home, `${possessive(space.operator)} conversations`),
    talked instanceof Error || found ? 200 : 404,
  )
}

// A space's Operator store, inspected: the browsing app and the inspector over
// every row of it (config.ts `inspectorPlugins`), mounted as an app's is
// (web.ts) with its reads at `/api`. It only reads: there is no `/apply` here,
// and the page names no owner to write as. Each read of the store is recorded
// first, and one that cannot be is refused.
let INSPECTED = /^([^/]+)\/(?:(_web)(?:\/(.*))?|api\/(query|vocab|ws))$/
let inspecting = async (
  req: Request,
  env: Env,
  dir: Directory,
  person: string,
  [, eid, page, file = '', door]: string[],
): Promise<Response> => {
  let space = minted(eid) ? await dir.at(eid) : null
  if (!space) return lost(env)
  if (page) {
    let { webAsset, webPage } = await import('./web.ts')
    return file.startsWith('web/')
      ? webAsset(req, env, file.slice('web/'.length))
      : webPage(req, env, `${PATH}/${eid}`, person, true)
  }
  // An app's page is on the same site, so its socket would carry the cookie.
  if (
    door == 'ws' && req.headers.get('origin') != new URL(req.url).origin
  ) return new Response(null, { status: 403 })
  let who: Who = vouch(person)
  if (
    door != 'vocab' &&
    !await recorded(stamping(env), who, {
      operation: 'operator_inspect',
      space: space.eid,
    })
  ) return oops(env, undefined, true)
  let { storeAnswer } = await import('./operator-page.ts')
  return storeAnswer(req, env, space, who, door as 'query' | 'vocab' | 'ws', {
    [INSPECT]: '1',
  })
}

// How many spaces the Sessions page asks, and how many sessions it shows.
let SPACES = 30
let SESSIONS = 100

// Every person's sessions with the Operator in the most recently active
// spaces, newest first, each saying its space and opening on its page, then
// the spaces whose Operator could not be read.
let sessionsPage = async (
  d: Reading,
  dir: Directory,
  env: Env,
  person: string,
) => {
  let spaces = await activeSpaces(dir, d.tests, d.ready, SPACES, OPERATORS)
  let asked = await Promise.all(spaces.map(async (r) => ({
    r,
    items: await asking(env, spaceOf(r), person, { read: 'work' }),
  })))
  let all = asked
    .flatMap(({ r, items }) =>
      items instanceof Error ? [] : items.map((w) => ({
        ...w,
        where: r.space!.slug,
        space: r.entity.eid,
      }))
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, SESSIONS)
  let unread = asked.filter((a) => a.items instanceof Error)
  return desk(
    d,
    {
      title: 'Sessions',
      search: h(Search, { label: 'Search sessions', items: '[data-help]' }),
    },
    'sessions',
    h(
      Fragment,
      null,
      all.length
        ? h(
          Card,
          { as: 'div' },
          raw(listed<Listed & { space: string }>(
            all,
            (w) => `${PATH}/${w.space}/operator/${w.open}`,
          )),
        )
        : empty('Nobody has talked to an Operator yet'),
      unread.length
        ? h(
          Fragment,
          null,
          h(Group, null, 'Could not be read'),
          listCard(unread.map(({ r, items }) =>
            detailRow(r.space!.slug, (items as Error).message)
          )),
        )
        : null,
    ),
  )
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

/** The admin's directory, at {@link PATH}, or null for any other path. */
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
  // ask the directory, and the Sessions and Spending pages thirty Operators,
  // a row at a time. A press draws the frame at once and reads the page then.
  if (lookingAhead(req)) return new Response(null, { status: 204 })
  let asked = new URL(req.url)
  let reading = req.method == 'GET' || req.method == 'HEAD'
  let inspection = path == ADMIN_CONNECTIONS
  // Signed out: sent to sign in and handed back here. Signed in as anybody
  // but the platform's admin: nothing is here, the same as a wrong address.
  let visitor = reading && await browsingAdmin(req, env)
  let who: string | null
  let via: string | undefined
  if (inspection && reading && req.headers.has('authorization')) {
    let meta = await dir.platform()
    let offered = meta &&
      await adminWho(env, req, (person) => dir.role(meta, person))
    who = offered?.role == 'owner' ? offered.person : ''
    via = offered?.via
  } else {
    who = visitor
      ? await admin({ dir, person: visitor }) ? visitor : ''
      : await staff(req, env, dir)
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
  let rest = path.slice(PATH.length + 1) || 'people'
  let inspected = INSPECTED.exec(rest)
  if (inspected) return inspecting(req, env, dir, who, inspected)
  if (rest == 'replays/events') {
    return await replayEvents(keepingOf(env), asked.searchParams) ?? lost(env)
  }
  let tests = asked.searchParams.has('tests')
  let q = asked.searchParams.get('q') ?? ''
  let after = asked.searchParams.get('after') ?? ''
  let ready = await indexed(dir)
  let [counts, at, panes] = await c.time('directory_read', () =>
    Promise.all([
      countsOf(dir, tests, ready),
      shownAt(dir, rest, tests, q, after, ready),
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
  if (isList(rest)) {
    return c.measure('render', () => list(d, rest, q, at.found!))
  }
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
  if (rest == 'sessions') return await sessionsPage(d, dir, env, who)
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
            `${PATH}/${r.contract.space}#support-contract`,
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
  let [, part, open = ''] = rest.split('/')
  let r = at.row
  if (
    !r || !(r.person || r.space || r.app) ||
    part && !(part == 'operator' && r.space)
  ) {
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
  if (
    part == 'operator' && !open && asked.searchParams.get('format') == 'json'
  ) {
    let spending = await spendingRead(
      env,
      spaceOf(r),
      who,
      asked.searchParams.get('conversation') ?? undefined,
    )
    return spending instanceof Error
      ? Response.json({ message: spending.message }, { status: 503 })
      : Response.json(spending)
  }
  return part
    ? await operatorPage(d, env, r, who, open)
    : await page(d, dir, r, env, asked.searchParams.has('bots'))
}
