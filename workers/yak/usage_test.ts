// Object ids keep usage with one deployment even when another deployment
// holds the same app handle. Both analytics datasets must make that join.
import { type Row } from '@yaks/platform/directory-row'
import { TILES } from '@yaks/admin/census'
import { test } from '@yaks/testing'
import {
  accountOf,
  daysOfAnswer,
  interval,
  read,
} from '@yaks/cloudflare/durable-usage'
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import type { ByDay } from '@yaks/ui/chart'
import type { App, Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import {
  budget,
  type Meter,
  monthOf,
  none,
  requestUnits,
  spent,
  topUp,
} from '@yaks/billing/meter'
import {
  BUDGET,
  ceilings,
  FILES,
  FREE,
  LETTERS,
  monthlyBudget,
  PLUS,
  type Spend,
  STARTER,
  SUBSCRIBED,
  type Tier,
  WARN,
} from '@yaks/platform/plans'
import { fileSizes, hourOf, measured } from '@yaks/billing/usage'
import { full, fullFiles } from './usage.ts'
import { sweep } from './usage-testing.ts'
import { holding } from '@yaks/billing/space-held'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import { kernelTime, preparedPlatform } from './testing.ts'
import { meta } from './speaks.ts'
import type { Vars } from './env.ts'
import type { Host } from '@yaks/platform/host'
import { counted, countedRealtime, countedSpend, weighed } from './meter.ts'
import { size } from '@yaks/fp'
import { count } from '@yaks/text/money'
import {
  appsFull,
  atCeiling,
  atStored,
  gauged,
  level,
  refusedSpend,
} from '@yaks/billing/standing'

let ANSWER = {
  data: {
    viewer: {
      accounts: [{
        durableObjectsInvocationsAdaptiveGroups: [
          {
            dimensions: { objectId: 'jeff/recipe-box' },
            sum: { requests: 93 },
          },
          {
            dimensions: { objectId: 'jeff/recipe-box', type: 'hibernation' },
            sum: { requests: 40 },
          },
          { dimensions: { objectId: 'yak/platform' }, sum: { requests: 2176 } },
          // Not an app of ours: nobody asks for it, and it costs nothing to
          // carry.
          {
            dimensions: { objectId: 'cf-singleton-container' },
            sum: { requests: 72 },
          },
        ],
        durableObjectsPeriodicGroups: [
          {
            dimensions: { objectId: 'jeff/recipe-box' },
            sum: {
              rowsRead: 48358,
              rowsWritten: 1632,
              inboundWebsocketMsgCount: 100,
            },
          },
          {
            dimensions: { objectId: 'yak/platform' },
            sum: { rowsRead: 872425, rowsWritten: 8741 },
          },
        ],
        accountInvocations: [{ sum: { requests: 2240 } }],
        accountWorkers: [{ sum: { requests: 30000, cpuTimeUs: 45_000_000 } }],
        hourInvocations: [
          { dimensions: { type: 'http' }, sum: { requests: 100 } },
          { dimensions: { type: 'hibernation' }, sum: { requests: 400 } },
          { dimensions: { type: 'jsrpc' }, sum: { requests: 3 } },
          { dimensions: { type: 'unknown' }, sum: { requests: 2 } },
        ],
        hourPeriodic: [{
          sum: {
            rowsRead: 12e6,
            rowsWritten: 4000,
            duration: 25,
            inboundWebsocketMsgCount: 600,
          },
        }],
        hourWorkers: [{ sum: { requests: 3000, cpuTimeUs: 5_000_000 } }],
        accountPeriodic: [{
          sum: {
            rowsRead: 920783,
            rowsWritten: 9500,
            duration: 125,
            inboundWebsocketMsgCount: 11,
          },
        }],
      }],
    },
  },
  errors: null,
}

test('meter queries distinguish the same handle in two deployments', async () => {
  let { env } = platform('meter-staging', {
    CF_ACCOUNT: 'account',
    CF_ANALYTICS_TOKEN: 'read-only',
    WORKER_NAME: 'yak-staging',
  })
  await env.BLOBS.put('ada/recipes/blobs/photo', new Uint8Array(17))
  let stores = env.STORE
  let asked: string[] = []
  env.STORE = {
    idFromName: (name) => `staging:${name}`,
    get: (id) => {
      asked.push(String(id))
      return stores.get(String(id).slice('staging:'.length))
    },
  }
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [
      {
        entity: { eid: '$space' },
        doc: { title: 'Ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Recipes' },
        app: { space: '$space', slug: 'recipes', store: 'ada/recipes' },
      },
    ],
  }, { 'x-yak-role': 'owner' })
  // What the app's own store told the directory after a write (graph.ts
  // `#weigh`): the sweep keeps it and adds the space's up from it.
  let recipes = (await dir.app((await dir.space('ada'))!, 'recipes'))!
  await weighed(env, recipes.eid, 4096)
  let was = globalThis.fetch
  globalThis.fetch = ((_to: string | Request, init?: RequestInit) => {
    // The visits, asked of the analytics SQL API beside the bill.
    if (String(init?.body).startsWith('SELECT')) {
      return Promise.resolve(
        Response.json({ data: [{ app: recipes.eid, views: 12 }] }),
      )
    }
    let { query } = JSON.parse(String(init?.body))
    assertEquals(query.match(/dimensions \{ objectId(?: type)? \}/g)?.length, 2)
    let values = (key: string) => [
      {
        dimensions: { objectId: 'production:ada/recipes' },
        sum: { [key]: 900 },
      },
      { dimensions: { objectId: 'staging:ada/recipes' }, sum: { [key]: 7 } },
    ]
    return Promise.resolve(Response.json({
      data: {
        viewer: {
          accounts: [{
            durableObjectsInvocationsAdaptiveGroups: [
              ...values('requests'),
              {
                dimensions: {
                  objectId: 'staging:ada/recipes',
                  type: 'hibernation',
                },
                sum: { requests: 20 },
              },
            ],
            durableObjectsPeriodicGroups: values('rowsRead').map((g) => ({
              ...g,
              sum: {
                ...g.sum,
                inboundWebsocketMsgCount:
                  g.dimensions.objectId.startsWith('staging:') ? 40 : 900,
              },
            })),
            accountInvocations: [{ sum: { requests: 7 } }],
            accountPeriodic: [{ sum: { rowsRead: 7, duration: 1 } }],
            hourInvocations: [],
            hourPeriodic: [],
            hourWorkers: [],
          }],
        },
      },
    }))
  }) as typeof fetch
  try {
    asked.length = 0
    let writes = async () =>
      (await meta(env).query('(.space | .app) ?created ?updated'))
        .map(({ entity, created, updated }) => ({
          eid: entity.eid,
          created,
          updated,
        }))
    let before = await writes()
    await sweep(env, new Date('2026-09-07T00:00:00Z'))
    assertEquals(await writes(), before)
    let space = (await dir.space('ada'))!
    let app = (await dir.app(space, 'recipes'))!
    assertEquals(app.meter?.requests, 27)
    assertEquals(app.meter?.ws_hibernated, 20)
    assertEquals(app.meter?.ws_messages, 60)
    assertEquals(requestUnits(app.meter!), 10)
    assertEquals(app.meter?.rows_read, 7)
    assertEquals(app.meter?.bytes, 4096)
    // Read the way the admin's tiles read it.
    let [tile] = await dir.read(
      line`.entity.eid=${recipes.eid}&.fields=${TILES.apps}`,
    )
    assertEquals((tile as Row).meter?.visits, 12)
    assertEquals(space.meter?.requests, 27)
    assertEquals(space.meter?.ws_hibernated, 20)
    assertEquals(space.meter?.ws_messages, 60)
    assertEquals(space.meter?.bytes, 4096)
    assertEquals(space.meter?.files, 17)
    // The reading asked the app's store nothing: only the directory's own.
    assertEquals(asked.filter((id) => id.includes('ada/')), [])
  } finally {
    globalThis.fetch = was
  }
})

