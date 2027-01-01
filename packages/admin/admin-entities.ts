/**
 * The admin's People, Spaces and Apps lists, and the page of one of each:
 * its own facts, drawn by its renderer (@yaks/directory/directory-view), then
 * what it holds. A space's page opens on its Operator's conversations
 * (./admin-operators.ts) and says its support contract.
 *
 * @module
 */
import { createElement as h, Fragment, type ReactElement } from 'react'
import { raw } from '@yaks/html/raw'
import { possessive } from '@yaks/text'
import { Form, Group } from '@yaks/ui/parts'
import { type Refined, RefineForm } from '@yaks/ux/refine-form'
import { NAMES } from '@yaks/ui/navigate'
import { DAYS } from '@yaks/cloudflare/view-queries'
import { directoryLists as LISTS, type List } from '@yaks/dashboard/admin-nav'
import { empty } from '@yaks/dashboard/page-parts'
import { personName } from '@yaks/dashboard/stamps'
import { NOT_ON } from '@yaks/dashboard/visit-counts'
import { appAbout, type Directory, spaceOf } from '@yaks/directory/directory'
import type { Row } from '@yaks/platform/directory-row'
import { appSpace } from '@yaks/platform/directory-types'
import { spaceHost } from '@yaks/platform/host'
import { idOf } from '@yaks/platform/listing'
import {
  ADMIN,
  adminConnectionsPath,
  type MarkedApp,
} from '@yaks/platform/routes'
import { contractAdmin } from '@yaks/selling/support-contract-view'
import { statsFor, statsOf } from '@yaks/visits/page-views'
import { appVisits, botTabs } from '@yaks/visits/visits-view'
import { caught } from '@yaks/workerd/defects'
import { desk } from './admin-desk.ts'
import {
  around,
  card,
  grouped,
  invited,
  type Reading,
  referrals,
  refOf,
  slugOf,
} from './admin-directory-view.ts'
import type { AdminEnv, AdminHost } from './admin-host.ts'
import {
  CALLED,
  ORDERS,
  PAGE,
  type Page,
  seatPerson,
  seatSpace,
} from './census.ts'

/** What a space's page asks of its support contract. */
export type Contracts<E> = Pick<
  AdminHost<E>,
  'supportFor' | 'setupWaiting' | 'todayOf'
>

/** The query that keeps test accounts on the page a link opens. */
export let tested = (d: Reading): string => d.tests ? '?tests=1' : ''

// One page of a list, searched: a word finds every row that says it, and the
// next page starts after the last row this one draws.
export let listing = (
  d: Reading,
  key: List,
  { q, sort }: Refined,
  { rows: found, hidden, next }: Page,
): ReactElement => {
  let what = LISTS[key].title.toLowerCase()
  let asked = (more: Record<string, string>, tests = d.tests) => {
    let at = new URLSearchParams({
      ...q ? { q } : {},
      ...sort ? { sort } : {},
      ...tests ? { tests: '1' } : {},
      ...more,
    }).toString()
    return `${ADMIN}/${key}${at ? `?${at}` : ''}`
  }
  let toggle = d.tests
    ? h('a', {
      className: 'Directory_Toggle',
      [NAMES]: LISTS[key].title,
      href: asked({}, false),
    }, 'Leave out test accounts')
    : hidden
    ? h('a', {
      className: 'Directory_Toggle',
      [NAMES]: LISTS[key].title,
      href: asked({}, true),
    }, `Show ${hidden} more from test accounts`)
    : null
  return h(
    Fragment,
    null,
    toggle,
    found.length
      ? card(found.map((r) => d.drawn(r, 'Directory.List.Tile', around(d, r))))
      : empty(q ? `No ${what} match` : `No ${what} yet`),
    next &&
      h('a', {
        className: 'Directory_Toggle',
        [NAMES]: LISTS[key].title,
        href: asked({ after: next }),
      }, `Next ${PAGE}`),
  )
}

/** A list narrowed and ordered as `state` asks, or `refused`: why the
 * directory would not answer its query. */
export let list = (
  d: Reading,
  key: List,
  state: Refined,
  found?: Page,
  refused = '',
): Response =>
  desk(
    d,
    {
      title: LISTS[key].title,
      search: h(RefineForm, {
        ...state,
        view: {
          // Its own filter with test accounts shown, whose rows it suggests from.
          list: d.tests ? `${key}-tests` : key,
          label: `Filter ${LISTS[key].title.toLowerCase()}`,
          orders: ORDERS[key],
          names: CALLED,
          action: `${ADMIN}/${key}`,
          from: `${ADMIN}/${key}?${d.tests ? 'tests=1&' : ''}rows=1`,
          keep: d.tests ? { tests: '1' } : {},
        },
      }),
    },
    key,
    found ? listing(d, key, state, found) : empty(refused),
  )

export let possessions = (d: Reading, r: Row): ReactElement => {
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
let visiting = async (
  env: AdminEnv,
  d: Reading,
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
export let page = async <E extends AdminEnv>(
  host: Contracts<E>,
  d: Reading,
  dir: Pick<Directory, 'deploys'>,
  r: Row,
  env: E,
  bots = false,
): Promise<Response> => {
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
      host.supportFor(env, space),
      host.setupWaiting(env, space),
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
          { href: `${ADMIN}/${r.entity.eid}/operator` },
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
          { href: `${ADMIN}/${r.entity.eid}/_web`, target: '_blank' },
          `Inspect ${possessive(spaceOf(r).operator)} store`,
        ),
      ),
      contractAdmin(
        space.slug,
        support?.contract,
        support ?? undefined,
        subscription,
        host.todayOf(env),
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
    h(Fragment, null, raw(d.drawn(r, 'Directory.Page', ctx)), more),
    h(
      'a',
      {
        className: 'Head_Address',
        href: `${ADMIN}/${key}${tested(d)}`,
        [NAMES]: LISTS[key].title,
      },
      LISTS[key].title,
    ),
  )
}
