// The platform admin's directory (admin.ts): what each row uses, counted over
// the whole directory, and the door that draws it for the admin alone.
import { STEPS } from '@yaks/visits/funnel'
import { type Row } from '@yaks/platform/directory-row'
import { type Census, gather, TILES, uses } from '@yaks/admin/census'
import { ownedBy } from '../../packages/directory/testing.ts'
import { test } from '@yaks/testing'
import { searchLists } from '@yaks/ux/search'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { factsOf, OUTREACH } from './outreach.ts'
import { parseHTML } from 'linkedom'
import { answer } from './admin.ts'
import { line } from '@yaks/query'
import {
  type Directory,
  directory,
  directoryOf,
  fetch as directoryFetch,
  META,
} from './directory.ts'
import type { Meter } from '@yaks/billing/meter'
import { STARTER } from '@yaks/platform/plans'
import { analytics } from '../../packages/cloudflare/testing.ts'
import { platform } from './testing.ts'
import type { Env } from './env.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'
import { drawn } from './render/mod.ts'
import { referralEid } from '@yaks/member/referral'
import { CALL_MODELS } from '@yaks/speech/choices'

let SECRET = 'secret'
let EMPTY: Census = {
  people: [],
  spaces: [],
  apps: [],
  seats: [],
  referrals: [],
  agents: [],
}
// Sessions as the sign-in mints them, made once.
let SIGNED_IN = Object.fromEntries(
  await Promise.all(['ann', 'root'].map(async (person) => [
    person,
    `${COOKIE}=${await sign({ person, space: null, exp: 4e9 }, SECRET)}`,
  ])),
)
let value = (node: Element) =>
  node.querySelector('time')?.getAttribute('datetime') ?? node.textContent
let figures = (node: ParentNode) =>
  Object.fromEntries([...node.querySelectorAll('dt')].map((label) => [
    label.textContent,
    value(label.nextElementSibling!),
  ]))
let NOW = new Date('2026-10-14T12:00:00Z')
let meter = (m: Partial<Meter>) => ({ month: '2026-10', ...m })
let census = (): Census => ({
  people: [
    { entity: { eid: 'ann' }, person: {}, email: { address: 'ann@x.com' } },
    {
      entity: { eid: 'bot' },
      person: {},
      email: { address: 'probe@bot.yak.sh' },
      used: { at: '2026-10-13T00:00:00Z' },
      signed_in: { at: '2026-10-14T09:00:00Z' },
    },
  ],
  // Each keeps what its apps sum to, as the sweep (`meter`) and the directory
  // index (`holds`, `directory_order`) write it.
  spaces: [
    {
      entity: { eid: 'home' },
      space: { slug: 'ann', store: 'ann' },
      meter: meter({ models: 0.25, realtime: 0.25, bytes: 100, files: 20 }),
      holds: { apps: 1 },
      directory_order: {
        kind: 'space',
        visible_kind: 'space',
        at: '2026-10-12T00:00:00Z',
      },
    },
    {
      entity: { eid: 'shop' },
      space: { slug: 'shop', store: 'shop' },
      plan: { tier: 'plus' },
      meter: meter({ models: 1, bytes: 997, files: 3 }),
      holds: { apps: 1 },
      directory_order: {
        kind: 'space',
        visible_kind: 'space',
        at: '2026-10-14T10:00:00Z',
      },
    },
    {
      entity: { eid: 'lab' },
      space: { slug: 'lab', store: 'lab' },
      holds: { apps: 1 },
      directory_order: { kind: 'space', at: null },
    },
  ],
  // Each wears its access mode, as every stored app does: a row without one
  // is reported as a failure (directory.ts `unsaid`).
  apps: [
    {
      entity: { eid: 'a1' },
      app: { slug: 'notes', space: 'home', version: 2, access: 'private' },
      meter: meter({ requests: 40, bytes: 100, visits: 7 }),
      used: { at: '2026-10-12T00:00:00Z' },
      changed: { at: '2026-10-11T00:00:00Z' },
      errored: { at: '2026-10-10T00:00:00Z' },
      last_deploy: { at: '2026-10-09T00:00:00Z', by: 'bot' },
    },
    {
      entity: { eid: 'a2' },
      app: { slug: 'cart', space: 'shop', version: 1, access: 'public' },
      meter: { month: '2026-09', requests: 9, bytes: 990 },
      used: { at: '2026-10-14T10:00:00Z' },
    },
    {
      entity: { eid: 'a3' },
      app: { slug: 'old', space: 'shop', version: 1, access: 'private' },
      meter: { bytes: 7, files: 3 },
      trashed: { at: '2026-10-01T00:00:00Z' },
    },
    {
      entity: { eid: 'a4' },
      app: { slug: 'try', space: 'lab', version: 1, access: 'open' },
    },
  ],
  seats: [
    {
      entity: { eid: 's1' },
      member: { space: 'home', person: 'ann', role: 'owner' },
    },
    {
      entity: { eid: 's2' },
      member: { space: 'shop', person: 'ann', role: 'owner' },
    },
    {
      entity: { eid: 's3' },
      member: { space: 'lab', person: 'bot', role: 'owner' },
    },
    {
      entity: { eid: 's4' },
      member: { space: 'shop', person: 'bot', role: 'viewer' },
    },
  ],
} as Census)

