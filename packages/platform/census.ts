// The directory's census: the rows a page of the platform's admin draws, each
// read by key, how many each list holds, and what each person, space and app
// uses, counted across the rows it depends on. Test accounts are left out as
// the directory works them out (./directory-derived.ts). It reads through
// whatever answers the directory's queries.
import { prepare } from '@yaks/fts/terms'
import type { Bundle } from '@yaks/graph'
import { type Built, joined, line, sub } from '@yaks/query'
import { type ByDay, series } from '@yaks/ui/chart'
import { isList, type List } from './admin-nav.ts'
import { testIs } from './bots.ts'
import { split, type Unmeasured, unmeasured } from './budget.ts'
import type { Row } from './directory-row.ts'
import type { Uses } from './directory-view.ts'
import { idOf } from './listing.ts'
import {
  budget,
  byPerson,
  meteredOf,
  monthOf,
  type WorkSpend,
} from './meter.ts'
import { PLATFORM_SPACE, platformSpace } from './names.ts'
import { personName, stampOf } from './stamps.ts'

/** How many days a row's charts of spending and requests cover. */
let DAYS = 30

/** What answers the directory's queries. */
export type Reads = {
  read: (q: Built) => Promise<Bundle[]>
  count: (q: Built) => Promise<number>
}

/** Each kind the admin's census reads, as rows. */
export type Census = Record<CensusKind, Row[]>
export type CensusKind =
  | 'people'
  | 'spaces'
  | 'apps'
  | 'seats'
  | 'referrals'
  | 'agents'
/** The `.fields` paths the census reads each kind with; a kind given none is
 * not read. */
export type CensusFields = Partial<Record<CensusKind, string[]>>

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
 * import { fieldsOf } from '@yaks/platform/census'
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
// How many eids one read names: a line carries them in its address.
let CHUNK = 100

let unique = (all: string[]) => [...new Set(all)]
/** The eids of these rows. */
export let eids = (rows: Row[] = []): string[] => rows.map((r) => r.entity.eid)
/** Each read of `keys`, a hundred keys to a read, and none for no keys. */
export let keyed = async (
  dir: Reads,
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
/** Rows by eid, the first of each kept: one a page read whole stays whole. */
export let byEid = (...all: Row[][]): Map<string, Row> => {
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
/** Whether the mover has indexed the whole directory. */
export let indexed = (dir: Pick<Reads, 'read'>): Promise<boolean> =>
  dir.read(line`.directory_indexed&.limit=1`).then((rows) => !!rows.length)

/** The work a space's own `trend` keeps by person: during the directory
 * mover those rows and the new index are disjoint. */
export let legacyWork = (rows: Row[], only?: Set<string>): WorkSpend[] =>
  rows.flatMap((r) =>
    Object.entries(r.trend?.people ?? {}).flatMap(([person, days]) =>
      !only || only.has(person)
        ? [{ space: r.entity.eid, person, days, last: '' }]
        : []
    )
  )

export let gather = async (
  dir: Reads,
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
/** The `limit` most recently active spaces, each read with `fields`. */
export let activeSpaces = (
  dir: Pick<Reads, 'read'>,
  tests: boolean,
  ready: boolean,
  limit: number,
  fields: string[],
): Promise<Row[]> =>
  dir.read(anded(
    ready
      ? (tests
        ? line`.directory_order.kind=space`
        : line`.directory_order.visible_kind=space`)
      : where('spaces', tests),
    ready ? line`.order=-directory_order.at` : ORDER.spaces,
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
export let countsOf = async (
  dir: Reads,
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
  dir: Reads,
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
export let appSpace = (r: Row): string => idOf(r.app!.space)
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
