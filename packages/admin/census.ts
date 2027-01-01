// The directory's census: the rows a page of the platform's admin draws, each
// read by key, how many each list holds, and what each person, space and app
// uses, counted across the rows it depends on. Test accounts are left out as
// the directory works them out (@yaks/directory/directory-derived). It reads through
// whatever answers the directory's queries.
import { prepare } from '@yaks/fts/terms'
import type { Bundle } from '@yaks/graph'
import {
  and,
  type Built,
  joined,
  line,
  parse,
  stringify,
  sub,
} from '@yaks/query'
import { asked, type Names, type Order } from '@yaks/ux/refine'
import type { Refined } from '@yaks/ux/refine-form'
import { type ByDay, series } from '@yaks/ui/chart'
import { isList, type List } from '@yaks/dashboard/admin-nav'
import { testIs } from '@yaks/platform/bots'
import { split, type Unmeasured, unmeasured } from '@yaks/billing/budget'
import type { Row } from '@yaks/platform/directory-row'
import {
  appSpace,
  byEid,
  type CensusFields,
  type CensusKind,
  keyed,
  type Reads,
} from '@yaks/platform/directory-types'
import type { Uses } from '@yaks/directory/directory-view'
import { idOf } from '@yaks/platform/listing'
import {
  budget,
  byPerson,
  meteredOf,
  monthOf,
  type WorkSpend,
} from '@yaks/billing/meter'
import { PLATFORM_SPACE, platformSpace } from '@yaks/platform/names'
import { personName, stampOf } from '@yaks/dashboard/stamps'

/** How many days a row's charts of spending and requests cover. */
let DAYS = 30

/** Each kind the admin's census reads, as rows. */
export type Census = Record<CensusKind, Row[]>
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
    'compute_allowance',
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
 * import { fieldsOf } from '@yaks/admin/census'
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
export let TILES: Required<CensusFields> = fieldsOf(
  COUNTED,
  SPACE_TILES,
  APP_TILES,
) as Required<CensusFields>

// How many rows a list draws to a page.
export let PAGE: number = 50
let unique = (all: string[]) => [...new Set(all)]
/** The eids of these rows. */
export let eids = (rows: Row[] = []): string[] => rows.map((r) => r.entity.eid)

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
export type Figures = Census & {
  work?: WorkSpend[]
  /** what this month nothing has measured, by space and by person */
  unsure?: {
    spaces: Map<string, Unmeasured>
    people: Map<string, Unmeasured>
  }
}

/** The `work_spend` of each of these rows. */
export let workOf = (rows: Bundle[]): WorkSpend[] =>
  rows.map((r) => r.work_spend as WorkSpend)
/** The first day the spending figures count from: thirty days back, or the
 * month's first where that is earlier. */
