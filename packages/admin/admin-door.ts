/**
 * The platform admin's directory, at /admin on the apex: every person, space
 * and app on yaks.app and what each uses. A person's row says what they spent
 * this month, the storage and apps of the spaces they own, and when they were
 * last active; a space's says its own spend, storage, apps and latest use; an
 * app's, its requests, visits, storage, version, owners, last deploy, last
 * write to its store, last error and latest use. Each opens to a page of its
 * own (./admin-entities.ts), and a space's opens on its Operator's
 * conversations (./admin-operators.ts), which the Sessions page lists across
 * spaces. The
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
 * same rows through `yak admin query yak/platform`. It only reads, and only
 * what a page draws: a list's page of rows, in the order and with the test
 * accounts left out as the directory works them out, each count down the side
 * as a count, and the rows those rows point at by key (./census.ts `gather`).
 * No page here holds a socket. For an agent, the directory's own store is in
 * the inspector at /admin/_web and a space's Operator store at
 * /admin/<space>/_web (`inspecting`); no page of the admin's side leads there.
 *
 * @module
 */
import { type Row } from '@yaks/platform/directory-row'
import {
  buildsView,
  invitesView,
  NAME,
  NEWEST,
  type Reading,
  rowsRefine,
} from './admin-directory-view.ts'
import { operatorTimingView } from '@yaks/operator/operator-timing-view'
import { bound as trackerAt } from '@yaks/tracker/remote'
import { timings } from '@yaks/tracker/timings'
import { minted } from '@yaks/graph'
import { platformSpace } from '@yaks/platform/names'
import { supportHours } from '@yaks/selling/support-contract-view'
import { empty, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import { funnelSearch, funnelView } from '@yaks/visits/admin-funnel-view'
import { start } from '@yaks/visits/funnel-read'
import { arrivals } from '@yaks/visits/arrivals'
import { recent, sessionsOf } from '@yaks/replay'
import { freeBudgetOf } from '@yaks/billing/budget'
import { opened } from '@yaks/directory/newcomer'
import type { Who } from '@yaks/platform/caller'
import { carries, refinedAt } from '@yaks/ux/refine-form'
import {
  type At,
  type Counts,
  countsOf,
  type Figures,
  gather,
  shownAt,
  suggesting,
  uses,
} from './census.ts'
import { writers } from '@yaks/dashboard/stamps'
import { createElement as h } from 'react'
import { Form } from '@yaks/ui/parts'
import { lost } from '@yaks/site/status-pages'
import { isList } from '@yaks/dashboard/admin-nav'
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
import { ADMIN, ADMIN_CONNECTIONS, adminPath } from '@yaks/platform/routes'
import { lookingAhead } from '@yaks/ui/ahead'
import { type Clock, clock } from '@yaks/workerd/timing'
import { admin } from '@yaks/identity/admission'
import { type Directory, spaceOf } from '@yaks/directory/directory'
import { platformOf } from '@yaks/visits/page-views'
import type { AdminEnv, AdminHost } from './admin-host.ts'
import { browsingAdmin } from './browse-door.ts'
import { desk, drawnOn } from './admin-desk.ts'
import { list, page } from './admin-entities.ts'
import { operatorPage, sessionsPage, spendingRead } from './admin-operators.ts'
import { INSPECTED, inspections } from './admin-inspect.ts'

/** Where the admin's pages are. */
export let PATH: string = ADMIN

// Where a page the inspector linked to is now: on its space's or app's own.
let movedTo = (rest: string, q: URLSearchParams): string | null => {
  let [section, eid] = rest.split('/')
  if (!eid || !minted(eid)) return null
  return section == 'support-contracts'
    ? `${PATH}/${eid}#support-contract`
    : section == 'visits'
    ? `${PATH}/${eid}${q.has('bots') ? '?bots=1' : ''}`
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
    }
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
    let rest = path.slice(PATH.length + 1) || 'people'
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
    let refined = refinedAt(asked.searchParams)
    if (isList(rest) && asked.searchParams.has('rows')) {
      return Response.json(await suggesting(dir, rest, tests), {
        headers: { 'cache-control': 'private, no-store' },
      })
    }
    let refused = ''
    let after = asked.searchParams.get('after') ?? ''
    let [counts, at, panes] = await c.time('directory_read', () =>
      Promise.all([
        countsOf(dir, tests),
        shownAt(dir, rest, tests, refined, after).catch((error): At => {
          // A condition the directory cannot answer is said on its list.
          let { status, message } = error as Error & { status?: number }
          if (!isList(rest) || !status || status >= 500) throw error
          refused = message.split('\n')[0]
          return { shown: {} }
        }),
        dir.panes(who),
      ]))
    let census = await c.time(
      'directory_gather',
      () => gather(dir, at.shown),
    )
    let d = c.measure(
      'directory_summary',
      () => read(env, census, tests, counts),
    )
    d.skin = panes.skin
    d.refined = refined
    if (isList(rest)) {
      return c.measure(
        'render',
        () => list(d, rest, refined, at.found, refused),
      )
    }
    if (rest == 'invites') {
      return desk(
        d,
        {
          title: 'Invites',
          search: rowsRefine({
            list: 'invites',
            label: 'Filter invites and starters',
            groups: 'section.Stack',
            orders: [NEWEST, NAME],
          }),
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
          search: rowsRefine({
            list: 'builds',
            label: 'Filter visitor builds',
            orders: [
              NEWEST,
              NAME,
              { key: 'spent', label: 'Most spent', by: '-build.spent' },
            ],
          }),
        },
        'builds',
        buildsView(
          d,
          ...await Promise.all([opened(dir), opened(dir, undefined, true)]),
        ),
      )
    }
    if (rest == 'sessions') return await sessionsPage(host, d, dir, env, who)
    if (rest == 'support-contracts') {
      let rows = await host.allSupport(env)
      return desk(
        d,
        {
          title: 'Support contracts',
          search: rows.length > 0 && rowsRefine({
            list: 'support-contracts',
            label: 'Filter support contracts',
            orders: [
              NAME,
              { key: 'used', label: 'Most used', by: '-contract.used' },
            ],
          }),
        },
        'support-contracts',
        rows.length
          ? listCard(rows.map((r) =>
            linkedRow(
              `${PATH}/${r.contract.space}#support-contract`,
              r.slug,
              supportHours(r),
              undefined,
              carries({
                doc: { title: r.slug },
                contract: { used: r.used, left: r.left },
              }),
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
            search: parts.length > 0 && rowsRefine({
              list: turn ? 'operator-turn' : 'operator-timings',
              label: 'Filter Operator timings',
              ...turn ? { items: 'tbody tr' } : {
                orders: [
                  NEWEST,
                  { key: 'slow', label: 'Slowest', by: '-turn.first_word' },
                ],
              },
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
          free: freeBudgetOf(
            census.spaces.find((r) => platformSpace(r.space)),
          ),
          spending: (space) => spendingRead(host, dir, env, space, who),
          creditKey: () => host.creditKey(env),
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
          host.replays(env).rows,
          inside ?? '',
          asked.searchParams,
        ),
      )
    }
    if (rest == 'funnel') {
      let days = Number(asked.searchParams.get('days')) || 7
      let window = start(days)
      let f = funnelOf(funnelAt(env, dir), window).catch((e) => {
        caught(e, { request: 'admin funnel' })
        return e instanceof Error ? e : new Error(String(e))
      })
      // These sections share the window, not the counts. A slow one must not
      // hold up the start of another, and a failure leaves the counts intact.
      let beside = async <T>(part: string, read: () => Promise<T>) => {
        if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT) return
        try {
          return await read()
        } catch (e) {
          caught(e, { request: `admin funnel ${part}` })
        }
      }
      let [counted, ads, people, views] = await Promise.all([
        f,
        beside('ads', () => host.ads(env, dir)),
        beside(
          'people',
          () => arrivals(host.ledger(env), window.toISOString()),
        ),
        beside('replays', () => recent(host.replays(env).rows, window, 400)),
      ])
      return desk(
        d,
        {
          title: 'Funnel',
          search: counted && !(counted instanceof Error) && funnelSearch(),
        },
        'funnel',
        funnelView(counted, days, {
          ads,
          people,
          sessions: sessionsOf(views ?? []).slice(0, 12).map((s) => ({
            session: s.session,
            at: s.views[0].at,
            paths: s.views.map((v) => v.path),
            width: s.views[0].width,
          })),
        }),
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
        host,
        dir,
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
      ? await operatorPage(host, d, env, r, who, open)
      : await page(host, d, dir, r, env, asked.searchParams.has('bots'))
  }

  return { answer, funnelDoor }
}
