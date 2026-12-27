/**
 * The platform admin's pages, at /admin on the apex. Its people, spaces and
 * apps are the directory's own store in the inspector, at /admin/_web, and a
 * space's Operator store is at /admin/<space>/_web (`inspecting`). The pages
 * here are those that count or change something no single row says. The
 * Invites page says who signed up through whose invite and the month each
 * first app gave, and who was given the starter and when. The Visitor builds
 * page says how many builds the home page's box opened today against the
 * day's cap, what each spent against its budget and which were kept by
 * signing up (@yaks/directory/newcomer, D-146737).
 * The Visits page counts every space's and app's visits together, test
 * spaces apart, from one platform-wide analytics read (@yaks/visits/page-views `platformOf`).
 * The Letters page lists the outreach trials (@yaks/mail/outreach-trial):
 * what every space's Operator would email its people, one letter a space
 * beside what it was told, never sent.
 * The Calls page is where the admin picks how every Operator's calls are
 * answered (@yaks/speech/ui `CallsCard`): its form posts to a door of its
 * own (./calls.ts), so the desk itself still only reads.
 *
 * Only an owner of the `yak` space sees any of it, signed in by the platform's
 * session cookie; anybody else is told nothing is here, and an agent reads the
 * same rows through `yak admin query yak/platform`. It only reads. A page here
 * reads only what it draws, each count down the side as a count, and holds no
 * socket; the inspector holds one, and each query and socket it opens is
 * recorded. Test accounts are left out unless asked for.
 *
 * @module
 */
