import { ledgerOf } from './visit.ts'
import { operatorTimingView } from '@yaks/platform/operator-timing-view'
import { operatorTimings } from './operator-admin.ts'
import { type Bundle, minted } from '@yaks/graph'
import { askOf } from '@yaks/platform/connections-page'
import { PLATFORM_SPACE, platformSpace, SLUG } from '@yaks/platform/names'
import {
  contractAdmin,
  supportHours,
} from '@yaks/platform/support-contract-view'
import {
  allSupport,
  setupWaiting,
  supportFor,
  todayOf,
} from './support-contracts.ts'
import { prepare } from '@yaks/fts/terms'
import { possessive } from '@yaks/text'
import { type Built, joined, line, sub } from '@yaks/query'
import { detailRow, linkedRow, listCard } from '@yaks/platform/page-parts'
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
// The Letters page lists the outreach trials (@yaks/platform/outreach-trial):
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
// kept on the rows as the app changes (used.ts, usage.ts), so no store, tracker
// or analytics read waits under a list.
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
import { dollars } from '@yaks/text/money'
import {
  appAbout,
  type Census,
  type CensusFields,
  type Directory,
  directory,
  directoryOf,
  fetch as directoryFetch,
  idOf,
  newcomerIs,
  type Row,
  SPACE_PARTS,
  spaceOf,
  stamping,
  testIs,
} from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import { NAMES as PLANS, paid, planTier } from '@yaks/platform/plans'
import { type Tally, tally } from '@yaks/platform/trial'
import {
  budget,
  byPerson,
  monthOf,
  SOURCES,
  starterOf,
  type WorkSpend,
} from '@yaks/platform/meter'
import {
  freeBudgetOf,
  split,
  type Unmeasured,
  unmeasured,
} from '@yaks/platform/budget'
import { DAILY, opened, PER_BUILD, PER_SOURCE } from './newcomer.ts'
import { sessionAt, type Who } from './session.ts'
import { recorded } from '@yaks/admin/action'
import { drawn } from './render/mod.ts'
import { type Ref, type Uses } from '@yaks/platform/directory-view'
import {
  personName,
  stampOf,
  type Writers,
  writers,
} from '@yaks/platform/stamps'
import {
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  Button,
  Card,
  Empty,
  Form,
  Group,
  Head,
  More,
  Rows,
  Search,
  Stack,
} from '@yaks/ui/parts'
import { day, esc, markup, raw } from './html.ts'
import { lost, oops, shell } from './pages.ts'
import { deskFrame } from './desk-pages.ts'
import { adminFrame, FRAMED } from './frame.ts'
import { LIVE } from '@yaks/web/picture'
import { icons } from '@yaks/platform/icons'
import {
  type AdminPage,
  adminPages,
  directoryLists as LISTS,
  type List,
} from '@yaks/platform/admin-nav'
import { type Host, spaceHost, url } from '@yaks/platform/host'
import { NOT_ON, platformOf, statsFor, statsOf } from './views.ts'
import { DAYS } from '@yaks/cloudflare/view-queries'
import {
  type Places,
  platformVisits,
  type Tallied,
} from '@yaks/platform/admin-visits'
import {
  adminVisitsSearch,
  adminVisitsView,
} from '@yaks/platform/admin-visits-view'
import { appVisits, botTabs } from '@yaks/platform/visits-view'
import { type Funnel, funnel, STEPS } from './funnel.ts'
import { arrivals } from '@yaks/platform/arrivals'
import { firstAppRows, signupSourceCounts } from '@yaks/platform/firsts'
import { GRAPH } from './operator-graph.ts'
import {
  badgeReferralCounts,
  badgeReferralSays,
  followedSays,
  signupSourceFacts,
  splitSays,
  stopped,
} from '@yaks/platform/funnel'
import { type ByDay, series } from '@yaks/ui/chart'
import { caught } from '@yaks/workerd/defects'
import {
  creditFacts,
  creditPools,
  subscriptionCredits,
} from '@yaks/platform/provider-credits'
import { ELEVENLABS } from '@yaks/speech'
import { keyed as withPlatformKeys } from './platform-keys.ts'
import { builderOf, operatorDoor } from './build-door.ts'
import { type Listed, listed, type Worked } from '@yaks/platform/operator-view'
import {
  ADMIN,
  ADMIN_CONNECTIONS,
  adminConnectionsPath,
  adminPath,
  managePath,
  type MarkedApp,
} from '@yaks/platform/routes'
import { NAMES } from '@yaks/ui/navigate'
import { lookingAhead } from '@yaks/ui/ahead'
import {
  eventsOf,
  heat,
  lasted,
  reached,
  recent,
  type Screen,
  screenOf,
  session as sessionViews,
  sessionsOf,
  type View,
} from '@yaks/replay'
import { keepingOf } from './replays.ts'
import { admin } from './tool.ts'
import { adminWho } from './asking.ts'
import { browsingAdmin } from './browse.ts'
import type { Item } from '@yaks/dashboard/places'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { brand } from '@yaks/platform/mascot'
import {
  type Asked,
  type Payer,
  SpendingPage,
  spendingSearch,
} from '@yaks/spend/ui'
import { reconciled, type Spending } from '@yaks/spend/ledger'
import { receiptEid } from './model-spend.ts'
import { type Clock, clock } from './timing.ts'

export let PATH = ADMIN

// Who may read it: an owner of the meta space, by the platform session cookie
// and nothing else, never a bearer token, which is what an agent holds. Null
// for nobody signed in, '' for somebody who is not the admin.
export let staff = async (req: Request, env: Env, dir: Directory) => {
  let person = (await sessionAt(req, env))?.person
  if (!person) return null
  return await admin({ dir, person }) ? person : ''
}

let isList = (s: string): s is List => Object.hasOwn(LISTS, s)

export type { Census }

// What the admin reads of each kind (directory.ts `census` for outreach.ts):
// only the properties a page draws or counts, since the directory's bytes,
// more than its rows, are what a page waits on (T-4002). A row is counted by
// who is a test and the figures its own row keeps: a space's storage
// (`meter`), its apps (`holds`) and latest use (`directory_order`), so a page
// reads no row it does not draw (T-4233).
let COUNTED: CensusFields = {
  people: [
    'person.test',
    'directory_order',
    'doc.title',
    'email.address',
    'phone.number',
    'newcomer',
    'signed_in.at',
    'used.at',
    'started.space',
    'created.at',
  ],
  spaces: [
    'space.slug',
    'space.store',
    'plan',
    'comped',
    'comp',
    'plan_trial',
    'overage',
    'budget',
    'starter',
    'visitor_share',
    'files_extra',
    'meter',
    'trend.spend',
    'directory_order',
    'used.at',
    'visitor_build',
    'free_ai_budget',
    'holds',
    'trashed.at',
    'created.at',
  ],
  apps: [
    'app.space',
    'meter.bytes',
    'meter.files',
    'used.at',
    'trashed.at',
    'directory_order',
  ],
  seats: ['member.space', 'member.person', 'member.role'],
  referrals: ['referral', 'rewarded', 'created'],
}
// What a space a page never draws is read for: the figures its owners' and
// apps' tiles sum or say of it, and its handle, without which a space is a
// broken row (directory.ts `spaceOf`).
let SUMMED = [
  'space.slug',
  'space.store',
  'meter.bytes',
  'meter.files',
  'holds',
  'directory_order',
  'used.at',
]
// What each tile draws beside: a space's title and requests, and an app's
// row whole as its tile says it, with its releases and the agents its stamps
// name.
let SPACE_TILES: CensusFields = { spaces: ['doc.title', 'trend.requests'] }
let APP_TILES: CensusFields = {
  apps: [
    'app.slug',
    'app.version',
    'app.access',
    'doc.title',
    'former.slug',
    'meter.month',
    'meter.requests',
    'meter.visits',
    'trend.requests',
    'changed.at',
    'errored.at',
    'last_deploy',
    'created.at',
    'created.by',
    'published.name',
    'gallery.listed_at',
    'installed.of',
  ],
  agents: ['acts_for', 'doc.title'],
}
/** The fields of each kind every one of `all` names, a property left out
 * where its component is read whole, since each path is a column of the read
 * and a store answers only so many (workerd's 100).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { fieldsOf } from './admin.ts'
 *
 * equal(
 *   fieldsOf({ spaces: ['trend.spend', 'meter'] }, { spaces: ['trend'] }),
 *   { spaces: ['meter', 'trend'] },
 * )
 * ```
 */