test('an analytics answer reads as one row per store', () => {
  let by = read(ANSWER)
  assertEquals(by.get('jeff/recipe-box'), {
    requests: 133,
    ws_messages: 140,
    ws_hibernated: 40,
    rows_read: 48358,
    rows_written: 1632,
  })
  assertEquals(by.get('yak/platform')?.rows_written, 8741)
  // A store the datasets never named is not zero — it is absent, and the
  // sweep writes zeros for it from its own list of apps.
  assertEquals(by.get('jeff/nothing-yet'), undefined)
})

test('account usage includes the directory and active-socket messages', () => {
  let at = '2026-09-28T10:00:00.000Z'
  let month = '2026-09-05T00:00:00.000Z'
  assertEquals(accountOf(ANSWER, at, month), {
    month,
    at,
    requests: 2251,
    rows_read: 920783,
    rows_written: 9500,
    duration: 125,
    workers: 30000,
    cpu: 45000,
  })
})

test('the priced hour counts HTTP, RPC and unknown types once, and socket messages 20:1', () => {
  assertEquals(hourOf(ANSWER, new Date('2026-09-28T10:00:00Z')), {
    since: '2026-09-28T08:00:00.000Z',
    until: '2026-09-28T09:00:00.000Z',
    requests: 155,
    rows_read: 12e6,
    rows_written: 4000,
    duration: 25,
    workers: 3000,
    cpu: 5000,
  })
})

test('the priced hour is complete and has settled for at least ten minutes across a month boundary', () => {
  assertEquals(
    ['00:00:00', '00:09:59', '00:10:00'].map((time) =>
      interval(new Date(`2026-11-01T${time}Z`))
    ),
    [
      { since: '2026-10-31T22:00:00.000Z', until: '2026-10-31T23:00:00.000Z' },
      { since: '2026-10-31T22:00:00.000Z', until: '2026-10-31T23:00:00.000Z' },
      { since: '2026-10-31T23:00:00.000Z', until: '2026-11-01T00:00:00.000Z' },
    ],
  )
})

test('a missing hourly reading is not a quiet hour', () => {
  assertThrows(
    () => hourOf({ data: { viewer: { accounts: [{}] } } }, new Date()),
    Error,
    'hourly usage is absent',
  )
})

test('a store in one dataset and not the other still reads', () => {
  let by = read({
    data: {
      viewer: {
        accounts: [{
          durableObjectsInvocationsAdaptiveGroups: [
            { dimensions: { objectId: 'jeff/quiet' }, sum: { requests: 4 } },
          ],
          durableObjectsPeriodicGroups: [],
        }],
      },
    },
  })
  assertEquals(by.get('jeff/quiet'), {
    requests: 4,
    ws_messages: 0,
    ws_hibernated: 0,
    rows_read: 0,
    rows_written: 0,
  })
})

test('a token that may not read analytics is a throw, not a zero', () => {
  // The API answers 200 with `errors` for an unauthorized token; metering
  // everyone at zero would quietly say every space is idle.
  assertThrows(
    () => read({ data: null as never, errors: [{ message: 'unauthorized' }] }),
    Error,
    'unauthorized',
  )
})

// 2026-11-05T00:01Z: the meter's sweep asked Cloudflare's GraphQL and it
// answered 200 with `errors: [{ message: "Internal server error" }]`.
// Cloudflare failed on its own side, so the sweep is `Unavailable`, an outage
// the next run reads past (@yaks/effects `patient`); a token it refuses is ours.
test("a 200 whose errors are Cloudflare's own failure is Unavailable, a refusal an Error", async () => {
  let { env } = platform('meter-down', { CF_ANALYTICS_TOKEN: 'read-only' })
  let was = globalThis.fetch
  let got = []
  try {
    for (let message of ['Internal server error', 'not authorized']) {
      globalThis.fetch = () =>
        Promise.resolve(Response.json({ data: null, errors: [{ message }] }))
      got.push(await sweep(env).catch((e: Error) => [e.name, e.message]))
    }
  } finally {
    globalThis.fetch = was
  }
  assertEquals(got, [
    ['Unavailable', 'analytics: Internal server error'],
    ['Error', 'analytics: not authorized'],
  ])
})