test("a person totals the storage and apps of the spaces they own, but not what others' work spent there", () => {
  let u = uses(census(), NOW)
  assertEquals(u.get('ann'), {
    spend: { spent: 0, held: 0, estimated: 0 },
    storage: 1120,
    apps: 2,
    active: '2026-10-14T10:00:00Z',
    test: false,
  })
  assertEquals(u.get('bot')?.active, '2026-10-14T09:00:00Z')
  assertEquals(u.get('bot')?.test, true)
})

test('a space counts its live apps and its latest use; an app its month', () => {
  let u = uses(census(), NOW)
  assertEquals(u.get('shop'), {
    spend: { spent: 1, held: 0, estimated: 0 },
    storage: 1000,
    apps: 1,
    active: '2026-10-14T10:00:00Z',
    test: false,
  })
  assertEquals(u.get('a1')?.requests, 40)
  assertEquals(u.get('a2')?.requests, 0, 'last month is not this month')
  // What a space holds is its apps' data and its files, an app in the trash
  // included, and holding is no month's figure.
  assertEquals(
    ['a1', 'a2', 'a3'].map((a) => u.get(a)?.storage),
    [100, 990, 10],
  )
  assertEquals([u.get('lab')?.test, u.get('a4')?.test], [true, true])
})

test('an app says when it was deployed, changed and broke, and who owns it', () => {
  let u = uses(census(), NOW)
  let a1 = u.get('a1')!
  assertEquals(
    [a1.deployed, a1.changed, a1.errored, a1.visits, a1.owners],
    [
      { at: '2026-10-09T00:00:00Z', by: 'bot' },
      '2026-10-11T00:00:00Z',
      '2026-10-10T00:00:00Z',
      7,
      ['ann'],
    ],
  )
  let a2 = u.get('a2')!
  assertEquals(
    [a2.deployed, a2.changed, a2.errored, a2.visits],
    [null, null, null, null],
  )
  let c = census()
  let row = drawn(c.apps[0], 'Directory.List.Tile', { uses: a1, space: 'ann' })
  let { document } = parseHTML(row)
  assertEquals(
    document.querySelector('.Rows_Meta')?.textContent,
    'ann/notes · ann',
  )
  let facts = figures(document)
  assertEquals(
    [
      'Deployed',
      'Data changed',
      'Last error',
      'Requests this month',
      'Visits, 30 days',
    ]
      .map((key) => facts[key]),
    [
      '2026-10-09T00:00:00Z',
      '2026-10-11T00:00:00Z',
      '2026-10-10T00:00:00Z',
      '40',
      '7',
    ],
  )
  assertStringIncludes(
    drawn(c.apps[1], 'Directory.List.Tile', { uses: a2, space: 'shop' }),
    'not counted yet',
  )
})