export let fieldsOf = (...all: CensusFields[]): CensusFields => {
  let out: Record<string, string[]> = {}
  for (let f of all) {
    for (let [kind, paths] of Object.entries(f)) {
      out[kind] = [...new Set([...out[kind] ?? [], ...paths ?? []])]
    }
  }
  for (let [kind, paths] of Object.entries(out)) {
    let whole = new Set(paths.filter((p) => !p.includes('.')))
    out[kind] = paths.filter((p) => !whole.has(p.split('.')[0]) || whole.has(p))
  }
  return out
}
/** What every tile draws, and every figure it says: what the admin reads of
 * each row it shows or counts from. */
export let TILES = fieldsOf(COUNTED, SPACE_TILES, APP_TILES) as Required<
  CensusFields
>

// What a page that asks spaces' Operators reads of each: its space whole.
let OPERATORS = ['space', ...SPACE_PARTS, 'trend']

// How many rows a list draws to a page.
export let PAGE = 50
// How many eids one read names: a line carries them in its address.
let CHUNK = 100

let unique = (all: string[]) => [...new Set(all)]
let eids = (rows: Row[] = []) => rows.map((r) => r.entity.eid)
// Each read of `keys`, a hundred keys to a read, and none for no keys.
let keyed = async (
  dir: Directory,
  keys: string[],
  read: (some: string[]) => Built,
): Promise<Row[]> => {
  let all = unique(keys)
  let reads = []
  for (let i = 0; i < all.length; i += CHUNK) {
    reads.push(dir.read(read(all.slice(i, i + CHUNK))))
  }
  return (await Promise.all(reads)).flat() as Row[]
}
// Rows by eid, the first of each kept: one a page read whole stays whole.
let byEid = (...all: Row[][]) => {
  let out = new Map<string, Row>()
  for (let r of all.flat()) if (!out.has(r.entity.eid)) out.set(r.entity.eid, r)
  return out
}

/** What a page draws: its rows of each kind, and the people and spaces it
 * names without saying their figures. */
export type Shown = Partial<Census> & {
  named?: { people?: string[]; spaces?: string[] }
}

/**
 * The rows a page draws and every row their figures are counted from
 * (`uses`), each read by key: the platform's own space, whose free budget
 * every space's is; each shown space's seats and who sits in them; each shown
 * person's seats and the spaces they sit in; each shown app's space, as a
 * shown space, and its releases; and whoever a stamp names. A space's apps
 * are never read to count it: its row keeps what they sum to. Nothing else is
 * read.
 */
type Figures = Census & {
  work?: WorkSpend[]
  /** what this month nothing has measured, by space and by person */
  unsure?: {
    spaces: Map<string, Unmeasured>
    people: Map<string, Unmeasured>
  }
}

let workOf = (rows: Bundle[]) => rows.map((r) => r.work_spend as WorkSpend)
let spendingSince = (now = Date.now()) => {
  let oldest = new Date(now - (DAYS - 1) * 86_400_000).toISOString().slice(
    0,
    10,
  )
  let month = new Date(now).toISOString().slice(0, 7) + '-01'
  return oldest < month ? oldest : month
}
let indexed = (dir: Directory) =>
  dir.read(line`.directory_indexed&.limit=1`).then((rows) => !!rows.length)

// During the directory mover the old rows and the new index are disjoint.
let legacyWork = (rows: Row[], only?: Set<string>) =>
  rows.flatMap((r) =>
    Object.entries(r.trend?.people ?? {}).flatMap(([person, days]) =>
      !only || only.has(person)
        ? [{ space: r.entity.eid, person, days, last: '' }]
        : []
    )
  )

export let gather = async (
  dir: Directory,
  shown: Shown,
  ready = true,
): Promise<Figures> => {
  let homes = unique([
    ...eids(shown.spaces),
    ...(shown.apps ?? []).map(appSpace),
  ])
  let month = monthOf(new Date())
  let read = (q: Built) => dir.read(q)
  let [mine, seated, meta, worked, legacy, held, theirs] = await Promise.all([
    keyed(
      dir,
      eids(shown.people),
      (some) => line`.member.person=${some}&.fields=${TILES.seats}`,
    ),
    keyed(
      dir,
      homes,
      (some) => line`.member.space=${some}&.fields=${TILES.seats}`,
    ),
    dir.read(line`.space.store=${PLATFORM_SPACE}&.fields=${TILES.spaces}`),
    // Spend in a space the person never sat in counts under their work too.
    keyed(
      dir,
      eids(shown.people),
      (some) =>
        line`.work_spend.person=${some}&.work_spend.last>=${spendingSince()}&.fields=work_spend`,
    ),
    !ready && shown.people?.length
      ? dir.read(line`.space&.trend.people&.fields=trend.people`)
      : [],
    unmeasured(
      read,
      month,
      'space',
      unique([...homes, ...shown.named?.spaces ?? []]),
    ),
    unmeasured(read, month, 'person', eids(shown.people)),
  ])
  let work = [
    ...workOf(worked),
    ...legacyWork(legacy as Row[], new Set(eids(shown.people))),
  ]
  let spaces = byEid(shown.spaces ?? [], meta as Row[])
  let people = byEid(shown.people ?? [])
  let sat = unique([...homes, ...mine.map(seatSpace)])
  // Who made each app, and who last put it live.
  let stamps = (shown.apps ?? []).flatMap((r) =>
    [r.created?.by, r.last_deploy?.by].flatMap((by) => by ? [idOf(by)] : [])
  )
  let missing = (held: Map<string, Row>, all: string[]) =>
    all.filter((eid) => !held.has(eid))
  let named = missing(spaces, shown.named?.spaces ?? [])
  let [more, counted, who] = await Promise.all([
    keyed(
      dir,
      named,
      (some) => line`.entity.eid=${some}&.space&.fields=${TILES.spaces}`,
    ),
    // A space a page draws none of, only counts its people and apps by.
    keyed(
      dir,
      missing(spaces, sat).filter((eid) => !named.includes(eid)),
      (some) => line`.entity.eid=${some}&.space&.fields=${SUMMED}`,
    ),
    keyed(
      dir,
      missing(people, [
        ...seated.map(seatPerson),
        ...shown.named?.people ?? [],
        ...stamps,
      ]),
      (some) =>
        line`.entity.eid=${some}&.fields=${[
          ...TILES.people,
          ...TILES.agents,
        ]}`,
    ),
  ])
  return {
    work,
    unsure: { spaces: held, people: theirs },
    people: [
      ...byEid([...people.values()], who.filter((r) => r.person))
        .values(),
    ],
    spaces: [...byEid([...spaces.values()], more, counted).values()],
    apps: shown.apps ?? [],
    seats: [...byEid(mine, seated).values()],
    referrals: shown.referrals ?? [],
    agents: who.filter((r) => r.acts_for),
  }
}

// What each list holds, the test accounts' left out, and the order it is
// read in: most recently active first, never-active last.
let KIND: Record<List, Built> = {
  people: line`.person`,
  spaces: line`.space`,
  apps: line`.app`,
}
let REAL: Record<List, Built> = {
  people: line`.person.test=false`,
  spaces: line`.space.test=false`,
  apps: line`.app.space.space.test=false`,
}
let ORDER: Record<List, Built> = {
  people: line`.order=-person.active`,
  spaces: line`.order=-space.active`,
  apps: line`.order=-used.at`,
}
let OF: Record<List, 'people' | 'spaces' | 'apps'> = {
  people: 'people',
  spaces: 'spaces',
  apps: 'apps',
}
let anded = (...parts: (Built | null | false)[]) =>
  joined(parts.filter((p): p is Built => !!p), '&')
let where = (key: List, tests: boolean, q = '', ready = false) =>
  anded(
    KIND[key],
    !tests && (ready ? line`!test` : REAL[key]),
    !!q && searched(key, q),
  )