import { type Row } from '@yaks/platform/directory-row'
import {
  buildsView,
  invitesView,
  type Reading,
  rowsSearch,
} from './admin-directory-view.ts'
import { operatorTimingView } from '@yaks/operator/operator-timing-view'
import { bound as trackerAt } from '@yaks/tracker/remote'
import { timings } from '@yaks/tracker/timings'
import { minted } from '@yaks/graph'
import { line } from '@yaks/query'
import { platformSpace } from '@yaks/platform/names'
import {
  contractAdmin,
  supportHours,
} from '@yaks/selling/support-contract-view'
import { empty, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import { funnelSearch, funnelView } from '@yaks/visits/admin-funnel-view'
import { freeBudgetOf } from '@yaks/billing/budget'
import { opened } from '@yaks/directory/newcomer'
import type { Who } from '@yaks/platform/caller'
import {
  type Counts,
  countsOf,
  type Figures,
  gather,
  indexed,
  shownAt,
  uses,
} from './census.ts'
import { appSpace } from '@yaks/platform/directory-types'
import { writers } from '@yaks/dashboard/stamps'
import { createElement as h, Fragment } from 'react'
import { Form, Search } from '@yaks/ui/parts'
import { lost } from '@yaks/site/status-pages'
import { isList } from '@yaks/dashboard/admin-nav'
import { spaceHost } from '@yaks/platform/host'
import { DAYS } from '@yaks/cloudflare/view-queries'
import { appVisits, botTabs } from '@yaks/visits/visits-view'
import {
  type FunnelDoor,
  funnelDoor as funnelAnswer,
  funnelOf,
} from '@yaks/visits/admin-funnel'
import { lettersAt } from './admin-letters-view.ts'
import { replayEvents, replaysAt } from './admin-replays-view.ts'
import { spendingPage } from './admin-spending.ts'
import { visitsPage } from '@yaks/visits/admin-visits-page'
import { GRAPH } from '@yaks/operator/operator-graph'
import { caught } from '@yaks/workerd/defects'
import {
  ADMIN,
  ADMIN_CONNECTIONS,
  adminPath,
  type MarkedApp,
} from '@yaks/platform/routes'
import { lookingAhead } from '@yaks/ui/ahead'
import { type Clock, clock } from '@yaks/workerd/timing'
import { admin } from '@yaks/identity/admission'
import { type Directory, spaceOf } from '@yaks/directory/directory'
import { NOT_ON } from '@yaks/dashboard/visit-counts'
import { platformOf, statsFor, statsOf } from '@yaks/visits/page-views'
import type { AdminEnv, AdminHost } from './admin-host.ts'
import { browsingAdmin } from './browse-door.ts'
import { desk, drawnOn } from './admin-desk.ts'
import { INSPECTED, inspections } from './admin-inspect.ts'

/** Where the admin's pages are. */
export let PATH: string = ADMIN

// An app as the owner's pages name it.
let marked = (r: Row): MarkedApp => ({
  eid: r.entity.eid,
  slug: r.app!.slug ?? r.former?.slug ?? '',
  title: r.doc?.title ?? '',
})

// Where an address from before the inspector drew the directory's rows and an
// Operator's conversations is now, or null for a page still here.
let movedTo = (rest: string, q: URLSearchParams): string | null => {
  let [head, part, open] = rest.split('/')
  if (!rest || isList(rest)) {
    return `${PATH}/_web/${q.has('tests') ? 'tests' : rest || 'people'}`
  }
  // The conversations the spaces that spend had, newest first.
  if (rest == 'sessions') return `${PATH}/spending`
  if (!minted(head)) return null
  if (!part) return `${PATH}/_web/${head}`
  return part == 'operator'
    ? `${PATH}/${head}/_web/${open || 'sessions'}`
    : null
}

/** The admin's doors. */
export type AdminDoor<E> = {
  /** The admin's pages, at {@link PATH}, or null for any other path. */
  answer: (
    req: Request,
    env: E,
    path: string,
    dir: Directory,
    c?: Clock,
  ) => Promise<Response | null>
  /** The funnel as data, at `/api/funnel`. */
  funnelDoor: (req: Request, env: E) => Promise<Response>
}

/** The admin's doors over a host. */
export let adminDoor = <E extends AdminEnv>(
  host: AdminHost<E>,
): AdminDoor<E> => {
  let { inspecting, inspectConnections } = inspections(host)

  let read = (
    env: E,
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
      drawn: host.drawn,
      census,
      counts,
      uses: uses(census),
      writers: writers([...census.people, ...census.agents]),
      spaces: new Map(
        census.spaces.map((
          r,
        ) => [r.entity.eid, { ...spaceOf(r), freeMonthly }]),
      ),
      apps: new Map(census.apps.map((r) => [r.entity.eid, r])),
      tests,
      ready,
    }
  }

  // Who visited these apps of one space, each drawn as its owner's Visits page
  // draws it (@yaks/visits/visits-view), read as the admin.
  let visiting = async (
    env: E,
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

  // Who visited an app, or each app of a space.
  let visitsAt = async (
    d: Reading,
    dir: Directory,
    env: E,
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
  let contractAt = async (d: Reading, dir: Directory, env: E, eid: string) => {
    let space = await dir.at(eid)
    if (!space) return null
    let [support, retry] = await Promise.all([
      host.supportFor(env, space),
      host.setupWaiting(env, space),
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
        host.todayOf(env),
        retry,
      ),
    )
  }

  // What the funnel is read with (@yaks/visits/admin-funnel).
  let funnelAt = (env: E, dir: Directory): FunnelDoor => ({
    env,
    dir,
    ledger: host.ledger(env),
    who: (req, roleOf) => host.adminWho(env, req, roleOf),
    operator: async (space, q) => {
      let answer = await host.builder(env, space)(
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

  let funnelDoor = (req: Request, env: E): Promise<Response> =>
    funnelAnswer(
      req,
      funnelAt(env, host.directory(env)),
    )

  /** The admin's pages, at {@link PATH}, or null for any other path. */
  let answer = async (
    req: Request,
    env: E,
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
      let person = visitor || (await host.sessionAt(req, env))?.person
      if (!person) return null
      return await admin({ dir, person }) ? person : ''
    }
    let via: string | undefined
    if (inspection && reading && req.headers.has('authorization')) {
      let meta = await dir.platform()
      let offered = meta &&
        await host.adminWho(env, req, (person) => dir.role(meta, person))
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
      return await replayEvents(host.replays(env), asked.searchParams) ??
        lost(env)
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
        {
          title: 'Visitor builds',
          search: rowsSearch('Search visitor builds'),
        },
        'builds',
        buildsView(d, await opened(dir)),
      )
    }
    if (rest == 'support-contracts') {
      let rows = await host.allSupport(env)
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
      let { calls } = await import('@yaks/speech/choices')
      let { platformCalls } = await import('./calls.ts')
      let { CallsCard } = await import('@yaks/speech/ui')
      let offer = calls(
        await host.speechKeyed(env),
        await platformCalls(host.meta(env)),
      )
      return desk(
        d,
        'Calls',
        rest,
        // Saved in place by the kit's Save bar (@yaks/ux save-browser), which
        // shows the save at once and posts in the background: a press never
        // waits on the write and a redirect, which took 245 ms of one.
        h(
          Form,
          {
            method: 'post',
            action: '/api/operator-calls',
            'data-save': 'calls',
          },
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
          creditKey: () => host.creditKey(env),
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
          host.replays(env).rows,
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
    return desk(
      d,
      'Not in the directory',
      null,
      empty('Nothing in the directory has that id'),
      null,
      404,
    )
  }

  return { answer, funnelDoor }
}