test("an app's row says whether it is published and in the gallery", () => {
  let marks = (parts: Record<string, unknown>) => {
    let row = drawn({ ...census().apps[0], ...parts }, 'Directory.List.Tile', {
      space: 'ann',
    })
    return ['not published', '>published', 'in the gallery'].filter((said) =>
      row.includes(said)
    )
  }
  let published = { name: 'notes', version: 2 }
  let listed = { asked_at: NOW, listed_at: NOW }
  assertEquals(marks({}), ['not published'])
  assertEquals(marks({ published }), ['>published'])
  assertEquals(marks({ published, gallery: { asked_at: NOW } }), ['>published'])
  assertEquals(marks({ published, gallery: listed }), [
    '>published',
    'in the gallery',
  ])
  assertEquals(marks({ gallery: listed }), ['not published'])
})

// The directory every page here reads: the rows the cases draw, written as
// the directory keeps them, and the platform's admin seated in its own space.
let world = platform('admin pages', { SESSION_SECRET: SECRET })
let env = world.env
let dir = directoryOf(env.STORE)
// The directory's words, and its renderers' queries compiled against them,
// are made once an isolate, by the first page to draw a row: made here, so
// a case times its own page.
drawn(census().people[0], 'Directory.List.Tile')
// What the router hands the admin's door for `path`, signed in as `person`.
let asking = (path: string, person?: string) =>
  [
    new Request(`https://yaks.app${path}`, {
      headers: person ? { cookie: SIGNED_IN[person] } : {},
    }),
    env,
    path.split('?')[0],
    dir,
  ] as const
test("the directory's own test and activity agree with what each row's figures say", async () => {
  let u = uses(await dir.census(TILES))
  let read = await dir.read(
    line`.person|.space&.fields=person.test,person.active,space.test,space.active`,
  ) as Row[]
  assertEquals(read.length > 10, true)
  for (let r of read) {
    let said = (r.person ?? r.space) as { test?: boolean; active?: string }
    let figures = u.get(r.entity.eid)!
    assertEquals(
      [!!said.test, said.active ?? null],
      [figures.test, figures.active],
      r.entity.eid,
    )
  }
})

test("a person's figures count their work in a space they don't own", async () => {
  await dir.stamp({
    entities: [{
      entity: { eid: 'eves-work' },
      space: { slug: 'eves-work' },
      spend: { models: 0.25, person: 'eve' },
    }],
  })
  let [eve] = inviting.people.filter((r) => r.entity.eid == 'eve')
  assertEquals(uses(await gather(dir, { people: [eve] })).get('eve')?.spend, {
    spent: 0.25,
    held: 0,
    estimated: 0,
  })
})

test('a page counts a space by its own row, reading none of its apps', async () => {
  let rows = await dir.read(
    line`.space&.holds.apps>0&.fields=${TILES.spaces}`,
  ) as Row[]
  assertEquals(rows.length > 0, true)
  let figures = await gather(dir, { spaces: rows })
  assertEquals(figures.apps, [])
  let u = uses(figures)
  for (let r of rows) {
    let live = await dir.read(
      line`.app.space=${r.entity.eid}&!trashed&.fields=app.space`,
    )
    assertEquals(u.get(r.entity.eid)?.apps, live.length, r.entity.eid)
  }
})

test('a page names who last put each app it shows live', async () => {
  let [a1] = census().apps
  let { people } = await gather(dir, { apps: [a1] })
  assertEquals(people.some((r) => r.entity.eid == 'bot'), true)
})

test('the outreach facts read each space by its Operator, and its apps, from the census', async () => {
  await using p = platform('census outreach')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, 'outreach-owner', 'outreach-facts')
  await dir.apply({
    entities: [
      { entity: { eid: space.eid }, operator: { name: 'Mabel' } },
      {
        entity: { eid: 'outreach-app' },
        app: {
          slug: 'notes',
          space: space.eid,
          store: 'outreach-facts/notes',
          access: 'private',
        },
        doc: { title: 'Notes' },
      },
    ],
  })
  let facts = factsOf(await dir.census(OUTREACH), new Date())
    .filter((f) => f.slug == 'outreach-facts')
  assertEquals(
    facts.map((f) => [f.operator, f.apps.map((a) => [a.slug, a.title])]),
    [['Mabel', [['notes', 'Notes']]]],
  )
})