test('bytes read as a person says them', () => {
  assertEquals(size(0), '0 B')
  assertEquals(size(999), '999 B')
  assertEquals(size(1536), '1.5 KB')
  assertEquals(size(252_706_816), '241 MB')
  assertEquals(size(1024 ** 3), '1 GB')
})

// The ceilings, at the seam every door reads (T-32758).
let NOW = new Date('2026-09-15T12:00:00Z')
let FREE_MONTH = monthlyBudget('free', monthOf(NOW))

// The directory reads the meter itself each hour on its kernel's clock. It
// stands at `NOW`, so no hour turning on the machine's clock adds a reading.
let platform = (secret: string, vars: Vars = {}) =>
  preparedPlatform(secret, {
    CLOCK: { ...kernelTime, now: () => NOW.getTime() },
    ...vars,
  })

let space = (meter: Partial<Meter> = {}, tier: Tier | null = null): Space => ({
  eid: 'e1',
  slug: 'jeff',
  store: 'jeff',
  title: 'Jeff',
  operator: 'Wren',
  tier,
  plan: null,
  seller: null,
  fee: 0,
  budget: null,
  // The month alone: a starter is its own test's.
  starter: 0,
  told: false,
  trashed: null,
  slugs: [],
  tunnel: null,
  meter: {
    month: '2026-09',
    requests: 0,
    rows_read: 0,
    rows_written: 0,
    bytes: 0,
    emails: 0,
    models: 0,
    realtime: 0,
    seconds: 0,
    at: NOW.toISOString(),
    ...meter,
  },
})

test('a space is near a ceiling at 80% and over it at 100%', () => {
  assertEquals(level(space(), 1, NOW), 'ok')
  assertEquals(level(space({ requests: 39_999 }), 1, NOW), 'ok')
  assertEquals(level(space({ requests: 40_000 }), 1, NOW), 'near')
  assertEquals(level(space({ requests: 50_000 }), 1, NOW), 'over')
  assertEquals(level(space({ ws_messages: 800_000 }), 1, NOW), 'near')
  assertEquals(level(space({ ws_messages: 1_000_000 }), 1, NOW), 'over')
  // Any of the four is enough, and the apps are counted, not metered.
  assertEquals(level(space(), 4, NOW), 'near')
  assertEquals(level(space(), 5, NOW), 'over')
  assertEquals(level(space({ emails: 81 }), 1, NOW), 'near')
  assertEquals(level(space({ bytes: FREE.bytes }), 1, NOW), 'over')
  // Paid spaces have their own ceilings.
  assertEquals(level(space({}, 'plus'), 9, NOW), 'ok')
  assertEquals(level(space({ emails: LETTERS.plus }, 'plus'), 9, NOW), 'over')
  // Last month's reading is not this month's usage.
  assertEquals(
    level(space({ month: '2026-08', requests: 60_000 }), 1, NOW),
    'ok',
  )
})

test('twenty WebSocket messages are one request unit', () => {
  assertEquals(requestUnits({ requests: 0, ws_messages: 40 }), 2)
  assertEquals(requestUnits({ requests: 3, ws_messages: 21 }), 5)
  assertEquals(requestUnits({ requests: 5, ws_hibernated: 2 }), 3)
})

// One more app, at app_new and app_install alike: five on the free plan, the
// trash counting none, and any number on Plus or comped.
test('a free space makes a sixth app nowhere, and a Plus or comped one makes more than fifty', () => {
  let apps = (kept: number, trashed = 0) => [
    ...Array.from({ length: kept }, () => ({ trashed: null })),
    ...Array.from({ length: trashed }, () => ({ trashed: NOW.toISOString() })),
  ]
  assertEquals(appsFull(space(), apps(4, 3)), null)
  assertStringIncludes(appsFull(space(), apps(5))!, 'which is 5 apps')
  assertEquals(appsFull(space({}, 'plus'), apps(53)), null)
  assertEquals(
    appsFull({ ...space(), slug: 'yourname', store: 'yourname' }, apps(53)),
    null,
  )
})

test('Plus ceilings are distinct and comped apps/data stay uncapped', () => {
  assertEquals(ceilings(null), FREE)
  assertEquals(ceilings('free'), FREE)
  assertEquals(ceilings('plus'), PLUS)
  assertEquals(PLUS, {
    apps: null,
    connections: null,
    domains: null,
    requests: 1_000_000,
    bytes: 10 * 1024 ** 3,
    files: 50 * 1024 ** 3,
  })
  assertEquals(LETTERS.plus, 2_500)
  for (let tier of [null, 'free', 'plus'] as const) {
    assertEquals(ceilings(tier, 'yourname'), null)
  }
  assertEquals(level(space({}, 'plus'), 10000, NOW), 'ok')
  assertEquals(level(space({ bytes: PLUS.bytes }, 'plus'), 1, NOW), 'over')
  let comped = {
    ...space({ bytes: PLUS.bytes * 2 }, 'plus'),
    slug: 'yourname',
    store: 'yourname',
  }
  assertEquals(level(comped, 10000, NOW), 'ok')
  let said = gauged(space({ bytes: PLUS.bytes }, 'plus'), 51, NOW)
  assertStringIncludes(said, '10 GB of 10 GB of app data')
  assertStringIncludes(said, 'at the limit for app data')
  // The Plus plan sets no ceiling on apps, so the line counts none.
  assert(!/ of [\d,]+ apps/.test(said), said)
  assertEquals(JSON.parse(JSON.stringify(PLUS)).apps, null)
  assertStringIncludes(
    refusal(space({}, 'plus'), 'bytes'),
    'the Plus plan, which is 10 GB',
  )
})

test('the month line counts only measured spend as used', () => {
  let none = { models: 0, realtime: 0, texts: 0 }
  let line = gauged(space({ models: 4 }, 'plus'), 1, NOW, {}, undefined, {
    held: { ...none, models: 2 },
    estimated: { ...none, models: 4 },
  })
  assertStringIncludes(
    line,
    "25% of jeff's model and voice budget used, 25% held by calls still " +
      "running, 50% estimated for calls nothing measured, which doesn't count",
  )
})