export let spendingSince = (now: number = Date.now()): string => {
  let oldest = new Date(now - (DAYS - 1) * 86_400_000).toISOString().slice(
    0,
    10,
  )
  let month = new Date(now).toISOString().slice(0, 7) + '-01'
  return oldest < month ? oldest : month
}
export let gather = async (
  dir: Reads,
  shown: Shown,
): Promise<Figures> => {
  let homes = unique([
    ...eids(shown.spaces),
    ...(shown.apps ?? []).map(appSpace),
  ])
  let month = monthOf(new Date())
  let read = (q: Built) => dir.read(q)
  let [mine, seated, meta, worked, held, theirs] = await Promise.all([
    keyed<Row>(
      dir,
      eids(shown.people),
      (some) => line`.member.person=${some}&.fields=${TILES.seats}`,
    ),
    keyed<Row>(
      dir,
      homes,
      (some) => line`.member.space=${some}&.fields=${TILES.seats}`,
    ),
    dir.read(line`.space.store=${PLATFORM_SPACE}&.fields=${TILES.spaces}`),
    // Spend in a space the person never sat in counts under their work too.
    keyed<Row>(
      dir,
      eids(shown.people),
      (some) =>
        line`.work_spend.person=${some}&.work_spend.last>=${spendingSince()}&.fields=work_spend`,
    ),
    unmeasured(
      read,
      month,
      'space',
      unique([...homes, ...shown.named?.spaces ?? []]),
    ),
    unmeasured(read, month, 'person', eids(shown.people)),
  ])
  let work = workOf(worked)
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
    keyed<Row>(
      dir,
      named,
      (some) => line`.entity.eid=${some}&.space&.fields=${TILES.spaces}`,
    ),
    // A space a page draws none of, only counts its people and apps by.
    keyed<Row>(
      dir,
      missing(spaces, sat).filter((eid) => !named.includes(eid)),
      (some) => line`.entity.eid=${some}&.space&.fields=${SUMMED}`,
    ),
    keyed<Row>(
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
let OF: Record<List, 'people' | 'spaces' | 'apps'> = {
  people: 'people',
  spaces: 'spaces',
  apps: 'apps',
}
let anded = (...parts: (Built | null | false)[]) =>
  joined(parts.filter((p): p is Built => !!p), '&')
let where = (key: List, tests: boolean) =>
  anded(
    KIND[key],
    !tests && line`!test`,
  )
/** The `limit` most recently active spaces, each read with `fields`. */
export let activeSpaces = (
  dir: Pick<Reads, 'read'>,
  tests: boolean,
  limit: number,
  fields: string[],
): Promise<Row[]> =>
  dir.read(anded(
    tests
      ? line`.directory_order.kind=space`
      : line`.directory_order.visible_kind=space`,
    line`.order=-directory_order.at`,
    line`.limit=${limit}&.fields=${fields}`,
  )) as Promise<Row[]>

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

/** The orders each list offers, the one it opens in first. */
export let ORDERS: Record<List, Order[]> = {
  people: [
    { key: 'newest', label: 'Newest', by: '-created.at' },
    { key: 'name', label: 'Name', by: 'doc.title' },
    { key: 'active', label: 'Recently active', by: '-directory_order.at' },
  ],
  spaces: [
    { key: 'newest', label: 'Newest', by: '-created.at' },
    { key: 'name', label: 'Name', by: 'space.slug' },
    { key: 'active', label: 'Recently active', by: '-directory_order.at' },
    { key: 'apps', label: 'Most apps', by: '-holds.apps' },
  ],
  apps: [
    { key: 'newest', label: 'Newest', by: '-created.at' },
    { key: 'name', label: 'Name', by: 'doc.title' },
    { key: 'active', label: 'Recently active', by: '-directory_order.at' },
    { key: 'used', label: 'Most used', by: '-meter.visits' },
  ],
}
/** What a list's conditions call the components and properties they name. */
export let CALLED: Names = {
  'app.access': 'Access',
  changed: 'Data changed',
  comp: 'Comped',
  created: 'Made',
  directory_order: 'Active',
  email: 'Email',
  errored: 'Last error',
  gallery: 'In the gallery',
  'gallery.listed_at': 'Listed in the gallery',
  'holds.apps': 'Apps',
  installed: 'Installed from another app',
  last_deploy: 'Deployed',
  meter: '',
  'meter.visits': 'Visits',
  newcomer: 'Visitor',
  phone: 'Phone',
  'plan.tier': 'Plan',
  plan_trial: 'On a trial',
  'plan_trial.at': 'Trial started',
  signed_in: 'Signed in',
  'signed_in.via': 'Signed in by',
  started: 'Given the starter',
  trashed: 'In the trash',
  'trashed.at': 'Put in the trash',
  visitor_build: 'Built by a visitor',
}
// What a list's conditions are suggested from.
let SUGGESTS: Record<List, string[]> = {
  people: [
    'created.at',
    'directory_order.at',
    'signed_in.via',
    'email.address',
    'phone.number',
    'started.space',
    'newcomer.at',
    'trashed.at',
  ],
  spaces: [
    'plan.tier',
    'created.at',
    'directory_order.at',
    'holds.apps',
    'comp.tier',
    'plan_trial.at',
    'visitor_build.at',
    'trashed.at',
  ],
  apps: [
    'app.access',
    'created.at',
    'directory_order.at',
    'published.at',
    'gallery.listed_at',
    'installed.of',
    'meter.visits',
    'last_deploy.at',
    'changed.at',
    'errored.at',
    'trashed.at',
  ],
}
let SUGGESTING = 1000
let listedAs = (key: List, tests: boolean) => {
  let kind = { people: 'person', spaces: 'space', apps: 'app' }[key]
  return tests
    ? line`.directory_order.kind=${kind}`
    : line`.directory_order.visible_kind=${kind}`
}
/** The rows a list's filter reads its suggestions from: the newest of the
 * list, each with only what a condition can name. */
export let suggesting = (
  dir: Pick<Reads, 'read'>,
  key: List,
  tests: boolean,
): Promise<Bundle[]> =>
  dir.read(anded(
    listedAs(key, tests),
    line`.order=-created.at&.limit=${SUGGESTING}&.fields=${SUGGESTS[key]}`,
  ))

// Who invited whom, and the spaces the box opened newcomers, the test
// accounts' left out.
let INVITED = (tests: boolean) =>
  tests
    ? line`.referral&!badge_referral`
    : line`.referral&!badge_referral&!test`
let BUILT = (tests: boolean) =>
  anded(
    line`.space&.visitor_build`,
    !tests && line`!test`,
  )

/** How many each link down the side says: each list, the invites and the
 * visitors' builds, counted where they are kept. */
export type Counts = Record<List | 'invites' | 'builds', number>
export let countsOf = async (
  dir: Reads,
  tests: boolean,
): Promise<Counts> => {
  let [people, spaces, apps, invites, builds] = await Promise.all(
    [
      where('people', tests),
      where('spaces', tests),
      where('apps', tests),
      INVITED(tests),
      BUILT(tests),
    ].map((q) => dir.count(q)),
  )
  return { people, spaces, apps, invites, builds }
}

/** One page of a list: its rows in order, how many more a search finds among
 * test accounts, and the row the next page starts after. */
export type Page = { rows: Row[]; hidden: number; next: string | null }
let pageOf = async (
  dir: Reads,
  key: List,
  tests: boolean,
  { q = '', sort }: Refined,
  after: string,
): Promise<Page> => {
  let { conditions, words } = asked(q)
  let narrowed = [
    conditions.length > 0 &&
    stringify(and(...conditions.flatMap((c) => parse(c).clauses))),
    !!words && searched(key, words),
  ]
  let order = ORDERS[key].find((o) => o.key == sort) ?? ORDERS[key][0]
  let [rows, hidden] = await Promise.all([
    dir.read(anded(
      listedAs(key, tests),
      ...narrowed,
      line`.order[last]=${order.by}`,
      !!after && line`.after=${after}`,
      line`.limit=${PAGE + 1}&.fields=${TILES[OF[key]]}`,
    )) as Promise<Row[]>,
    tests ? 0 : dir.count(anded(KIND[key], line`.test`, ...narrowed)),
  ])
  return {
    rows: rows.slice(0, PAGE),
    hidden,
    next: rows.length > PAGE ? rows[PAGE - 1].entity.eid : null,
  }
}

let latest = (...at: (string | null | undefined)[]) =>
  at.filter((a): a is string => !!a).sort().at(-1) ?? null
export let sum = (ns: number[]): number => ns.reduce((a, b) => a + b, 0)
// The dollars of the days of `month` (YYYY-MM) a day map holds.
let inMonth = (byDay: ByDay | undefined, month: string) =>
  sum(
    Object.entries(byDay ?? {}).filter(([d]) => d.startsWith(month))
      .map(([, n]) => n),
  )
export let group = (
  rows: Row[],
  key: (r: Row) => string,
): Map<string, Row[]> => {
  let out = new Map<string, Row[]>()
  for (let r of rows) out.set(key(r), [...out.get(key(r)) ?? [], r])
  return out
}
export let seatSpace = (r: Row): string => idOf(r.member!.space)
export let seatPerson = (r: Row): string => idOf(r.member!.person)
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
 * space (@yaks/billing/meter `byPerson`), the storage and apps of the spaces
 * they own, and the latest of their last use (a tool call, a page view), last
 * sign-in and their spaces' latest use.
 * A person is a test when they are nobody's (@yaks/platform/bots `testIs`): a test
 * account, or a newcomer an agent's check opened. A space is a test space when
 * everyone seated in it is a test, and its apps are test apps.
 */
export let uses = (c: Figures, now: Date = new Date()): Map<string, Uses> => {
  let month = monthOf(now)
  let spaces = new Map(
    c.spaces.map((r) => [r.entity.eid, { ...meteredOf(r), eid: r.entity.eid }]),
  )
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
  let { people } = byPerson(c.work ?? [])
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

/** What the page at `rest`, the path past the admin’s, draws: a list's page
 * of rows, the invites and those given the starter, the visitors' builds,
 * or a row read whole and the rows its page lists, each read by key. */
export type At = { shown: Shown; found?: Page; row?: Row }
export let shownAt = async (
  dir: Reads,
  rest: string,
  tests: boolean,
  refined: Refined,
  after: string,
): Promise<At> => {
  if (isList(rest)) {
    let found = await pageOf(dir, rest, tests, refined, after)
    return { shown: { [OF[rest]]: found.rows }, found }
  }
  let [head, part] = rest.split('/')
  let read = (q: Built) => dir.read(q) as Promise<Row[]>
  let seated = (some: string[]) =>
    line`.member.space=${some}&.fields=${TILES.seats}`
  if (head == 'invites') {
    let [referrals, people] = await Promise.all([
      read(line`${sub(INVITED(tests))}&.fields=${TILES.referrals}`),
      read(anded(
        line`.person&.started`,
        !tests && line`!test`,
        line`.fields=${TILES.people}`,
      )),
    ])
    return { shown: { referrals, people, named: namedBy(referrals, people) } }
  }
  if (head == 'builds') {
    return {
      shown: {
        spaces: await read(
          anded(BUILT(tests), line`.fields=${TILES.spaces}`),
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
      keyed<Row>(
        dir,
        seats.map(seatSpace),
        (some) => line`.entity.eid=${some}&.space&.fields=${TILES.spaces}`,
      ),
      keyed<Row>(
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
    let people = await keyed<Row>(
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