test("a row's figures carry their days, and a person's are their own work's, in any space", () => {
  let c: Census = {
    ...EMPTY,
    people: [{
      entity: { eid: 'ann' },
      person: {},
      email: { address: 'ann@x.com' },
    }],
    spaces: [
      {
        entity: { eid: 's' },
        space: { slug: 'ann' },
        trend: {
          spend: { '2026-10-14': 0.5 },
          requests: { '2026-10-13': 7 },
        },
      },
      {
        entity: { eid: 't' },
        space: { slug: 'two' },
        trend: {
          spend: { '2026-10-14': 0.25 },
        },
      },
      {
        entity: { eid: 'u' },
        space: { slug: 'bob' },
        trend: {
          spend: { '2026-10-14': 1 },
        },
      },
    ],
    apps: [{
      entity: { eid: 'a' },
      app: { slug: 'one', space: 's' },
      trend: { requests: { '2026-10-14': 3 } },
    }],
    seats: ['s', 't'].map((space) => ({
      entity: { eid: `seat-${space}` },
      member: { person: 'ann', space, role: 'owner' },
    })),
  } as unknown as Census
  let work = Object.entries({ s: 0.125, t: 0.25, u: 0.5 }).map(
    ([space, amount]) => ({
      space,
      person: 'ann',
      days: { '2026-10-14': amount },
      last: '2026-10-14',
    }),
  )
  let all = uses({ ...c, work }, NOW)
  // Her work in the spaces she owns and in one she doesn't; what nobody's
  // work spent in her own is not hers.
  assertEquals(all.get('ann')?.spending?.values.at(-1), 0.875)
  assertEquals(all.get('ann')?.spend?.spent, 0.875)
  assertEquals(all.get('s')?.requesting?.values.at(-2), 7)
  let row = drawn(c.apps[0], 'Directory.List.Tile', {
    uses: all.get('a'),
    base: '/admin',
  })
  assertStringIncludes(row, 'data-chart="line"')
  assertStringIncludes(row, 'data-noun="request"')
  // A quiet row draws its number alone.
  let quiet = drawn(c.apps[0], 'Directory.List.Tile', {
    uses: { requests: 0 },
    base: '/admin',
  })
  assertEquals(quiet.includes('data-chart'), false)
})

// A directory that fails every read: a page that asks it fails.
let unread = new Proxy({}, {
  get: () => () => Promise.reject(new Error('the directory was read')),
}) as Directory

test('a look ahead at an admin page reads nothing and holds nothing', async () => {
  let ahead = async (path: string, headers: Record<string, string>) => {
    let req = new Request(`https://yaks.app${path}`, {
      headers: { cookie: SIGNED_IN.root, ...headers },
    })
    let page = (await answer(req, env, path, unread))!
    return [page.status, page.headers.get('content-type')]
  }
  for (let path of ['/admin/apps', '/admin/apps/some-app', '/admin']) {
    assertEquals(await ahead(path, { purpose: 'prefetch' }), [204, null])
    assertEquals(await ahead(path, { 'sec-purpose': 'prefetch' }), [204, null])
  }
})

test("the admin's funnel shows each step's count", async () => {
  let sql = analytics((q) =>
    q.includes('GROUP BY step')
      ? [{ step: 'home', n: 40 }, { step: 'home_loaded', n: 12 }]
      : []
  )
  try {
    let on = { ...env, CF_ANALYTICS_TOKEN: 't', CF_ACCOUNT: 'a' } as Env
    let [req, , path] = asking('/admin/funnel?days=1', 'root')
    let page = (await answer(req, on, path, dir))!
    assertEquals(page.status, 200)
    let { document } = parseHTML(await page.text())
    let shown = figures(document)
    assertEquals(shown['Home page requests naming a browser'], '40')
    assertEquals(
      shown[STEPS.find((s) => s.name == 'home_loaded')!.say],
      '12 · 30% of home page requests naming a browser',
    )
    // A day back, in the seconds the SQL API's toDateTime takes: the
    // window's start, not the miscounted steps' own seconds
    // (@yaks/visits/funnel-read).
    let at = Number(/>= ?toDateTime\((\d+)\)/.exec(sql.asked[0])![1]) * 1000
    assertEquals(Math.round((Date.now() - at) / 86_400_000), 1)
  } finally {
    sql.done()
  }
})