test("a space's month is one line, and names a ceiling only near or at it", () => {
  let line = gauged(
    space({
      requests: 39_000,
      bytes: 700 * 1024 ** 2,
      models: 5,
      realtime: 1,
    }),
    3,
    NOW,
  )
  for (
    let said of [
      // The hour those figures were read: the meter is an hourly rollup, and
      // a bare number reads as live (C-32869 item 6).
      '(as of 12:00 UTC)',
      '3 of 5 apps',
      '39,000 of 50,000 request units',
      '700 MB of 1 GB of app data',
      '0 of 100 emails',
      "30% of jeff's model and voice budget used (5% on voice)",
    ]
  ) assertStringIncludes(line, said)
  assert(!line.includes('limit') && !line.includes('\n'), line)
  let near = gauged(space({ requests: 41_000, emails: 100 }), 3, NOW)
  assertStringIncludes(near, 'at or near the limit for request units')
  assertStringIncludes(near, 'emails; plan settings: ')
  assertStringIncludes(near, 'https://yaks.app/manage/jeff/billing')
  assertStringIncludes(gauged(space(), 5, NOW), 'at the limit for apps;')
  // A comped space has no app ceiling to be near.
  assert(
    !gauged({ ...space(), slug: 'yourname', store: 'yourname' }, 50, NOW)
      .includes('limit'),
  )
  // Before the month's first sweep, what it reads is no reading at all.
  let early = gauged(space({ at: '', emails: 3 }), 1, NOW)
  assertStringIncludes(early, 'request units not read yet')
  assertStringIncludes(early, '3 of 100 emails')
  assert(!early.includes('of 50,000'), early)
})

// Every door's refusal: a stored ceiling's says what the space holds too.
let refusal = (
  s: Space,
  what: 'apps' | 'bytes' | 'files' | Spend,
  env: Host = {},
) =>
  what == 'bytes' || what == 'files'
    ? atStored(s, what, holding(s, []), env)
    : atCeiling(s, what, env)

// A refusal points at the page that describes the plans and never at anything
// that starts a purchase — the agent surface's policy line (C-33033 on
// D-32751), which is why the assertion is on both halves.
test('a refusal names the ceiling and where the plans are written', () => {
  for (let what of ['apps', 'bytes', 'emails'] as const) {
    let said = refusal(space(), what)
    assertStringIncludes(said, 'free plan')
    assertStringIncludes(said, 'https://yaks.app/manage/jeff/billing')
    assert(!/checkout|subscribe/i.test(said), said)
  }
  assertStringIncludes(atCeiling(space(), 'apps'), '5 apps')
  // The letters are the one refusal that is not the free tier's alone, and
  // the one that only stops the send (T-33688).
  assertStringIncludes(atCeiling(space(), 'emails'), '100 emails per month')
  assertStringIncludes(atCeiling(space(), 'emails'), 'still arrive')
  assertStringIncludes(
    atCeiling(space({}, 'plus'), 'emails'),
    '2,500 emails per month',
  )
  assert(
    !/checkout/i.test(gauged(space(), 5, NOW)),
    "the month's line names no purchase either",
  )
})

// The directory that count is written to, in memory, holding one space `jeff`
// with the meter given, and that space as the directory has it now.
let counting = async (meter?: Partial<Meter>, vars: Vars = {}) => {
  let { env } = platform('counting', vars)
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [{
      entity: { eid: '$space' },
      space: { slug: 'jeff', store: 'jeff' },
      ...(meter ? { meter } : {}),
    }],
  }, { 'x-yak-role': 'owner' })
  let held = async () => (await dir.space('jeff'))!
  // The figures named, as the directory's meter for the space holds them.
  let read = async (...names: (keyof Meter)[]) => {
    let m = (await held()).meter
    return Object.fromEntries(names.map((k) => [k, m?.[k]]))
  }
  return { env, dir, space: await held(), held, read }
}

test('standing reports compute usage and the share of the space budget', () => {
  let said = gauged(space({ seconds: 15, models: 4 }), 2, NOW)
  assertStringIncludes(said, '15 of 3,600 compute seconds')
  assertStringIncludes(said, "20% of jeff's model and voice budget used")
  let plus = gauged(
    space({ seconds: 30, models: 0.0012 }, 'plus'),
    9,
    NOW,
  )
  assertStringIncludes(plus, '30 of 36,000 compute seconds')
  assertStringIncludes(plus, "under 1% of jeff's model and voice budget used")
})

test('Plus byte writes use the 10 GB ceiling as the stores last told it; comped spaces bypass it', async () => {
  let { env } = platform('plus-bytes')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [
      { entity: { eid: '$space' }, space: { slug: 'jeff', store: 'jeff' } },
      {
        entity: { eid: '$app' },
        app: { space: '$space', slug: 'notes', store: 'jeff/notes' },
      },
    ],
  }, { 'x-yak-role': 'owner' })
  let jeff = (await dir.space('jeff'))!
  let notes = (await dir.app(jeff, 'notes'))!
  // The space as the last hourly reading left it, on the Plus plan.
  let plus = (bytes: number) => ({
    ...jeff,
    tier: 'plus' as Tier,
    meter: space({ bytes }).meter,
  })
  await weighed(env, notes.eid, PLUS.bytes)
  assertEquals(await full(env, plus(FREE.bytes), 1, NOW), '')
  assertEquals(await full(env, plus(PLUS.bytes), 0, NOW), '')
  assertStringIncludes(
    await full(env, plus(PLUS.bytes), 1, NOW),
    'the Plus plan, which is 10 GB',
  )
  // Near the ceiling, what the store told since the reading is what counts,
  // and the refusal says which app holds it.
  await weighed(env, notes.eid, PLUS.bytes + 1)
  let said = await full(env, plus(PLUS.bytes * 0.9), 0, NOW)
  assertStringIncludes(said, 'the Plus plan, which is 10 GB of app data')
  assertStringIncludes(said, 'holds 10 GB (notes 10 GB)')
  assertEquals(
    await full(
      env,
      { ...plus(PLUS.bytes), slug: 'yourname', store: 'yourname' },
      PLUS.bytes,
      NOW,
    ),
    '',
  )
})