// What a search finds a row by: its id, its title, and a person's address
// or number, a space's slug, an app's slug, published name or its space's
// slug, and an app by its space and slug together.
let searched = (key: List, q: string): Built => {
  let { words } = prepare(q)
  return words.length
    ? anded(...words.map((word) => byTerm(key, word)))
    : line`!entity`
}
let byTerm = (key: List, q: string): Built => {
  let [space, slug] = q.split('/')
  let said = {
    people: [
      line`.doc.title~=${q}`,
      line`.email.address~=${q}`,
      line`.phone.number~=${q}`,
    ],
    spaces: [line`.doc.title~=${q}`, line`.space.slug~=${q}`],
    apps: [
      line`.doc.title~=${q}`,
      line`.app.slug~=${q}`,
      line`.published.name~=${q}`,
      line`.app.space.space.slug~=${q}`,
      ...slug == undefined
        ? []
        : [line`.app.space.space.slug~=${space}&.app.slug~=${slug}`],
    ],
  }[key]
  return joined(
    [...UUID.test(q) ? [line`.entity.eid=${q}`] : [], ...said],
    '|',
  )
}
let UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Who invited whom, and the spaces the box opened newcomers, the test
// accounts' left out.
let INVITED = (tests: boolean, ready = false) =>
  tests
    ? line`.referral&!badge_referral`
    : ready
    ? line`.referral&!badge_referral&!test`
    : line`.referral&!badge_referral&.referral.invitee.person.test=false&.referral.inviter.person.test=false`
let BUILT = (tests: boolean, ready = false) =>
  anded(
    line`.space&.visitor_build`,
    !tests && (ready ? line`!test` : line`.space.test=false`),
  )

/** How many each link down the side says: each list, the invites and the
 * visitors' builds, counted where they are kept. */
export type Counts = Record<List | 'invites' | 'builds', number>
let countsOf = async (
  dir: Directory,
  tests: boolean,
  ready: boolean,
): Promise<Counts> => {
  let [people, spaces, apps, invites, builds] = await Promise.all(
    [
      where('people', tests, '', ready),
      where('spaces', tests, '', ready),
      where('apps', tests, '', ready),
      INVITED(tests, ready),
      BUILT(tests, ready),
    ].map((q) => dir.count(q)),
  )
  return { people, spaces, apps, invites, builds }
}

/** One page of a list: its rows in order, how many more a search finds among
 * test accounts, and the row the next page starts after. */
export type Page = { rows: Row[]; hidden: number; next: string | null }
let pageOf = async (
  dir: Directory,
  key: List,
  tests: boolean,
  q: string,
  after: string,
  ready: boolean,
): Promise<Page> => {
  let kept = where(key, tests, q, ready)
  let kind = { people: 'person', spaces: 'space', apps: 'app' }[key]
  let listing = ready
    ? anded(
      tests
        ? line`.directory_order.kind=${kind}`
        : line`.directory_order.visible_kind=${kind}`,
      !!q && searched(key, q),
      line`.order=-directory_order.at`,
    )
    : anded(kept, ORDER[key])
  let [rows, hidden] = await Promise.all([
    dir.read(anded(
      listing,
      !!after && line`.after=${after}`,
      line`.limit=${PAGE + 1}&.fields=${TILES[OF[key]]}`,
    )) as Promise<Row[]>,
    tests
      ? 0
      : ready
      ? dir.count(anded(KIND[key], line`.test`, !!q && searched(key, q)))
      : Promise.all([dir.count(where(key, true, q)), dir.count(kept)])
        .then(([all, shown]) => all - shown),
  ])
  return {
    rows: rows.slice(0, PAGE),
    hidden,
    next: rows.length > PAGE ? rows[PAGE - 1].entity.eid : null,
  }
}

let latest = (...at: (string | null | undefined)[]) =>
  at.filter((a): a is string => !!a).sort().at(-1) ?? null
let sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
// The dollars of the days of `month` (YYYY-MM) a day map holds.
let inMonth = (byDay: ByDay | undefined, month: string) =>
  sum(
    Object.entries(byDay ?? {}).filter(([d]) => d.startsWith(month))
      .map(([, n]) => n),
  )
let group = (rows: Row[], key: (r: Row) => string) => {
  let out = new Map<string, Row[]>()
  for (let r of rows) out.set(key(r), [...out.get(key(r)) ?? [], r])
  return out
}
let seatSpace = (r: Row) => idOf(r.member!.space)
let seatPerson = (r: Row) => idOf(r.member!.person)
let appSpace = (r: Row) => idOf(r.app!.space)
// What a row holds (held.ts): app data and photos and files together, as the
// hourly sweep last added a space's up, and as an app's own store last
// weighed it.
let stored = (r: Row) => (r.meter?.bytes ?? 0) + (r.meter?.files ?? 0)

// A figure's days, for a row that has kept any.
let days = (
  name: 'spending' | 'requesting',
  byDay: ByDay | undefined,
  now: Date,
) =>
  byDay && Object.keys(byDay).length
    ? { [name]: series(byDay, DAYS, now.getTime()) }
    : {}

/**
 * What every row uses, counted once over the whole directory. A space: what
 * models and voice cost in it this month, its database and files, its apps
 * and the latest use of it or of any of them. An app: this month's requests,
 * its database and files, its 30 days' visits as the hourly reading found them,
 * when it was last deployed, written to and last reported an error, who owns its
 * space and its latest use. A person: what their own work spent, in any
 * space (@yaks/platform/meter `byPerson`), the storage and apps of the spaces
 * they own, and the latest of their last use (a tool call, a page view), last
 * sign-in and their spaces' latest use.
 * A person is a test when they are nobody's (@yaks/platform/bots `testIs`): a test
 * account, or a newcomer an agent's check opened. A space is a test space when
 * everyone seated in it is a test, and its apps are test apps.
 */
export let uses = (c: Figures, now = new Date()): Map<string, Uses> => {
  let month = monthOf(now)
  let spaces = new Map(c.spaces.map((r) => [r.entity.eid, spaceOf(r)]))
  let seatsIn = group(c.seats, seatSpace)
  let seatsOf = group(c.seats, seatPerson)
  let tests = new Set(
    c.people.filter((r) =>
      typeof r.person?.test == 'boolean' ? r.person.test : testIs(r)
    ).map((r) => r.entity.eid),
  )
  let tested = (space: string) => {
    let seats = seatsIn.get(space) ?? []
    return seats.length > 0 && seats.every((s) => tests.has(seatPerson(s)))
  }
  let names = new Map(c.people.map((r) => [r.entity.eid, personName(r)]))
  let { people } = byPerson(c.work ?? legacyWork(c.spaces))
  let out = new Map<string, Uses>()
  for (let r of c.spaces) {
    let s = spaces.get(r.entity.eid)!
    out.set(s.eid, {
      spend: split(budget(s, now).spent, c.unsure?.spaces.get(s.eid)),
      ...days('spending', r.trend?.spend, now),
      ...days('requesting', r.trend?.requests, now),
      storage: stored(r),
      apps: r.holds?.apps ?? 0,
      active: r.directory_order?.at ?? r.used?.at ?? null,
      test: r.directory_order ? !r.directory_order.visible_kind : tested(s.eid),
    })
  }
  for (let r of c.apps) {
    out.set(r.entity.eid, {
      requests: r.meter?.month == month ? r.meter.requests ?? 0 : 0,
      visits: r.meter?.visits ?? null,
      ...days('requesting', r.trend?.requests, now),
      storage: stored(r),
      active: r.used?.at ?? null,
      deployed: stampOf(r.last_deploy),
      changed: r.changed?.at ?? null,
      errored: r.errored?.at ?? null,
      owners: (seatsIn.get(appSpace(r)) ?? [])
        .filter((s) => s.member!.role == 'owner')
        .map((s) => names.get(seatPerson(s)) ?? ''),
      test: r.directory_order
        ? !r.directory_order.visible_kind
        : out.get(appSpace(r))?.test ?? false,
    })
  }
  for (let r of c.people) {
    let owned = (seatsOf.get(r.entity.eid) ?? [])
      .filter((s) => s.member!.role == 'owner')
      .flatMap((s) => spaces.get(seatSpace(s)) ?? [])
      .filter((s) => !platformSpace(s))
    let theirs = people[r.entity.eid]
    out.set(r.entity.eid, {
      spend: split(inMonth(theirs, month), c.unsure?.people.get(r.entity.eid)),
      ...days('spending', theirs, now),
      storage: sum(owned.map((s) => out.get(s.eid)?.storage ?? 0)),
      apps: sum(owned.map((s) => out.get(s.eid)?.apps ?? 0)),
      active: latest(
        r.used?.at,
        r.signed_in?.at,
        ...owned.map((s) => out.get(s.eid)?.active),
      ),
      test: tests.has(r.entity.eid),
    })
  }
  return out
}