// Jeff invited Ana, who built and gave his space a month, Bo, who signed up
// by text and hasn't built, and a probe account. Dee pays through Stripe, so
// Eve's first app moved her charge. Jeff and Bo were each given the starter.
let on = (day: string) => `2026-10-${day}T12:00:00.000Z`
let someone = (eid: string, name: string, more: Partial<Row> = {}): Row => ({
  entity: { eid },
  person: {},
  doc: { title: name },
  email: { address: `${eid}@x.com` },
  ...more,
})
let invite = (
  inviter: string,
  invitee: string,
  day: string,
  rewarded?: NonNullable<Row['rewarded']>,
): Row => ({
  entity: { eid: referralEid(invitee) },
  referral: { inviter, invitee },
  created: { at: on(day) },
  ...rewarded ? { rewarded } : {},
})
// Each holds the starter, as a person's first space is given it (directory.ts
// `mint`).
let made = (eid: string, slug: string, day?: string): Row => ({
  entity: { eid },
  space: { slug },
  starter: { dollars: STARTER },
  ...day ? { created: { at: on(day) } } : {},
})
let inviting = {
  ...EMPTY,
  people: [
    someone('jeff', 'Jeff', { started: { space: 'jhome' } }),
    someone('ana', 'Ana'),
    someone('bo', 'Bo', {
      email: undefined,
      phone: { number: '+12695550177' },
      started: { space: 'bhome' },
    }),
    someone('probe', 'Probe', { email: { address: 'probe@bot.yak.sh' } }),
    someone('dee', 'Dee'),
    someone('eve', 'Eve'),
  ],
  spaces: [made('jhome', 'jeff', '01'), made('bhome', 'bo', '03'), {
    ...made('dhome', 'dee'),
    plan: { tier: 'plus' },
  }],
  referrals: [
    invite('jeff', 'ana', '02', {
      at: on('05'),
      space: 'jhome',
      until: '2026-11-05T12:00:00.000Z',
    }),
    invite('jeff', 'bo', '03'),
    invite('jeff', 'probe', '04'),
    invite('dee', 'eve', '06', {
      at: on('07'),
      space: 'dhome',
      until: '2026-12-01T12:00:00.000Z',
      subscription: 'sub_dee',
    }),
  ],
} as Census
let kernel = {
  'x-yak-person': 'root',
  'x-yak-role': 'owner',
  'x-yak-kernel': '1',
}
await dir.stamp({
  entities: [
    { entity: { eid: 'root' }, person: {}, doc: { title: 'Root' } },
    ...census().people,
    ...census().spaces,
    ...census().apps,
    ...census().seats,
    ...inviting.people,
    ...inviting.spaces,
    ...inviting.referrals,
  ],
})
await dir.apply({
  entities: [{
    entity: { eid: 'root-seat' },
    member: {
      person: 'root',
      space: (await dir.space(META.space))!.eid,
      role: 'owner',
    },
  }],
}, kernel)
let admin = dir
// A page as the admin reads it: which side link is current, and each row
// under a heading, where it opens, its name, the line under it, its tags and
// its figures.
let page = async (path: string) => {
  let [req, , at] = asking(path, 'root')
  let { document } = parseHTML(
    await (await answer(req, env, at, admin))!.text(),
  )
  let tiles = (heading: string) => {
    let group = [...document.querySelectorAll('h2.Group')]
      .find((h) => h.textContent == heading)
    return [
      ...group?.nextElementSibling?.querySelectorAll('.Rows_Item') ?? [],
    ].map((row) => [
      row.querySelector('.Rows_Open')?.getAttribute('href'),
      row.querySelector('strong')?.textContent,
      row.querySelector('.Rows_Meta')?.textContent,
      ...[...row.querySelectorAll('.Rows_Status > *, .Directory_Uses dd')]
        .map(value),
    ])
  }
  return {
    document,
    current: document.querySelector('[aria-current="page"]')?.textContent,
    // On a phone, the top bar's Menu and the side it opens.
    menu: [
      document.querySelector('.Frame_Menu')?.getAttribute('href'),
      document.querySelector('#menu')?.getAttribute('aria-label'),
      document.querySelector('#menu .Sidebar_Close')?.getAttribute('href'),
    ],
    signedUp: tiles('Signed up through an invite'),
    starters: tiles('Given the starter'),
    invited: tiles('Invited'),
  }
}
let invites = await page('/admin/invites')
let jeffs = await page('/admin/jeff')