test('R2 files use every page of the space prefix, not a sibling or shared pins', async () => {
  let { env } = platform('files-pages')
  let calls: (string | undefined)[] = []
  env.BLOBS.list = ({ prefix, cursor }) => {
    assertEquals(prefix, 'jeff/')
    calls.push(cursor)
    let objects = cursor
      ? [{ key: 'jeff/trashed/blobs/photo', size: 30, uploaded: NOW }]
      : [
        { key: 'jeff/a/index.html', size: 10, uploaded: NOW },
        { key: 'jeff/b/blobs/photo', size: 20, uploaded: NOW },
      ]
    return Promise.resolve({
      objects,
      truncated: !cursor,
      cursor: cursor ? undefined : 'next',
    })
  }
  let held = holding(space(), [], await fileSizes(env, space()))
  assertEquals(held.files, 60)
  assertEquals(
    [...held.apps].map(([slug, h]) => [slug, h.files]),
    [['a', 10], ['b', 20], ['trashed', 30]],
  )
  assertEquals(calls, [undefined, 'next'])
})

test('file ceilings use live R2 growth, allow duplicates and shrinking overwrites', async () => {
  let { env } = platform('files-full')
  for (let tier of ['free', 'plus'] as const) {
    let cap = FILES[tier]
    let extra = 0
    env.BLOBS.list = () =>
      Promise.resolve({
        objects: [{
          key: 'jeff/a/existing',
          size: cap - 3 + extra,
          uploaded: NOW,
        }],
        truncated: false,
      })
    let old = space({ files: cap * WARN, month: '2026-08' }, tier)
    assertEquals(
      await fullFiles(env, old, [{ key: 'jeff/b/new', bytes: 3 }]),
      '',
    )
    // The refusal says what the space holds and each app's share of it.
    let said = await fullFiles(env, old, [{ key: 'jeff/b/new', bytes: 4 }])
    assertStringIncludes(said, `${size(cap)} of photos and files`)
    assertStringIncludes(
      said,
      `holds ${size(cap - 3)} (a ${size(cap - 3)})`,
    )
    assertStringIncludes(
      await fullFiles(env, old, [
        { key: 'jeff/b/new', bytes: 2 },
        { key: 'jeff/a/another', bytes: 2 },
      ]),
      'photos and files',
    )
    extra = 10 // Over the allowance after a downgrade: growth stops, removal does not.
    assertEquals(
      await fullFiles(env, old, [{ key: 'jeff/a/existing', bytes: cap + 7 }]),
      '',
    )
    assertEquals(
      await fullFiles(env, old, [{ key: 'jeff/a/existing', bytes: 1 }]),
      '',
    )
    assertStringIncludes(
      await fullFiles(env, { ...old, slug: 'yourname', store: 'yourname' }, [{
        key: 'yourname/a/new',
        bytes: 1,
      }]),
      'photos and files',
    )
  }
})

test('an upload under the files warning line never waits on a busy bucket', async () => {
  let { env } = platform('files-busy')
  env.BLOBS.list = () => Promise.reject({ code: 10058 })
  for (let tier of ['free', 'plus'] as const) {
    let under = space({ files: FILES[tier] * WARN - 4 }, tier)
    assertEquals(
      await fullFiles(env, under, [{ key: 'jeff/b/new', bytes: 3 }]),
      '',
    )
  }
})

test("a space's hour run twice charges its files once, and the next hour again", async () => {
  let { env, dir } = platform('hour-twice')
  let GB = 1024 ** 3
  env.BLOBS.list = (({ prefix }: { prefix: string }) =>
    Promise.resolve({
      objects: prefix == 'jeff/'
        ? [{ key: 'jeff/a/photos', size: 150 * GB }]
        : [],
      truncated: false,
    })) as unknown as typeof env.BLOBS.list
  let eid = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid },
      space: { slug: 'jeff', store: 'jeff' },
      plan: { tier: 'plus', status: 'active' },
      files_extra: { gb: 500 },
      meter: { month: monthOf(NOW) },
    }],
  })
  let stored = async () => (await dir.space('jeff'))!.meter?.stored ?? 0
  await sweep(env, NOW)
  let hour = await stored()
  assert(hour > 0)
  await sweep(env, NOW)
  assertEquals(await stored(), hour)
  await sweep(env, new Date(NOW.getTime() + 3_600_000))
  assertEquals(await stored(), 2 * hour)
})

test('an owner hears a reached limit once, from the reading or a refused write', async () => {
  let { env, dir } = platform('limit-told')
  let heard: string[] = []
  env.BUILDER = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async (req: Request) => {
        let { words } = await req.json()
        heard.push(words)
        return Response.json({ ok: true })
      },
    }),
  } as unknown as typeof env.BUILDER
  let space = crypto.randomUUID()
  let person = crypto.randomUUID()
  await dir.stamp({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: space },
        space: { slug: 'jeff', store: 'jeff' },
        meter: { month: monthOf(NOW), emails: LETTERS.free },
      },
      {
        entity: { eid: crypto.randomUUID() },
        app: { space, slug: 'a', store: 'jeff/a' },
        meter: { bytes: FREE.bytes - 10 },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space, role: 'owner' },
      },
    ],
  })
  await sweep(env, NOW)
  await sweep(env, new Date(NOW.getTime() + 3_600_000))
  assertEquals(heard.length, 1)
  assertStringIncludes(heard[0], '100 emails per month')
  let [row] = await meta(env).query('.space.slug=jeff ?limits_told') as {
    limits_told?: { emails?: string }
  }[]
  assertEquals(row.limits_told?.emails, NOW.toISOString())

  // App data never passes its limit: the write that would is refused.
  for (let i = 0; i < 2; i++) {
    assert(await full(env, (await dir.space('jeff'))!, 100, NOW))
  }
  assertEquals(heard.length, 2)
  assertStringIncludes(heard[1], '1 GB of app data')
})