// One page's reading of the directory: the rows it draws and those their
// figures are counted from (`gather`), what each row uses, the names a row
// points at by, and how many each list holds.
type Reading = {
  skin?: string
  env: Host
  census: Census
  counts: Counts
  uses: Map<string, Uses>
  /** what each writer a stamp names is called (stamps.ts `writers`) */
  writers: Writers
  spaces: Map<string, Space>
  apps: Map<string, Row>
  tests: boolean
  ready: boolean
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

let slugOf = (d: Reading, space: string) => d.spaces.get(space)?.slug ?? ''
let refOf = (d: Reading, r: Row): Ref => ({
  eid: r.entity.eid,
  name: r.person
    ? personName(r)
    : r.space
    ? r.space.slug
    : `${slugOf(d, appSpace(r))}/${r.app?.slug ?? ''}`,
})

// The context a row is drawn with: what it uses, and its address.
let around = (d: Reading, r: Row) => {
  let space = r.app ? slugOf(d, appSpace(r)) : ''
  return {
    base: PATH,
    uses: d.uses.get(r.entity.eid),
    writers: d.writers,
    space,
    address: r.space
      ? spaceHost(d.env, r.space.slug)
      : r.app
      ? `${spaceHost(d.env, space)}/${r.app.slug ?? r.former?.slug ?? ''}`
      : '',
  }
}

// Who is shown: everyone with tests asked for, else nobody's work left out.
let shown = (d: Reading, rows: Row[]) =>
  d.tests ? rows : rows.filter((r) => !d.uses.get(r.entity.eid)?.test)

// Most recently active first; never-active last, by name.
let ordered = (d: Reading, rows: Row[]) =>
  [...rows].sort((a, b) =>
    (d.uses.get(b.entity.eid)?.active ?? '').localeCompare(
      d.uses.get(a.entity.eid)?.active ?? '',
    ) || refOf(d, a).name.localeCompare(refOf(d, b).name)
  )

// A list on one card, each row drawn by the worker's registry.
let card = (drawings: string[]) => listCard(raw(drawings.join('')))

// What a page says where it has nothing to show.
let empty = (said: ReactNode) => h(Empty, null, h(Empty.Title, null, said))

let rows = (d: Reading, all: Row[]) =>
  all.length
    ? card(
      ordered(d, all).map((r) => drawn(r, 'Directory.List.Tile', around(d, r))),
    )
    : null
let grouped = (d: Reading, title: string, all: Row[]) =>
  all.length ? h(Fragment, null, h(Group, null, title), rows(d, all)) : null

// A person a row points at, by name, or said gone once erased.
let personRef = (d: Reading, eid: string): Ref => {
  let r = d.census.people.find((p) => p.entity.eid == eid)
  return r ? refOf(d, r) : { eid, name: 'Someone gone' }
}
let newest = (rows: Row[], at: (r: Row) => string) =>
  [...rows].sort((a, b) => at(b).localeCompare(at(a)))

// Who signed up through somebody's invite (referral.ts), newest first; with
// tests asked for, those between test accounts too.
let invited = (d: Reading) =>
  newest(
    d.census.referrals.filter((r) =>
      r.referral?.inviter &&
      (d.tests || [r.referral.invitee, r.referral.inviter]
        .every((p) => !d.uses.get(idOf(p))?.test))
    ),
    (r) => r.created?.at ?? '',
  )
let referrals = (d: Reading, all: Row[]) =>
  card(all.map((r) =>
    drawn(r, 'Directory.List.Tile', {
      base: PATH,
      invitee: personRef(d, idOf(r.referral!.invitee)),
      inviter: personRef(d, idOf(r.referral!.inviter!)),
      space: r.rewarded ? slugOf(d, idOf(r.rewarded.space)) : '',
    })
  ))

// Everybody given the starter (@yaks/platform/plans `STARTER`), newest first:
// when their first space was made, what of it is left and what their spaces
// spent.
let starters = (d: Reading) => {
  let made = new Map(
    d.census.spaces.map((r) => [r.entity.eid, r.created?.at ?? '']),
  )
  let given = (r: Row) => made.get(idOf(r.started!.space!)) ?? ''
  let all = newest(
    shown(d, d.census.people.filter((r) => r.started?.space)),
    given,
  )
  return all.length
    ? card(all.map((r) => {
      let space = d.spaces.get(idOf(r.started!.space!))
      return drawn(r, 'Directory.Starter.Tile', {
        base: PATH,
        uses: d.uses.get(r.entity.eid),
        at: given(r),
        space: space?.slug ?? '',
        left: space ? starterOf(space) : 0,
      })
    }))
    : empty('Nobody has been given the starter yet')
}

// What was counted, a fact a line, on a card.
let facts = (all: [string, string][]) =>
  h(
    Card,
    { as: 'div' },
    h(
      'dl',
      { className: 'Fields Directory_Facts' },
      all.map(([say, n]) =>
        h(
          'div',
          { className: 'Fields_Row' },
          h('dt', { className: 'Fields_Label' }, say),
          h('dd', { className: 'Fields_Value' }, n),
        )
      ),
    ),
  )

// Every visitor's build (newcomer.ts), newest first: each space the home
// page's box opened a newcomer (its `visitor_build`), and who owns it now when
// a newcomer no longer does: whoever kept it by signing up (newcomer.ts
// `keep`). One a test account kept, such as an agent's check of the path, is
// shown only with tests asked for.
let builds = (d: Reading) => {
  let owners = group(
    d.census.seats.filter((s) => s.member!.role == 'owner'),
    seatSpace,
  )
  let newcomers = new Set(
    d.census.people.filter(newcomerIs).map((r) => r.entity.eid),
  )
  return newest(
    shown(d, d.census.spaces.filter((r) => r.visitor_build)),
    (r) => r.visitor_build!.at ?? '',
  ).map((r) => ({
    r,
    space: d.spaces.get(r.entity.eid),
    keeper: (owners.get(r.entity.eid) ?? []).map(seatPerson)
      .find((p) => !newcomers.has(p)),
  }))
}

let rowsSearch = (label: string, groups?: string) =>
  h(Search, { label, items: '.Rows_Item', groups })

// The visitors' builds: how many the box opened today against the day's cap,
// how many were kept and what they spent, then each of them.
let buildsPage = (d: Reading, today: number) => {
  let all = builds(d)
  let spent = sum(
    all.map((b) => d.uses.get(b.space?.eid ?? '')?.spend?.spent ?? 0),
  )
  return desk(
    d,
    { title: 'Visitor builds', search: rowsSearch('Search visitor builds') },
    'builds',
    h(
      Fragment,
      null,
      facts([
        ['Opened today', `${today} of ${DAILY}`],
        ['Kept', `${all.filter((b) => b.keeper).length} of ${all.length}`],
        ['Spent this month', dollars(spent)],
        [
          'Limits',
          `${
            dollars(PER_BUILD)
          } per build, ${PER_SOURCE} per day from one address`,
        ],
      ]),
      h(Group, null, 'Builds'),
      all.length
        ? card(
          all.map(({ r, space, keeper }) =>
            drawn(r, 'Directory.Build.Tile', {
              base: PATH,
              uses: space && {
                ...d.uses.get(space.eid),
                spend: {
                  ...d.uses.get(space.eid)?.spend ??
                    split(budget(space).spent),
                  limit: budget(space).limit,
                },
              },
              space: space && { eid: space.eid, name: space.slug },
              address: space ? spaceHost(d.env, space.slug) : '',
              trashed: !!space?.trashed,
              keeper: keeper ? personRef(d, keeper).name : '',
            })
          ),
        )
        : empty('Nobody has built from the home page yet'),
    ),
  )
}

// Outreach trials (@yaks/platform/outreach-trial): what every space's
// Operator would email its people, given what yaks.app can do now. Started
// with `yak admin letters`; nothing here is ever sent.
let trialState = (r: Row) =>
  r.outreach_written
    ? `${plural(Number(r.outreach_written.letters ?? 0), 'letter')}, ${
      dollars(Number(r.outreach_written.dollars ?? 0))
    }`
    : r.outreach_batch
    ? `Writing ${
      plural(Number(r.outreach_batch.spaces ?? 0), 'letter')
    } since ${day(String(r.outreach_batch.at))}`
    : 'Waiting to be sent'
let plural = (n: number, word: string) => `${n} ${word}${n == 1 ? '' : 's'}`
let firstLine = (text: unknown) =>
  String(text ?? '').trim().split('\n')[0].slice(0, 120)
let paragraphs = (text: unknown) =>
  String(text ?? '').split(/\n\s*\n/).map((p) => h('p', null, p.trim()))
// What a model was told, folded away under its summary, as it was sent.
let told = (summary: string, text: unknown) =>
  h(
    More,
    null,
    h(More.Summary, null, summary),
    h('pre', { style: { whiteSpace: 'pre-wrap' } }, String(text ?? '')),
  )

let lettersPage = (d: Reading, trials: Row[]) =>
  desk(
    d,
    { title: 'Letters', search: rowsSearch('Search trials') },
    'letters',
    h(
      Fragment,
      null,
      facts([
        [
          'What',
          "Each space's Operator writes the email it would send its people, from their apps and the changelog. Nothing is sent.",
        ],
        ['Start one', 'yak admin letters @changelog.md --as admin'],
      ]),
      h(Group, null, 'Trials'),
      trials.length
        ? listCard(trials.map((r) =>
          linkedRow(
            `${PATH}/letters/${r.entity.eid}`,
            `${day(String(r.created?.at ?? ''))}: ${
              firstLine(r.outreach_trial?.changelog)
            }`,
            trialState(r),
          )
        ))
        : empty('No trial has been run yet'),
    ),
  )

let trialPage = (
  d: Reading,
  trial: Row | undefined,
  letters: Row[],
  spaces: Map<string, Row>,
) => {
  if (!trial) {
    return desk(
      d,
      'Letters',
      'letters',
      empty('No trial has that id'),
      null,
      404,
    )
  }
  let slugOf = (eid: unknown) =>
    spaces.get(String(eid))?.space?.slug ?? String(eid)
  let sorted = [...letters].sort((a, b) =>
    slugOf(a.outreach_letter?.space).localeCompare(
      slugOf(b.outreach_letter?.space),
    )
  )
  return desk(
    d,
    {
      title: `Letters of ${day(String(trial.created?.at ?? ''))}`,
      search: h(Search, { label: 'Search letters', items: 'article.Card' }),
    },
    'letters',
    h(
      Fragment,
      null,
      facts([
        ['State', trialState(trial)],
        [
          'Model',
          trial.outreach_trial?.model
            ? `${trial.outreach_trial.provider} ${trial.outreach_trial.model}`
            : "The Operator's own, once sent",
        ],
      ]),
      h(Group, null, 'Changelog'),
      h(Card, { as: 'div' }, paragraphs(trial.outreach_trial?.changelog)),
      trial.outreach_batch?.shared
        ? h(
          Card,
          { as: 'div' },
          told(
            'What every Operator was told first',
            trial.outreach_batch.shared,
          ),
        )
        : null,
      h(Group, null, 'Letters'),
      sorted.length
        ? sorted.map((r) =>
          h(
            Card,
            {
              as: 'article',
              titleAs: 'h3',
              title: slugOf(r.outreach_letter?.space),
              subtitle: `${r.outreach_letter?.stage} · ${
                dollars(Number(r.outreach_letter?.dollars ?? 0))
              }`,
            },
            r.doc
              ? [
                h('p', null, h('b', null, String(r.doc.title ?? ''))),
                paragraphs(r.doc.body),
              ]
              : h('p', null, 'Being written'),
            r.outreach_letter?.brief
              ? told('What its Operator was told', r.outreach_letter.brief)
              : null,
          )
        )
        : empty(
          trial.outreach_written
            ? 'The batch wrote no letters'
            : 'The letters are still being written',
        ),
    ),
  )
}

// Who invited whom and the month each first app gave, then everybody given
// the starter. Inviting yourself and making accounts for the starter are
// against the terms, and are watched here rather than refused anywhere
// (D-136811, 'Invites').
let invitesPage = (d: Reading) => {
  let all = invited(d)
  return desk(
    d,
    {
      title: 'Invites',
      search: rowsSearch('Search invites and starters', 'section.Stack'),
    },
    'invites',
    h(
      Fragment,
      null,
      h(
        Stack,
        { as: 'section' },
        h(Group, null, 'Signed up through an invite'),
        all.length
          ? referrals(d, all)
          : empty('Nobody has signed up through an invite yet'),
      ),
      h(
        Stack,
        { as: 'section' },
        h(Group, null, 'Given the starter'),
        starters(d),
      ),
    ),
  )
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
// draws it (@yaks/platform/visits-view), read as the admin.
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
let asking = (
  env: Env,
  space: Space,
  person: string,
  path: string,
  args: unknown,
) =>
  operatorDoor(env, space, vouch(person), path, args).catch((e) => {
    caught(e, { request: `admin operator ${path}` })
    return e instanceof Error ? e : new Error(String(e))
  })
let failed = (e: Error) => empty(`The Operator could not be read: ${e.message}`)

let spendingRead = async (
  env: Env,
  space: Space,
  person: string,
  open?: string,
) => {
  let spending = await asking(env, space, person, 'spending', {
    everyone: true,
    details: true,
    open,
  }) as Spending | Error
  if (spending instanceof Error) return spending
  let missing =
    spending.requests?.filter((r) =>
      (r.cost as { dollars?: number } | undefined)?.dollars == null
    ) ?? []
  let ids = new Map(
    missing.map((r) => [receiptEid(r.entity.eid), r.entity.eid]),
  )
  let batches: string[][] = []
  let keys = [...ids.keys()]
  for (let i = 0; i < keys.length; i += 50) batches.push(keys.slice(i, i + 50))
  let dir = directoryOf(env.STORE)
  let receipts = (await Promise.all(batches.map((batch) =>
    dir.read(
      line`.entity.eid=${batch}&.fields=cost.dollars,model_reservation.dollars`,
    )
  ))).flat()
  return reconciled(
    spending,
    new Map(receipts.map((r) => [ids.get(r.entity.eid)!, r])),
  )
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
  let ask = (path: string, args: unknown) =>
    asking(env, space, person, path, args)
  if (!open) {
    let items = await ask('work', { everyone: true }) as Worked[] | Error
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
    managePath('operator', space.slug),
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
  let spaces = await dir.read(anded(
    d.ready
      ? (d.tests
        ? line`.directory_order.kind=space`
        : line`.directory_order.visible_kind=space`)
      : where('spaces', d.tests),
    d.ready ? line`.order=-directory_order.at` : ORDER.spaces,
    line`.limit=${SPACES}&.fields=${OPERATORS}`,
  )) as Row[]
  let asked = await Promise.all(spaces.map(async (r) => ({
    r,
    items: await asking(env, spaceOf(r), person, 'work', { everyone: true }) as
      | Worked[]
      | Error,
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

// How many of the spaces that spent most the Spending page asks.
let SPENDERS = 30

// Read the account the serving key belongs to. Only the counters and tier
// reach the page, including when the account answers with other details.
let providerCredits = async (env: Env) => {
  let { ELEVENLABS_API_KEY: key } = await withPlatformKeys(env)
  if (!key) return creditPools()
  try {
    let res = await fetch(ELEVENLABS.api + '/v1/user/subscription', {
      headers: { [ELEVENLABS.header!]: ELEVENLABS.authorization(key) },
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) {
      throw new Error(`ElevenLabs subscription answered ${res.status}`)
    }
    return creditPools(subscriptionCredits(await res.json()))
  } catch (error) {
    caught(error, { request: 'provider credits', provider: ELEVENLABS.name })
    return creditPools()
  }
}

// Where the platform's dollars went over the last thirty days
// (@yaks/spend/ui): every space's and every person's days from the
// directory, and the conversations and requests of the Operators of the spaces
// that spent most.
// Every space counts, a test one too: its dollars were spent all the same.
let spendingPage = async (
  d: Reading,
  dir: Directory,
  env: Env,
  person: string,
) => {
  let now = Date.now()
  let [read, work, pools, unsure] = await Promise.all([
    dir.read(line`.space&.fields=${fieldsOf({
      spaces: [...TILES.spaces, 'trend', 'space.test'],
    }).spaces!}`) as Promise<Row[]>,
    dir.read(line`.work_spend.last>=${spendingSince(now)}&.fields=work_spend`),
    providerCredits(env),
    unmeasured((q) => dir.read(q), monthOf(new Date(now))),
  ])
  let attributed = byPerson(
    [...workOf(work), ...d.ready ? [] : legacyWork(read)],
    read.map((r) => r.trend?.spend),
  )
  let spaces: Payer[] = read.map((r) => ({
    eid: r.entity.eid,
    slug: r.space!.slug,
    plan: PLANS[spaceOf(r).tier ?? 'free'],
    about: [
      r.space!.test && 'Test space',
      paid(spaceOf(r).tier) && !paid(planTier(r.plan, now)) &&
      'Plan granted without payment',
    ].filter(Boolean).join('. ') || undefined,
    ...(({ spent, held, estimated }) => ({ month: spent, held, estimated }))(
      split(budget(spaceOf(r)).spent, unsure.get(r.entity.eid)),
    ),
    trend: r.trend,
  }))
  let spent = (s: Payer) =>
    series(s.trend?.spend, DAYS, now).values.reduce((a, b) => a + b, 0)
  let top = spaces.filter((s) => spent(s) > 0)
    .sort((a, b) => spent(b) - spent(a))
    .slice(0, SPENDERS)
  let whole = byEid(
    await keyed(
      dir,
      top.map((s) => s.eid),
      (some) => line`.entity.eid=${some}&.fields=${OPERATORS}`,
    ),
  )
  let [asked, named] = await Promise.all([
    Promise.all(top.map(async (space): Promise<Asked> => ({
      space,
      spending: await spendingRead(
        env,
        { ...spaceOf(whole.get(space.eid)!), freeMonthly: freeOf(d) },
        person,
      ) as Spending | Error,
    }))),
    // Whose work spent, by name.
    keyed(
      dir,
      Object.keys(attributed.people),
      (some) =>
        line`.entity.eid=${some}&.person&.fields=doc.title,email.address,phone.number`,
    ),
  ])
  return desk(
    d,
    { title: 'Spending', search: spendingSearch() },
    'spending',
    h(SpendingPage, {
      spaces,
      asked,
      base: PATH,
      now,
      names: new Map(named.map((r) => [r.entity.eid, personName(r)])),
      attributed,
      sellers: SOURCES,
      grants: pools.map((pool) => ({
        name: pool.name,
        facts: creditFacts(pool, new Date(now).toISOString().slice(0, 10)),
        note: pool.note,
      })),
    }),
  )
}

// Every space's and app's visits together (@yaks/platform/admin-visits), from
// one platform-wide read of the analytics Site keeps a few minutes, never a
// read a space. A test space's are counted apart.
let visitsPage = async (
  d: Reading,
  dir: Directory,
  env: Env,
  bots: boolean,
) => {
  let read = platformOf(env)
  let tallied = read && await read.catch((e) => {
    caught(e, { request: 'admin visits' })
    return e instanceof Error ? e : new Error(String(e))
  })
  let counted = tallied && !(tallied instanceof Error) ? tallied : null
  let places = await placesOf(dir, counted)
  return desk(
    d,
    {
      title: 'Visits',
      search: counted && adminVisitsSearch(),
      tabs: counted && botTabs(bots, 'page'),
    },
    'visits',
    tallied instanceof Error
      ? h(Form.Hint, null, `Visits could not be counted: ${tallied.message}`)
      : adminVisitsView(
        tallied && platformVisits(tallied, places, bots),
        PATH,
        bots,
      ),
  )
}

// The spaces and apps the analytics named, read by key: a space by the slug
// its views were served under, an app by its eid and its space by its own.
let placesOf = async (dir: Directory, t: Tallied | null): Promise<Places> => {
  let apps = await keyed(
    dir,
    t?.apps.map((r) => r.app) ?? [],
    (some) => line`.entity.eid=${some}&.app&.fields=app.slug,app.space`,
  )
  let fields = ['space.slug', 'space.test']
  let spaces = [
    ...byEid(
      await keyed(
        dir,
        t?.daily.map((r) => r.space) ?? [],
        (some) => line`.space.slug=${some}&.fields=${fields}`,
      ),
      await keyed(
        dir,
        apps.map(appSpace),
        (some) => line`.entity.eid=${some}&.space&.fields=${fields}`,
      ),
    ).values(),
  ]
  return {
    spaces: spaces.map((r) => ({
      eid: r.entity.eid,
      slug: r.space!.slug ?? '',
      test: !!r.space!.test,
    })),
    apps: apps.map((r) => ({
      eid: r.entity.eid,
      slug: r.app!.slug ?? '',
      space: appSpace(r),
    })),
  }
}

let pct = (share: number) => `${Math.round(share * 100)}%`

// How far strangers got, a line a stage, and where most of them stop.
let way = (f: Funnel): [string, string][] => {
  let stop = stopped(f.stages)
  return [
    ...(f.stages ?? []).map((s): [string, string] => [
      s.say,
      `${s.n}${
        s.share == null
          ? ''
          : ` · ${pct(s.share)} of ${
            f.stages!.find((o) => o.name == s.of)?.say.toLowerCase()
          }`
      }`,
    ]),
    ...stop
      ? [[
        'Most stop after',
        `${stop.after.say} · ${pct(stop.went)} went on`,
      ]] as [string, string][]
      : [],
  ]
}

// yaks.app's own pages recorded for replay (replays.ts, @yaks/replay):
// each page's views over the last 30 days with its heatmaps, a phone's and a
// wider window's, then each browser tab's page views, newest first, each
// opening on its player.
let REPLAYS = `${PATH}/replays`
let REPLAY_DAYS = 30
let replaySince = () => new Date(Date.now() - REPLAY_DAYS * 86_400_000)
let heatHref = (path: string, on: Screen) =>
  `${REPLAYS}/heatmap?path=${encodeURIComponent(path)}&on=${on}`
let eventsHref = (session: string, view?: string) =>
  `${REPLAYS}/events?session=${session}${view ? `&view=${view}` : ''}`
let seconds = (ms: number) =>
  ms < 60_000
    ? `${Math.round(ms / 1000)} s`
    : `${Math.floor(ms / 60_000)} min ${Math.round(ms % 60_000 / 1000)} s`
let when = (at: string) => `${day(at)} ${at.slice(11, 16)} UTC`

let replaysPage = async (d: Reading, env: Env) => {
  let views = await recent(keepingOf(env).rows, replaySince(), 2000)
  let pages = Object.entries(Object.groupBy(views, (v) => v.path))
    .map(([path, all]) => [path, all!.length] as const)
    .toSorted((a, b) => b[1] - a[1])
  let sessions = sessionsOf(views)
  let body = views.length
    ? h(
      Fragment,
      null,
      h(Group, null, `Pages, last ${REPLAY_DAYS} days`),
      listCard(pages.map(([path, n]) =>
        h(
          Rows.Item,
          { as: 'li', key: path },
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
      h(Group, null, 'Sessions'),
      listCard(
        sessions.slice(0, 200).map((s) =>
          linkedRow(
            `${REPLAYS}/${s.session}`,
            when(s.views[0].at),
            s.views.map((v) => v.path).join(' → '),
            `${seconds(lasted(s))} · ${s.views[0].width} px wide`,
          )
        ),
      ),
    )
    : empty(`No page has been recorded in the last ${REPLAY_DAYS} days`)
  return desk(
    d,
    {
      title: 'Replays',
      search: views.length > 0 && rowsSearch('Search pages and sessions'),
    },
    'replays',
    body,
  )
}

// One browser tab's page views, played back in one player.
let sessionPage = async (d: Reading, env: Env, id: string) => {
  let views = UUID.test(id) ? await sessionViews(keepingOf(env).rows, id) : []
  if (!views.length) {
    return desk(
      d,
      'Replays',
      'replays',
      empty('No session has that id'),
      null,
      404,
    )
  }
  let [first] = views
  return desk(
    d,
    `Session of ${when(first.at)}`,
    'replays',
    h(
      Fragment,
      null,
      facts([
        ['Pages', views.map((v) => v.path).join(' → ')],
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

// A page's clicks over the newest recording of it in that kind of window,
// and how far down its views scrolled.
let heatPage = async (
  d: Reading,
  env: Env,
  path: string,
  on: Screen,
) => {
  let { views, spots } = await heat(keepingOf(env).rows, path, replaySince())
  let mine = views.filter((v) => screenOf(v.width) == on)
  let clicks = spots.filter((s) => screenOf(s.width) == on)
  let [newest] = mine
  let other: Screen = on == 'phone' ? 'desktop' : 'phone'
  return desk(
    d,
    `Heatmap of ${path}`,
    'replays',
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

// A session's events, or one page view's, as the player reads them.
let replayEvents = async (env: Env, asked: URL) => {
  let id = asked.searchParams.get('session') ?? ''
  let view = asked.searchParams.get('view')
  if (!UUID.test(id)) return lost(env)
  let { rows, objects } = keepingOf(env)
  let views: Pick<View, 'session' | 'view'>[] = view
    ? (UUID.test(view) ? [{ session: id, view }] : [])
    : await sessionViews(rows, id)
  let events = (await Promise.all(views.map((v) => eventsOf(objects, v))))
    .flat()
  return Response.json(events, {
    headers: { 'cache-control': 'private, no-store' },
  })
}

// The windows the funnel is read over, in days.
let WINDOWS = [1, 7, 30, 90]

// yaks.app's own funnel (funnel.ts): how far strangers got, stage by stage,
// and where most of them stop; each step's count over the window, and its
// share of the step it follows; then the sites that sent the home page
// its visitors, the calls to action they clicked and the campaigns, and last
// the steps crawlers, agents and test accounts took, which count apart.
let funnelPage = (
  d: Reading,
  f: Funnel | null | Error,
  days: number,
) => {
  let windows = WINDOWS.flatMap((n, i) => [
    i ? ' · ' : null,
    h('a', {
      href: `${PATH}/funnel?days=${n}`,
      [NAMES]: 'Funnel',
      'aria-current': n == days ? 'page' : undefined,
    }, n == 1 ? '1 day' : `${n} days`),
  ])
  let say = (name: string) => STEPS.find((s) => s.name == name)?.say ?? name
  let of = (name: string) => {
    let s = STEPS.find((s) => s.name == name)
    return s && 'of' in s ? say(s.of).toLowerCase() : ''
  }
  let section = (title: string, rows?: [string, string][]) =>
    rows?.length
      ? h(
        Stack,
        { as: 'section', key: title },
        h(Group, null, title),
        facts(rows),
      )
      : null
  let body = f instanceof Error
    ? empty(`The counts could not be read: ${f.message}`)
    : !f
    ? empty(NOT_ON)
    : h(
      Fragment,
      null,
      section(`How far strangers got since ${day(f.since)}`, way(f)),
      section(
        'Each step',
        f.steps.map((s) => [
          s.say,
          `${s.n}${
            s.share == null
              ? ''
              : ` · ${Math.round(s.share * 100)}% of ${of(s.name)}`
          }`,
        ]),
      ),
      section(
        'Came to the home page from',
        f.from.map((r) => [r.site, String(r.n)]),
      ),
      section(
        'Clicked on the home page',
        f.buttons.map((r) => [r.say, String(r.n)]),
      ),
      section(
        'Badges and lines followed, by space',
        f.badges?.map((r) => [r.space, followedSays(r)]),
      ),
      section(
        'Badge referrals, by app',
        f.badgeReferrals?.map((r) => [r.label, badgeReferralSays(r)]),
      ),
      ...(f.signupSources ?? []).map((source) =>
        section(
          `Verified sign-up source ${source.source}`,
          signupSourceFacts(source),
        )
      ),
      ...([
        ['Came from campaigns', f.campaigns],
        ['Home page variants', f.variants],
      ] as const).map(([say, all]) =>
        section(say, all.map((r) => [r.name, splitSays(r)]))
      ),
      section(
        'Not strangers, counted apart',
        f.apart.map((r) => [`${r.client} · ${say(r.step)}`, String(r.n)]),
      ),
    )
  return desk(
    d,
    {
      title: 'Funnel',
      search: f && !(f instanceof Error) && h(Search, {
        label: 'Search funnel',
        items: '.Fields_Row',
        groups: 'section.Stack',
      }),
    },
    'funnel',
    h(
      Fragment,
      null,
      h(
        'div',
        { className: 'Directory_Bar' },
        h('nav', { 'aria-label': 'Window' }, windows),
      ),
      body,
    ),
  )
}

// The space each app whose badge or line was followed lives in, by its slug
// (funnel.ts `bySpace`).
let spaceOfApp = (dir: Pick<Directory, 'appAt'>) => async (app: string) =>
  (await dir.appAt(app))?.space.slug ?? null

let badgeReferrals = async (dir: Directory, since: string) => {
  let rows = await dir.read(
    line`.badge_referral&(.created.at>=${since}|.rewarded.at>=${since})&.referral.invitee.person.test=false&.fields=badge_referral.app,created.at,rewarded.at`,
  ) as Row[]
  let entries = rows.map((r) => ({
    app: idOf(r.badge_referral!.app),
    signed: r.created?.at ?? '',
    rewarded: r.rewarded?.at ?? '',
  }))
  let apps = await keyed(
    dir,
    entries.map((r) => r.app),
    (keys) => line`.entity.eid=${keys}&.app&.fields=app.slug,app.space`,
  )
  let spaces = byEid(
    await keyed(
      dir,
      apps.map((r) => idOf(r.app!.space)),
      (keys) => line`.entity.eid=${keys}&.space&.fields=space.slug`,
    ),
  )
  let labels = new Map(apps.map((r) => {
    let app = r.app!
    let space = spaces.get(idOf(app.space))?.space?.slug
    return [r.entity.eid, space ? `${space}/${app.slug}` : app.slug]
  }))
  return badgeReferralCounts(entries, since, (app) => labels.get(app) ?? app)
}

// Verified sources come from the directory's proof, not the visit analytics.
let signupSources = async (env: Env, dir: Directory, since: string) => {
  let source = 'yak.sh'
  let people = await dir.read(
    line`.person&.signup_source.source=${source}&?email&?test&?newcomer&?signed_in&?started&.fields=signup_source.source,email.address,test,newcomer.client,signed_in.first,started.space`,
  ) as Row[]
  if (!people.length) return [{ source, signins: 0, apps: 0 }]
  let platform = await dir.platform()
  if (!platform) throw Error('the directory holds no platform space')
  let evidence = await firstAppRows(
    { meta: platform.eid, people },
    (q) => dir.read(q),
    async (queries) => {
      let reads = [...queries].map(async ([space, q]) => {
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
      })
      return (await Promise.all(reads)).flat()
    },
  )
  return [signupSourceCounts(evidence, source, since)]
}

let funnelOf = async (env: Env, dir: Directory, window: number | Date) => {
  let f = await funnel(env, window, spaceOfApp(dir))
  if (!f) return null
  let [badges, sources] = await Promise.all([
    badgeReferrals(dir, f.since),
    signupSources(env, dir, f.since).catch((e) => {
      caught(e, { request: 'funnel signup sources' })
      return undefined
    }),
  ])
  return { ...f, badgeReferrals: badges, signupSources: sources }
}

let refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status })

/**
 * The funnel as data (funnel.ts `funnel`, the page's own read), with each
 * person who signed up in its window and where they came from (arrivals.ts):
 * from `since`, an ISO time, or over the last `days`, a week by default. An owner of the
 * meta space is answered by a bearer token as well as by a session, as the
 * fee's door is (sell.ts `fees`): an agent reads what the page shows.
 */
export let funnelDoor = async (req: Request, env: Env): Promise<Response> => {
  if (req.method != 'GET') {
    return refused(405, 'method_not_allowed', 'get the funnel')
  }
  let dir = directory(bound(env.DIRECTORY, directoryFetch, env))
  let meta = await dir.platform()
  if (!meta) {
    return refused(503, 'no_platform', 'the directory has not seeded yet')
  }
  let who = await adminWho(env, req, (person) => dir.role(meta, person))
  if (who.role != 'owner') {
    return refused(
      403,
      'not_owner',
      `the funnel is read by an owner of ${meta.slug}`,
    )
  }
  let asked = new URL(req.url).searchParams
  let since = asked.get('since')
  let at = since ? new Date(since) : null
  if (at && isNaN(at.getTime())) {
    return refused(400, 'bad_since', `not a time: ${since}`)
  }
  let f = await funnelOf(
    env,
    dir,
    at ?? (Number(asked.get('days')) || 7),
  )
  return f
    ? Response.json({
      ...f,
      people: await arrivals(ledgerOf(env), f.since),
      trials: await trialsSince(dir, Date.parse(f.since)),
    })
    : refused(503, 'not_on', 'visitor counts are not switched on here')
}

/** Every trial of the Plus plan counted (@yaks/platform/trial `tally`),
 * from the spaces' own rows, since `since`: admin_funnel's trials, and the
 * platform's daily digest (facets/kernel-worker.ts `Reruns`). */
export let trialsSince = async (
  dir: Pick<Directory, 'all'>,
  since: number,
  now = Date.now(),
): Promise<Tally> =>
  tally(
    (await dir.all()).flatMap((s) =>
      s.trial ? [{ trial: s.trial, tier: s.plan?.tier ?? null }] : []
    ),
    since,
    now,
  )

// The pages that draw no row of the directory's but the counts down the side,
// or read their own (`sessionsPage`, `spendingPage`, `visitsPage`).
let NAMED = new Set([
  'invites',
  'builds',
  'sessions',
  'support-contracts',
  'spending',
  'operator-timings',
  'calls',
  'letters',
  'funnel',
  'visits',
])

/** What the page at `rest`, the path past {@link PATH}, draws: a list's page
 * of rows, the invites and those given the starter, the visitors' builds,
 * or a row read whole and the rows its page lists, each read by key. */
export type At = { shown: Shown; found?: Page; row?: Row }
let shownAt = async (
  dir: Directory,
  rest: string,
  tests: boolean,
  q: string,
  after: string,
  ready: boolean,
): Promise<At> => {
  if (isList(rest)) {
    let found = await pageOf(dir, rest, tests, q, after, ready)
    return { shown: { [OF[rest]]: found.rows }, found }
  }
  let [head, part] = rest.split('/')
  let read = (q: Built) => dir.read(q) as Promise<Row[]>
  let seated = (some: string[]) =>
    line`.member.space=${some}&.fields=${TILES.seats}`
  if (head == 'invites') {
    let [referrals, people] = await Promise.all([
      read(line`${sub(INVITED(tests, ready))}&.fields=${TILES.referrals}`),
      read(anded(
        line`.person&.started`,
        !tests && (ready ? line`!test` : line`.person.test=false`),
        line`.fields=${TILES.people}`,
      )),
    ])
    return { shown: { referrals, people, named: namedBy(referrals, people) } }
  }
  if (head == 'builds') {
    return {
      shown: {
        spaces: await read(
          anded(BUILT(tests, ready), line`.fields=${TILES.spaces}`),
        ),
      },
    }
  }
  if (NAMED.has(head)) return { shown: {} }
  let [row] = await read(line`.entity.eid=${head}`)
  if (!row || part) return { shown: {}, row }
  let eid = row.entity.eid
  if (row.person) {
    // Where they sit, the apps of the spaces they own, and whom they invited.
    let [seats, referrals] = await Promise.all([
      read(line`.member.person=${eid}&.fields=${TILES.seats}`),
      read(line`.referral.inviter=${eid}&.fields=${TILES.referrals}`),
    ])
    let owned = seats.filter((s) => s.member!.role == 'owner').map(seatSpace)
    let [spaces, apps] = await Promise.all([
      keyed(
        dir,
        seats.map(seatSpace),
        (some) => line`.entity.eid=${some}&.space&.fields=${TILES.spaces}`,
      ),
      keyed(
        dir,
        owned,
        (some) => line`.app.space=${some}&.fields=${TILES.apps}`,
      ),
    ])
    return {
      row,
      shown: {
        people: [row],
        spaces,
        apps,
        referrals,
        named: namedBy(referrals, []),
      },
    }
  }
  if (row.space) {
    // Who sits in it, and its apps.
    let [seats, apps] = await Promise.all([
      read(seated([eid])),
      read(line`.app.space=${eid}&.fields=${TILES.apps}`),
    ])
    let people = await keyed(
      dir,
      seats.map(seatPerson),
      (some) => line`.entity.eid=${some}&.person&.fields=${TILES.people}`,
    )
    return { row, shown: { spaces: [row], people, apps } }
  }
  if (row.app) {
    // What it was installed from, and what was installed from it.
    let [copies, from] = await Promise.all([
      read(line`.installed.of=${eid}&.app&.fields=${TILES.apps}`),
      row.installed?.of
        ? read(
          line`.entity.eid=${
            idOf(row.installed.of)
          }&.app&.fields=${TILES.apps}`,
        )
        : [],
    ])
    return { row, shown: { apps: [row, ...copies, ...from] } }
  }
  return { shown: {}, row }
}
// Who invited whom, the spaces each first app gave a month, and those the
// starter went to: named on the Invites page, their own figures unsaid.
let namedBy = (referrals: Row[], starters: Row[]) => ({
  people: referrals.flatMap((r) => [
    idOf(r.referral!.invitee),
    idOf(r.referral!.inviter!),
  ]),
  spaces: [
    ...referrals.flatMap((r) => r.rewarded ? [idOf(r.rewarded.space)] : []),
    ...starters.flatMap((r) => r.started?.space ? [idOf(r.started.space)] : []),
  ],
})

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
  if (rest == 'replays/events') return replayEvents(env, asked)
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
  if (rest == 'invites') return invitesPage(d)
  if (rest == 'builds') return buildsPage(d, await opened(dir))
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
      let parts = await operatorTimings(env, turn)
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
  if (rest == 'spending') return await spendingPage(d, dir, env, who)
  if (rest == 'visits') {
    return await visitsPage(d, dir, env, asked.searchParams.has('bots'))
  }
  if (rest == 'letters') return lettersPage(d, await dir.trials())
  if (rest == 'replays') return await replaysPage(d, env)
  if (rest == 'replays/heatmap') {
    let at = asked.searchParams.get('path') ?? '/'
    let on: Screen = asked.searchParams.get('on') == 'phone'
      ? 'phone'
      : 'desktop'
    return await heatPage(d, env, at.startsWith('/') ? at : '/', on)
  }
  if (rest.startsWith('replays/')) {
    return await sessionPage(d, env, rest.slice('replays/'.length))
  }
  if (rest.startsWith('letters/')) {
    let trial = rest.slice('letters/'.length)
    let [row] = (await dir.trials()).filter((r) => r.entity.eid == trial)
    let letters = row ? await dir.letters(trial) : []
    // The spaces its letters were written to, by their slugs.
    let spaces = await keyed(
      dir,
      letters.map((r) => String(r.outreach_letter?.space)),
      (some) => line`.entity.eid=${some}&.space&.fields=space.slug`,
    )
    return trialPage(d, row, letters, byEid(spaces))
  }
  if (rest == 'funnel') {
    let days = Number(asked.searchParams.get('days')) || 7
    let f = await funnelOf(env, dir, days).catch((e) => {
      caught(e, { request: 'admin funnel' })
      return e instanceof Error ? e : new Error(String(e))
    })
    return funnelPage(d, f, days)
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