let filter = (doc: Document, value: string) => {
  searchLists(doc)
  let field = doc.querySelector<HTMLInputElement>(
    '.Frame_Bar input[type=search]',
  )!
  field.value = value
  field.dispatchEvent(new doc.defaultView!.Event('input', { bubbles: true }))
}

test('title bar search filters invite rows by inviter and restores them when cleared', () => {
  let doc = invites.document
  let visible = () =>
    [...doc.querySelectorAll(
      '.Desk_Content .Rows_Item:not([hidden]) .Rows_Name',
    )].map((name) => name.textContent)
  let all = visible()
  filter(doc, 'invited by Jeff')
  assertEquals(visible(), ['Bo', 'Ana'])
  filter(doc, '')
  assertEquals(visible(), all)
})

test('on a phone, Menu opens the admin side as it opens the dashboard side', () => {
  assertEquals(invites.menu, ['#menu', 'Directory', '#'])
})

test("the admin's Invites page says who invited whom, when, and the month each first app gave", () => {
  assertEquals(invites.current, 'Invites3')
  assertEquals(invites.signedUp, [
    [
      '/admin/eve',
      'Eve',
      'invited by Dee',
      'charge moved',
      on('06'),
      on('07'),
      'dee',
      '2026-12-01T12:00:00.000Z',
    ],
    ['/admin/bo', 'Bo', 'invited by Jeff', on('03'), 'not yet', '', ''],
    [
      '/admin/ana',
      'Ana',
      'invited by Jeff',
      on('02'),
      on('05'),
      'jeff',
      '2026-11-05T12:00:00.000Z',
    ],
  ])
})

test("the admin's Invites page says who was given the starter, when and to which space", () => {
  let starter = `$${STARTER.toFixed(2)}`
  assertEquals(invites.starters, [
    ['/admin/bo', 'Bo', '+12695550177', on('03'), 'bo', starter, '$0.00'],
    [
      '/admin/jeff',
      'Jeff',
      'jeff@x.com',
      on('01'),
      'jeff',
      starter,
      '$0.00',
    ],
  ])
})

test("an inviter's page lists whom they invited", () => {
  assertEquals(jeffs.invited.map(([, name]) => name), ['Bo', 'Ana'])
})