test('R2 accounting sweeps without analytics, follows deletion and survives the month', async () => {
  let { env, files, settled } = platform('files-sweep')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [
      {
        entity: { eid: '$space' },
        space: { slug: 'jeff', store: 'jeff' },
        meter: { month: '2026-08', requests: 77, emails: 12 },
      },
      ...['a', 'b'].map((slug) => ({
        entity: { eid: `$${slug}` },
        app: { space: '$space', slug, store: `jeff/${slug}` },
      })),
    ],
  }, { 'x-yak-role': 'owner' })
  files.held.set('jeff/a/photo', new Uint8Array(20))
  files.held.set('jeff/b/blobs/clip', new Uint8Array(5))
  files.held.set('jeff/trash/photo', new Uint8Array(30))
  files.held.set('jeffrey/a/photo', new Uint8Array(100))
  files.held.set('sha/shared', new Uint8Array(100))
  // What the space and each app hold (T-124320), as the reading left them.
  let held = async () => {
    let jeff = (await dir.space('jeff'))!
    let apps = await dir.apps(jeff)
    let h = holding(jeff, apps)
    return [
      h.files,
      ...['a', 'b'].map((slug) =>
        h.apps.get(apps.find((a) => a.slug == slug)!.eid)?.files
      ),
    ]
  }
  let writes = async () =>
    (await meta(env).query('.space.slug=jeff ?created ?updated'))
      .map(({ created, updated }) => ({ created, updated }))
  await settled()
  let before = await writes()
  assert((await sweep(env, NOW)) >= 1)
  assertEquals(await writes(), before)
  let got = (await dir.space('jeff'))!
  assertEquals(await held(), [55, 20, 5])
  assertEquals(got.meter?.month, '2026-08')
  assertEquals(got.meter?.requests, 77)
  assertEquals(spent(got, NOW).files, 55)
  assertEquals(spent(got, NOW).requests, 0)
  await countedSpend(env, got, 0, 1, NOW)
  assertEquals((await dir.space('jeff'))!.meter?.files, 55)
  files.held.delete('jeff/a/photo')
  await sweep(env, NOW)
  assertEquals(await held(), [35, 0, 5])
  assertEquals(level(space({ files: FILES.free * .8 }), 0, NOW), 'near')
  assertEquals(
    level(space({ files: FILES.free, month: '2026-08' }), 0, NOW),
    'over',
  )
  assertStringIncludes(
    gauged(space({ files: FILES.plus }, 'plus'), 0, NOW),
    '50 GB of 50 GB of photos and files',
  )
})

// The meter reads every space and app a page at a time (directory.ts
// `inPages`, `allApps`); none is lost or read twice where one page or one
// read's spaces end.
test('every space and app is read, however many pages they fill', async () => {
  let { env } = platform('every-app')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let spaces = ['ada', 'bo', ...Array.from({ length: 60 }, (_, i) => `s${i}`)]
  let many = (slug: string) => slug == 'ada' || slug == 'bo' ? 300 : 1
  await dir.apply({
    entities: spaces.flatMap((slug) => [
      { entity: { eid: `$${slug}` }, space: { slug, store: slug } },
      ...Array.from({ length: many(slug) }, (_, i) => ({
        entity: { eid: `$${slug}${i}` },
        app: { space: `$${slug}`, slug: `a${i}`, store: `${slug}/a${i}` },
      })),
    ]),
  }, { 'x-yak-role': 'owner' })
  let all = (await dir.all()).filter((s) => spaces.includes(s.slug))
  let apps = await dir.allApps(all)
  assertEquals(
    all.map((s) => apps.filter((a) => a.space == s.eid).length),
    all.map((s) => many(s.slug)),
  )
  assertEquals(new Set(apps.map((a) => a.eid)).size, apps.length)
})

// The meter writes its readings a page at a time (directory.ts
// `stampInPages`); every one lands, however many pages they fill.
test('every reading is written, however many pages they fill', async () => {
  let { env } = platform('every-reading')
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  let [space] = await dir.apply({
    entities: [{ entity: { eid: '$s' }, space: { slug: 'cy', store: 'cy' } }],
  }, { 'x-yak-role': 'owner' })
  let apps = await dir.apply({
    entities: Array.from({ length: 600 }, (_, i) => ({
      entity: { eid: `$a${i}` },
      app: { space: space.entity.eid, slug: `a${i}`, store: `cy/a${i}` },
    })),
  }, { 'x-yak-role': 'owner' })
  await dirPart.stampInPages(
    env,
    apps.map((a, i) => ({ entity: a.entity, meter: { requests: i } })),
    { stamp: false },
  )
  let read = await dir.allApps([{ eid: space.entity.eid }])
  assertEquals(
    read.map((a) => a.meter?.requests).sort((a, b) => a! - b!),
    apps.map((_, i) => i),
  )
})

test('each reading writes a row its days, and a space its apps added up', async () => {
  let app = (eid: string, slug: string) =>
    ({ eid, slug, meter: null }) as unknown as App
  let { entities } = await measured(
    [{
      space: { eid: 's', slug: 'ada', meter: null } as Space,
      apps: [app('a', 'one'), app('b', 'two')],
    }],
    {
      sizesOf: () => Promise.resolve(new Map()),
      counts: () => none(),
      daysOf: (_, a): ByDay =>
        a.slug == 'one'
          ? { '2026-09-01': 2 }
          : { '2026-09-01': 1, '2026-09-02': 5 },
      month: '2026-09',
      now: NOW,
    },
  )
  assertEquals(
    entities.map((e) => [e.entity.eid, e.trend]),
    [
      ['a', { requests: { '2026-09-01': 2 } }],
      ['b', { requests: { '2026-09-01': 1, '2026-09-02': 5 } }],
      ['s', { requests: { '2026-09-01': 3, '2026-09-02': 5 } }],
    ],
  )
})

