/**
 * The admin's Replays pages: yaks.app's own pages recorded for replay
 * (@yaks/replay), each page's heatmaps and each browser tab's session, read
 * from the store and bucket the host keeps them in.
 *
 * @module
 */
import { createElement as h, Fragment } from 'react'
import type { Objects } from '@yaks/blob'
import { minted } from '@yaks/graph'
import {
  type Brought,
  broughtBy,
  type By,
  eventsOf,
  heat,
  KEEP_DAYS,
  lasted,
  reached,
  recent,
  type Rows as Kept,
  type Screen,
  screenOf,
  type Session,
  session as sessionViews,
  sessionsOf,
  type View,
} from '@yaks/replay'
import { Button, Group, Rows } from '@yaks/ui/parts'
import { day } from '@yaks/ui/relative'
import { carries } from '@yaks/ux/refine-form'
import { NAME, NEWEST, rowsRefine } from './admin-directory-view.ts'
import { type AdminView, adminView } from '@yaks/dashboard/admin-nav'
import { empty, facts, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import { campaignSays } from '@yaks/visits/funnel'
import { ADMIN } from '@yaks/platform/routes'

type Reads = Pick<Kept, 'query'>

let date = (at: string) => day(at, 'UTC')

// yaks.app's own pages recorded for replay (@yaks/replay):
// each page's views over the last 30 days with its heatmaps, a phone's and a
// wider window's, then each browser tab's page views, newest first, each
// opening on its player.
let REPLAYS = `${ADMIN}/replays`
let REPLAY_DAYS = 30
let replaySince = (days = REPLAY_DAYS) =>
  new Date(Date.now() - days * 86_400_000)
let heatHref = (path: string, on: Screen) =>
  `${REPLAYS}/heatmap?path=${encodeURIComponent(path)}&on=${on}`
let eventsHref = (session: string, view?: string) =>
  `${REPLAYS}/events?session=${session}${view ? `&view=${view}` : ''}`
let seconds = (ms: number) =>
  ms < 60_000
    ? `${Math.round(ms / 1000)} s`
    : `${Math.floor(ms / 60_000)} min ${Math.round(ms % 60_000 / 1000)} s`
let when = (at: string) => `${date(at)} ${at.slice(11, 16)} UTC`

// What brought a page view's browser, in a few words, or '' where its
// recording says nothing of it.
let broughtSays = (b: Brought) =>
  b.campaign
    ? [campaignSays(b.campaign), b.content].filter(Boolean).join(' · ')
    : b.from || (b.app ? "An app's badge" : '')

// A session a row, opening on its player: when, how long and on what, then
// what brought it, unless `told` above the list, and the pages it saw.
let sessionRows = (sessions: Session[], told = false) =>
  listCard(
    sessions.slice(0, 200).map((s) => {
      let from = told ? '' : s.views.map(broughtSays).find(Boolean)
      let on = screenOf(s.views[0].width) == 'phone' ? 'Phone' : 'Desktop'
      return h(
        Rows.Item,
        {
          as: 'li',
          key: s.session,
          ...carries({
            created: { at: s.views[0].at },
            session: {
              screen: on.toLowerCase(),
              seconds: Math.round(lasted(s) / 1000),
              pages: s.views.length,
              from: s.views.map(broughtSays).find(Boolean) || undefined,
            },
          }),
        },
        h(
          Rows.Main,
          null,
          h(
            Rows.Name,
            null,
            h(
              Rows.Open,
              { href: `${REPLAYS}/${s.session}` },
              when(s.views[0].at),
            ),
          ),
          h(Rows.Meta, null, `${seconds(lasted(s))} · ${on}`),
        ),
        h(
          Rows.Detail,
          { mod: 'plain' },
          from ? h('div', null, from) : null,
          h('div', null, s.views.map((v) => v.path).join(' → ')),
        ),
      )
    }),
  )

// Each campaign and each of its links that brought a view, most views first,
// opening the sessions it brought.
let campaignRows = (views: View[]) =>
  [...Map.groupBy(
    views.filter((v) => v.campaign),
    (v) =>
      String(
        new URLSearchParams({
          campaign: v.campaign!,
          ...v.content ? { content: v.content } : {},
        }),
      ),
  )].toSorted((a, b) => b[1].length - a[1].length)
    .map(([q, all]) =>
      linkedRow(
        `${REPLAYS}?${q}`,
        broughtSays(all[0]),
        `${all.length} ${all.length == 1 ? 'view' : 'views'}`,
        undefined,
        carries({
          doc: { title: broughtSays(all[0]) },
          page: { views: all.length },
        }),
      )
    )

let LONGEST = { key: 'longest', label: 'Longest', by: '-session.seconds' }

// What an address asks the list for, or null where it asks for every session.
let askedBy = (asked: URLSearchParams): By | null => {
  let word = (k: string) => asked.get(k) || undefined
  let app = asked.getAll('app').filter(minted)
  let by = {
    campaign: word('campaign'),
    content: word('content'),
    from: word('from'),
    ...app.length ? { app } : {},
  }
  return Object.values(by).some(Boolean) ? by : null
}

/** The sessions something brought: a campaign, one of its links, a site or
 * an app's badge. */
export let broughtPage = async (
  rows: Reads,
  by: By,
  days: number,
): Promise<AdminView> => {
  let sessions = await broughtBy(rows, replaySince(days), by)
  let over = days == 1 ? 'last day' : `last ${days} days`
  return adminView(
    {
      title: 'Replays',
      search: sessions.length > 0 && rowsRefine({
        list: 'replays-from',
        label: 'Filter sessions',
        orders: [NEWEST, LONGEST],
      }),
    },
    h(
      Fragment,
      null,
      h(
        'div',
        { className: 'Directory_Bar' },
        h('a', { href: REPLAYS }, 'Every replay'),
      ),
      h(
        Group,
        null,
        `From ${broughtSays({ ...by, app: by.app?.[0] })}, ${over}`,
      ),
      sessions.length ? sessionRows(sessions, true) : empty(
        'No session from here has been recorded',
        'Recordings say what brought a visitor since December 30, 2026.',
      ),
    ),
  )
}

/** Each page recorded, each campaign that brought one, and each session. */
export let replaysPage = async (rows: Reads): Promise<AdminView> => {
  let views = await recent(rows, replaySince(), 2000)
  let pages = Object.entries(Object.groupBy(views, (v) => v.path))
    .map(([path, all]) => [path, all!.length] as const)
    .toSorted((a, b) => b[1] - a[1])
  let sessions = sessionsOf(views)
  let campaigns = campaignRows(views)
  let body = views.length
    ? h(
      Fragment,
      null,
      h(Group, null, `Pages, last ${REPLAY_DAYS} days`),
      listCard(pages.map(([path, n]) =>
        h(
          Rows.Item,
          {
            as: 'li',
            key: path,
            ...carries({ doc: { title: path }, page: { views: n } }),
          },
          h(
            Rows.Main,
            null,
            h(Rows.Name, null, path),
            h(Rows.Meta, null, `${n} ${n == 1 ? 'view' : 'views'}`),
          ),
          h(
            Rows.Actions,
            null,
            'Heatmap',
            h(Button, { href: heatHref(path, 'desktop') }, 'Desktop'),
            h(Button, { href: heatHref(path, 'phone') }, 'Phone'),
          ),
        )
      )),
      campaigns.length ? h(Group, null, 'Campaigns') : null,
      campaigns.length ? listCard(campaigns) : null,
      h(Group, null, 'Sessions'),
      sessionRows(sessions),
    )
    : empty(`No page has been recorded in the last ${REPLAY_DAYS} days`)
  return adminView(
    {
      title: 'Replays',
      search: views.length > 0 && rowsRefine({
        list: 'replays',
        label: 'Filter pages and sessions',
        orders: [
          NEWEST,
          NAME,
          LONGEST,
          { key: 'viewed', label: 'Most viewed', by: '-page.views' },
        ],
      }),
    },
    body,
  )
}

/** One browser tab's page views, played back in one player. */
export let sessionPage = async (
  rows: Reads,
  id: string,
): Promise<AdminView> => {
  let views = minted(id) ? await sessionViews(rows, id) : []
  if (!views.length) {
    return adminView(
      'Replays',
      empty('No session has that id'),
      404,
    )
  }
  let [first] = views
  let from = views.map(broughtSays).find(Boolean)
  return adminView(
    `Session of ${when(first.at)}`,
    h(
      Fragment,
      null,
      facts([
        ['Pages', views.map((v) => v.path).join(' → ')],
        ...from ? [['Came from', from]] as [string, string][] : [],
        ['Lasted', seconds(lasted({ session: id, views }))],
        ['Window', `${first.width} × ${first.height}`],
        [
          'Scrolled',
          views.map((v) => `${Math.round(v.depth * 100)}%`).join(', '),
        ],
      ]),
      h('div', {
        'data-replay-player': '',
        'data-replay-events': eventsHref(id),
      }),
    ),
  )
}

/** A page's clicks over the newest recording of it in that kind of window,
 * and how far down its views scrolled. */
export let heatPage = async (
  rows: Reads,
  path: string,
  on: Screen,
): Promise<AdminView> => {
  let { views, spots } = await heat(rows, path, replaySince())
  let mine = views.filter((v) => screenOf(v.width) == on)
  let clicks = spots.filter((s) => screenOf(s.width) == on)
  let [newest] = mine
  let other: Screen = on == 'phone' ? 'desktop' : 'phone'
  return adminView(
    `Heatmap of ${path}`,
    h(
      Fragment,
      null,
      h(
        'div',
        { className: 'Directory_Bar' },
        h('nav', { 'aria-label': 'Window' }, [
          h('a', {
            key: 'on',
            href: heatHref(path, on),
            'aria-current': 'page',
          }, on),
          ' · ',
          h('a', { key: 'other', href: heatHref(path, other) }, other),
        ]),
      ),
      facts([
        [`Views, last ${REPLAY_DAYS} days`, String(mine.length)],
        ['Clicks', String(clicks.length)],
        ...reached(mine).map((r): [string, string] => [
          `Saw ${Math.round(r.share * 100)}% of the page`,
          `${Math.round(r.of * 100)}% of views`,
        ]),
      ]),
      newest
        ? h('div', {
          'data-replay-heat': '',
          'data-replay-events': eventsHref(newest.session, newest.view),
          'data-replay-spots': JSON.stringify(
            clicks.map(({ x, y, width }) => ({ x, y, width })),
          ),
        })
        : empty(`No ${on} view of ${path} has been recorded`),
    ),
  )
}

/** The Replays page at `part` of its address: at none, the pages and sessions,
 * or only the sessions brought by what `asked` names over its `days`;
 * `heatmap`, or a session's id. */
export let replaysAt = (
  rows: Reads,
  part: string,
  asked: URLSearchParams,
): Promise<AdminView> => {
  if (!part) {
    let by = askedBy(asked)
    let days = Math.floor(Number(asked.get('days')))
    return by
      ? broughtPage(
        rows,
        by,
        days > 0 ? Math.min(days, KEEP_DAYS) : REPLAY_DAYS,
      )
      : replaysPage(rows)
  }
  if (part != 'heatmap') return sessionPage(rows, part)
  let path = asked.get('path') ?? '/'
  return heatPage(
    rows,
    path.startsWith('/') ? path : '/',
    asked.get('on') == 'phone' ? 'phone' : 'desktop',
  )
}

/** A session's events, or one page view's, as the player reads them; null for
 * an address that names no session. */
export let replayEvents = async (
  { rows, objects }: { rows: Reads; objects: Pick<Objects, 'list' | 'read'> },
  asked: URLSearchParams,
): Promise<Response | null> => {
  let id = asked.get('session') ?? ''
  let view = asked.get('view')
  if (!minted(id)) return null
  let views: Pick<View, 'session' | 'view'>[] = view
    ? (minted(view) ? [{ session: id, view }] : [])
    : await sessionViews(rows, id)
  let events = (await Promise.all(views.map((v) => eventsOf(objects, v))))
    .flat()
  return Response.json(events, {
    headers: { 'cache-control': 'private, no-store' },
  })
}