test('the Letters page lists each trial, and a trial its letters beside what each Operator was told', async () => {
  let trial = {
    entity: { eid: 't1' },
    outreach_trial: {
      changelog: 'I can text you now.\nMore.',
      provider: 'openai',
      model: 'm',
    },
    outreach_batch: { shared: 'I am the Operator.' },
    outreach_written: { at: on('08'), letters: 1, dollars: 0.01 },
    created: { at: on('08') },
  } as Row
  let letter = {
    entity: { eid: 'l1' },
    outreach_letter: {
      trial: 't1',
      space: 'jhome',
      stage: 'in use',
      brief: 'Apps: Roster',
    },
    doc: { title: 'Roster can be searched', body: 'Hi,\n\nI drafted it.' },
  } as Row
  let lettered = {
    ...admin,
    trials: () => Promise.resolve([trial]),
    letters: (t: string) => Promise.resolve(t == 't1' ? [letter] : []),
  } as Directory
  let read = async (path: string) => {
    let [req, , at] = asking(path, 'root')
    return parseHTML(await (await answer(req, env, at, lettered))!.text())
      .document
  }
  let list = await read('/admin/letters')
  assertEquals(
    list.querySelector('[aria-current="page"]')?.textContent,
    'Letters',
  )
  let open = list.querySelector('a[href="/admin/letters/t1"]')!
  assertStringIncludes(open.textContent!, 'I can text you now.')
  assertStringIncludes(open.closest('li')!.textContent!, '1 letter, $0.01')
  let trialPage = await read('/admin/letters/t1')
  let entry = trialPage.querySelector('article.Card')!
  assertEquals(entry.querySelector('h3')?.textContent, 'jeff')
  assertStringIncludes(entry.textContent!, 'in use')
  let one = trialPage.body.textContent!
  for (
    let said of [
      'openai m',
      'I am the Operator.',
      'Roster can be searched',
      'I drafted it.',
      'What its Operator was told',
      'Apps: Roster',
    ]
  ) {
    assertStringIncludes(one, said)
  }
})

test("an app's page and its space's say who visited, as the owner's Visits page does", async () => {
  // Its own app, so a module that ran before holds no answer.
  let eid = crypto.randomUUID()
  let today = new Date().toISOString().slice(0, 10)
  let notes: Row = {
    entity: { eid },
    app: { slug: 'notes', space: 'jhome', version: 1, access: 'public' },
    doc: { title: 'Notes' },
  }
  await dir.stamp({ entities: [notes] })
  let visited = admin
  let sql = analytics(() => [
    {
      app: eid,
      day: today,
      kind: 'person',
      views: 5,
      path: '/recipes',
      site: 'news.example',
      country: 'NZ',
    },
  ])
  try {
    let on = { ...env, CF_ANALYTICS_TOKEN: 't', CF_ACCOUNT: 'a' } as Env
    let report = async (at: string) => {
      let [req, , path] = asking(at, 'root')
      let { document } = parseHTML(
        await (await answer(req, on, path, visited))!.text(),
      )
      let block = document.querySelector(`.Report[data-key="${eid}"]`)
      return [
        block?.querySelector('.Card_Link')?.getAttribute('href'),
        block?.querySelector('.Report_Total')?.textContent,
        [...block?.querySelectorAll('.Report_Heading') ?? []]
          .map((h) => h.textContent),
        [...block?.querySelectorAll('.Report_Label') ?? []]
          .map((l) => l.textContent),
      ]
    }
    let said = [
      'https://jeff.yaks.app/notes/',
      '5 visits',
      ['Pages', 'Came from', 'Countries'],
      ['/recipes', 'news.example', 'NZ'],
    ]
    assertEquals(await report(`/admin/${eid}`), said)
    assertEquals(await report('/admin/jhome'), said)
  } finally {
    sql.done()
  }
})