// An idle hour writes no app row: one that already holds this reading, read
// the same day, is left; one whose figures moved, or read on an earlier day
// whose trend window has since turned, is written.
test('a reading writes only the apps it moved', async () => {
  let held = (eid: string, at: string, requests = 0) =>
    ({
      eid,
      slug: eid,
      meter: { ...none(), month: '2026-09', requests, files: 0, at },
    }) as unknown as App
  let today = NOW.toISOString()
  let yesterday = new Date(NOW.getTime() - 86_400_000).toISOString()
  let { entities } = await measured(
    [{
      space: { eid: 's', slug: 'ada', meter: null } as Space,
      apps: [
        held('idle', today),
        held('busy', today, 3),
        held('turned', yesterday),
      ],
    }],
    {
      sizesOf: () => Promise.resolve(new Map()),
      counts: (_, a) => ({ ...none(), requests: a.eid == 'busy' ? 4 : 0 }),
      month: '2026-09',
      now: NOW,
    },
  )
  assertEquals(entities.map((e) => e.entity.eid), ['busy', 'turned', 's'])
})

// The same, through the directory: the rows a reading wrote, read back the
// next hour, hold that reading whole, so an hour in which nothing moved
// writes no app and no space, only the account's usage.
test('an idle hour writes no app or space', async () => {
  let { env, files } = platform('meter-idle', {
    CF_ACCOUNT: 'account',
    CF_ANALYTICS_TOKEN: 'read-only',
  })
  let dir = directory({ fetch: (r) => dirPart.fetch(r, env) })
  await dir.apply({
    entities: [
      { entity: { eid: '$space' }, space: { slug: 'jeff', store: 'jeff' } },
      ...['a', 'b'].map((slug) => ({
        entity: { eid: `$${slug}` },
        app: { space: '$space', slug, store: `jeff/${slug}` },
      })),
    ],
  }, { 'x-yak-role': 'owner' })
  files.held.set('jeff/a/photo', new Uint8Array(20))
  let a = (await dir.app((await dir.space('jeff'))!, 'a'))!
  let id = String(env.STORE.idFromName('jeff/a'))
  let group = { dimensions: { objectId: id }, sum: { requests: 9 } }
  let groups = {
    durableObjectsInvocationsAdaptiveGroups: [group],
    durableObjectsPeriodicGroups: [],
    days: [{ ...group, dimensions: { objectId: id, date: '2026-09-15' } }],
    accountInvocations: [],
    accountPeriodic: [],
    hourInvocations: [],
    hourPeriodic: [],
    hourWorkers: [],
  }
  let was = globalThis.fetch
  globalThis.fetch = (_to, init) =>
    Promise.resolve(Response.json(
      String(init?.body).startsWith('SELECT')
        ? { data: [{ app: a.eid, views: 3 }] }
        : { data: { viewer: { accounts: [groups] } } },
    ))
  try {
    await sweep(env, NOW)
    assertEquals(await sweep(env, new Date(NOW.getTime() + 3_600_000)), 0)
  } finally {
    globalThis.fetch = was
  }
})

test("the answer's requests by object and day, added across its groups", () => {
  let group = (objectId: string, date: string, requests: number) => ({
    dimensions: { objectId, date },
    sum: { requests },
  })
  assertEquals(
    [...daysOfAnswer({
      data: {
        viewer: {
          accounts: [{
            days: [
              group('x', '2026-09-01', 1),
              group('x', '2026-09-01', 2),
              group('y', '2026-09-02', 4),
            ],
          }],
        },
      },
    })],
    [['x', { '2026-09-01': 3 }], ['y', { '2026-09-02': 4 }]],
  )
})

test('quota guidance sends free and paid spaces to their own plan settings', () => {
  for (
    const what of [
      'apps',
      'bytes',
      'files',
      'emails',
      'seconds',
      'models',
    ] as const
  ) {
    for (let tier of what == 'apps' ? [null] : [null, 'plus'] as const) {
      let said = refusal(space({}, tier), what, { APEX: 'yaks.fyi' })
      assertStringIncludes(said, 'https://yaks.fyi/manage/jeff/billing')
      assert(!said.includes('checkout'))
      if (tier == 'plus') assert(!said.includes('Plus lifts'))
    }
  }
})

test("each space answers to its own allowances and budget, never its owner's other spaces", () => {
  let as = (eid: string, meter: Partial<Meter>, tier: Tier | null = null) => ({
    ...space(meter, tier),
    eid,
    slug: eid,
  })
  let a = { ...as('a', { emails: 60, models: 0.125 }), starter: 0 }
  let b = as('b', { emails: 99, seconds: 3_000 })
  let full = as('full', {
    emails: 100,
    models: FREE_MONTH + STARTER,
  })
  let paid = {
    ...as('paid', { emails: 900, models: BUDGET.plus }, 'plus'),
    starter: 0,
  }
  // b has sent 99 of its own 100, whatever a has sent.
  assertEquals(refusedSpend(b, 'emails', {}, 0, NOW), null)
  let no = refusedSpend(full, 'emails', {}, 0, NOW)!
  assert(!no.includes('shared'), no)
  assertStringIncludes(no, 'Plus plan')
  // Pending compute time is added to the reading.
  assertEquals(refusedSpend(b, 'seconds', {}, 599, NOW), null)
  assert(refusedSpend(b, 'seconds', {}, 600, NOW))
  assertEquals(budget(a, NOW), { spent: 0.125, limit: FREE_MONTH })
  assertEquals(refusedSpend(a, 'models', {}, FREE_MONTH - 0.25, NOW), null)
  assert(refusedSpend(a, 'models', {}, FREE_MONTH - 0.125, NOW))
  assert(refusedSpend(full, 'realtime', {}, 0, NOW))
  // The Plus plan space is held to its own plan's figures.
  assert(refusedSpend(paid, 'models', {}, 0.075, NOW))
  assertEquals(refusedSpend(paid, 'emails', {}, 0, NOW), null)
  // A budget the platform set stands in place of the plan's.
  let given = { ...paid, budget: 300 }
  assertEquals(budget(given, NOW), { spent: BUDGET.plus, limit: 300 })
  assertEquals(refusedSpend(given, 'models', {}, 0.075, NOW), null)
})

test('a space draws its starter once, before its months', () => {
  let limit = (meter: Partial<Meter>, starter?: number) =>
    budget({ ...space(meter), starter }, NOW).limit
  assertEquals(limit({}), STARTER + FREE_MONTH)
  // What earlier months drew comes off the starter; this month's does not.
  assertEquals(limit({ models: 30, drawn: 40 }), STARTER - 10 + FREE_MONTH)
  assertEquals(limit({ drawn: 500 }), FREE_MONTH)
  // A month behind is all drawn before this one.
  assertEquals(
    limit({ month: '2026-08', models: 15, drawn: 15 }),
    STARTER - 15 + FREE_MONTH,
  )
  // A person's later space holds none.
  assertEquals(limit({}, 0), FREE_MONTH)
  // A first subscription's credit comes on top of what is left, whatever
  // was drawn before it.
  let given = (meter: Partial<Meter>, starter?: number) =>
    limit(meter, topUp({ ...space(meter), starter }, SUBSCRIBED, NOW))
  assertEquals(given({}), STARTER + SUBSCRIBED + FREE_MONTH)
  assertEquals(given({ drawn: 500 }, 0), SUBSCRIBED + FREE_MONTH)
})

test('paid AI budgets change at month end and building credit carries over', () => {
  let pro = {
    ...space({ month: '2026-11', models: 60, drawn: 175 }),
    tier: 'pro' as const,
    starter: 200,
  }
  let end = new Date('2026-11-30T23:59:59Z')
  let next = new Date('2026-12-01T00:00:00Z')
  assertEquals(budget(pro, end), {
    spent: 60,
    limit: 185,
  })
  assertEquals(budget(pro, next), {
    spent: 0,
    limit: 25 + BUDGET.pro,
  })
  let plus = { ...pro, tier: 'plus' as const }
  assertEquals(budget(plus, end), { spent: 60, limit: 115 })
  assertEquals(budget(plus, next), { spent: 0, limit: 25 + BUDGET.plus })
})

test('a conversation that shipped nothing pays for its model and seconds', async () => {
  let c = await counting({
    month: '2026-09',
    models: 0.5,
    seconds: 2,
  })
  let after = { models: 0.75, seconds: 7 }
  await countedSpend(c.env, c.space, 0.25, 5, NOW)
  assertEquals(await c.read('models', 'seconds'), after)
  await countedSpend(c.env, c.space, 0, 0, NOW)
  assertEquals(await c.read('models', 'seconds'), after)
})

// The meter is the directory's to add up (meter.ts `spend`): a count that
// lands beside another, or while the hourly sweep is reading, is never
// written over by a total somebody else worked out.
test('spends counted at once all count, and the sweep keeps them', async () => {
  let c = await counting({ month: '2026-08', models: 0.5, emails: 12 }, {
    CF_ACCOUNT: 'account',
    CF_ANALYTICS_TOKEN: 'read-only',
  })
  await Promise.all([
    countedSpend(c.env, c.space, 0.25, 0, NOW),
    countedSpend(c.env, c.space, 0.25, 0, NOW),
    countedRealtime(c.env, c.space, 0.125, NOW),
    counted(c.env, c.space, NOW),
  ])
  let spends = { month: '2026-09', models: 0.5, realtime: 0.125, emails: 1 }
  assertEquals(await c.read('month', 'models', 'realtime', 'emails'), spends)
  // One more lands while the sweep lists the space's files.
  let list = c.env.BLOBS.list.bind(c.env.BLOBS)
  c.env.BLOBS.list = async (o) => {
    c.env.BLOBS.list = list
    await counted(c.env, c.space, NOW)
    return list(o)
  }
  let was = globalThis.fetch
  let groups = {
    durableObjectsInvocationsAdaptiveGroups: [],
    durableObjectsPeriodicGroups: [],
    accountInvocations: [],
    accountPeriodic: [],
    hourInvocations: [],
    hourPeriodic: [],
    hourWorkers: [],
  }
  globalThis.fetch = (_to, init) =>
    Promise.resolve(
      Response.json(
        String(init?.body).startsWith('SELECT')
          ? { data: [] }
          : { data: { viewer: { accounts: [groups] } } },
      ),
    )
  try {
    await sweep(c.env, NOW)
  } finally {
    globalThis.fetch = was
  }
  assertEquals(await c.read('month', 'models', 'realtime', 'emails'), {
    ...spends,
    emails: 2,
  })
})

test('a spend lands on its day, and a letter costs no day', async () => {
  let c = await counting()
  await countedSpend(c.env, c.space, 0.25, 0, NOW)
  await countedSpend(c.env, c.space, 0.5, 0, NOW)
  await counted(c.env, c.space, NOW)
  // Read the way the admin's tiles read it.
  let [row] = await c.dir.read(
    line`.space.slug=jeff&.fields=${TILES.spaces}`,
  ) as Row[]
  assertEquals(Object.values(row?.trend?.spend ?? {}), [0.75])
})

test('models and voice spend one space budget, each counted apart', async () => {
  let half = FREE_MONTH / 2
  let both = space({ models: half, realtime: half })
  assert(refusedSpend(both, 'models', {}, 0, NOW))
  assert(refusedSpend(both, 'realtime', {}, 0, NOW))
  let voice = space({ realtime: half })
  assertEquals(refusedSpend(voice, 'models', {}, 0, NOW), null)
  let c = await counting({ month: '2026-09', realtime: half })
  await countedRealtime(c.env, c.space, 0.25, NOW)
  assertEquals(await c.read('realtime', 'models'), {
    realtime: half + 0.25,
    models: 0,
  })
})

test('whole counts read in groups of three, signed', () => {
  for (
    let [n, text] of [
      [0, '0'],
      [999, '999'],
      [1000, '1,000'],
      [12_345_678, '12,345,678'],
      [-12_345_678, '-12,345,678'],
      [Number.MAX_SAFE_INTEGER, '9,007,199,254,740,991'],
    ] as [number, string][]
  ) assertEquals(count(n), text)
})