test("the Visits page counts every space's and app's visits, people first and test spaces apart", async () => {
  let today = `${new Date().toISOString().slice(0, 10)} 00:00:00`
  // ann's space home holds notes (a1); the probe's test space lab holds try
  // (a4).
  let platform = admin
  // Seven pages a browser asked for, five of which ran; a crawler's two, a
  // verified bot's one; three a browser asked for before pages said they
  // ran; and a test space's, from then too.
  let kinds: [string, number][] = [
    ['person', 5],
    ['browser', 7],
    ['bot', 2],
    ['verified', 1],
    ['early', 3],
  ]
  let sql = analytics((q) =>
    q.includes('GROUP BY day, space, kind')
      ? [
        ...kinds.map(([kind, views]) => ({
          day: today,
          space: 'ann',
          kind,
          views,
        })),
        { day: today, space: 'lab', kind: 'early', views: 9 },
      ]
      : [
        { app: 'a4', kind: 'early', views: 9 },
        ...kinds.map(([kind, views]) => ({ app: 'a1', kind, views })),
      ]
  )
  try {
    let on = { ...env, CF_ANALYTICS_TOKEN: 't', CF_ACCOUNT: 'a' } as Env
    let read = async (at: string) => {
      let [req, , path] = asking(at, 'root')
      let page = (await answer(req, on, path, platform))!
      assertEquals(page.status, 200)
      let { document } = parseHTML(await page.text())
      let block = (id: string) => {
        let at = document.querySelector(`[aria-labelledby="visits-${id}"]`)
        return at && [
          at.querySelector('.Card_Title')?.textContent,
          at.querySelector('.Report_Total')?.textContent,
          [...at.querySelectorAll('.Report_Label a')]
            .map((a) => `${a.textContent} ${a.getAttribute('href')}`),
        ]
      }
      let bar = document.querySelector('.Frame_Bar')!
      filter(document, 'notes')
      assertEquals(
        [...document.querySelectorAll('.Report_Item:not([hidden]) a')]
          .map((a) => a.textContent),
        ['ann/notes'],
      )
      filter(document, '')
      let current = bar.querySelector('[aria-current]')?.textContent
      let tabs = [...bar.querySelectorAll('.Tabs_Tab')]
        .map((t) => `${t.textContent} ${t.getAttribute('href')}`)
      return { text: document.body.textContent!, block, tabs, current }
    }
    let people = await read('/admin/visits')
    // Two queries across the platform, whatever its size: no app is named.
    assertEquals(sql.asked.length, 2)
    assertEquals(sql.asked.some((q) => q.includes('index1 IN')), false)
    assertEquals(people.tabs, ['People ?', 'With bots ?bots'])
    assertEquals(people.current, 'People')
    assertEquals(people.block('people'), ['People', '5 visits', [
      'ann /admin/home',
      'ann/notes /admin/home',
    ]])
    assertEquals(
      ['bots', 'verified', 'unknown'].map(people.block),
      [null, null, null],
    )
    assertEquals(people.block('tests'), ['Test spaces', '9 visits', [
      'lab /admin/lab',
    ]])
    assertStringIncludes(people.text, 'counted just now')
    // The two pages a browser asked for that never ran are a bot's; those
    // from before pages said they ran are unknown.
    assertStringIncludes(
      people.text,
      '5 people, 4 likely bots, 1 verified bot, 3 unknown',
    )

    let all = await read('/admin/visits?bots')
    assertEquals(all.current, 'With bots')
    assertEquals(all.block('people'), ['Every visit', '13 visits', [
      'ann /admin/home',
      'ann/notes /admin/home',
    ]])
    assertEquals(all.block('bots')?.slice(0, 2), ['Likely bots', '4 visits'])
    assertEquals(all.block('verified')?.slice(0, 2), [
      'Verified bots',
      '1 visit',
    ])
    assertEquals(all.block('unknown')?.slice(0, 2), ['Unknown', '3 visits'])
  } finally {
    sql.done()
  }
})

test("the admin's Calls page picks how every Operator's calls are answered, saving in place to its own door", async () => {
  let [req, , at] = asking('/admin/calls', 'root')
  let html = await (await answer(req, env, at, admin))!.text()
  let { document } = parseHTML(html)
  let picked = (name: string) =>
    [...document.querySelectorAll(`[name=${name}]`)].map((r) => [
      r.getAttribute('value'),
      r.hasAttribute('checked'),
    ])
  assertEquals(
    document.querySelector('[aria-current="page"]')?.textContent,
    'Calls',
  )
  let form = document.querySelector('form')
  assertEquals(form?.getAttribute('action'), '/api/operator-calls')
  assertEquals(form?.getAttribute('data-save'), 'calls')
  assertStringIncludes(html, '_settings')
  assertEquals(picked('voice_model'), [
    [CALL_MODELS[0], true],
    [CALL_MODELS[1], false],
    [CALL_MODELS[2], false],
  ])
  assertEquals(picked('voice_backend'), [['operator', true]])
})
