// admin_errors reads every tracker on yaks.app: the platform's and each
// space's the platform lists, through the same signed doors.
import { equal, ok, test } from '@yaks/testing'
import { ram } from '@yaks/ram'
import { door } from './hosted/door.ts'
import { options, platform, store, vocab } from './hosted/core.ts'
import { CallError } from '@yaks/tools/errors'
import { errors, windowStart } from './errors.ts'

let secret = 'test-only'
let remote = { url: 'https://tracker.test', secret }
let space = '00000000-0000-4000-8000-0000000000a1'
let gone = '00000000-0000-4000-8000-0000000000a2'
let tracker = async (scope: string, bugs: [string, string, string][]) => {
  let s = store(ram(vocab, options), { sink: () => {} })
  await s.graph.apply(
    bugs.map(([eid, title, last]) => ({
      entity: { eid },
      doc: { title },
      bug: { fault: title, hits: 1, first: last, last },
    })),
    { trusted: true },
  )
  return door(s, scope, secret)
}
let doors = new Map([
  [
    'platform',
    await tracker(platform, [[
      crypto.randomUUID(),
      'platform broke',
      '2026-11-01T00:00:00Z',
    ]]),
  ],
  [
    space,
    await tracker(space, [[
      crypto.randomUUID(),
      'space broke',
      '2026-11-02T00:00:00Z',
    ]]),
  ],
])
let go = ((url: URL, init?: RequestInit) => {
  let at = new URL(url)
  if (at.pathname == '/scopes') {
    return Promise.resolve(Response.json({ scopes: [space, gone] }))
  }
  let scope = at.searchParams.get('scope')!
  return doors.get(scope)?.(new Request(url, init)) ??
    Promise.resolve(new Response('', { status: 403 }))
}) as typeof fetch

test("admin_errors lists every space tracker's unresolved bugs beside the platform's, newest first, naming the space", async () => {
  let report = await errors(undefined, { remote }, { fetch: go })
  ok(report[0].startsWith('Tracker: 2 unresolved bugs'))
  equal(
    report.slice(2, 4).map((line) => line.split('  ').slice(4, 5)[0]),
    [space, 'platform'],
  )
  ok(report[3].endsWith('platform broke'))
  ok(
    report.includes(
      `Not read: space ${gone}: Remote tracker refused the read (403)`,
    ),
  )
})

test('a Worker whose deploy has not reached its object lists no space tracker yet, and that is no failure', async () => {
  let older =
    ((url: URL, init?: RequestInit) =>
      new URL(url).pathname == '/scopes'
        ? Promise.resolve(
          Response.json({ error: 'tracker route not found' }, { status: 404 }),
        )
        : go(url, init)) as typeof fetch
  let report = await errors(undefined, { remote }, { fetch: older })
  ok(report[0].startsWith('Tracker: 1 unresolved bugs'))
  ok(!report.some((line) => line.startsWith('Not read')))
})

test('--since takes a duration back or a time, and refuses anything else', () => {
  let end = Date.parse('2026-12-22T17:30:00Z')
  equal(windowStart('10m', end), Date.parse('2026-12-22T17:20:00Z'))
  equal(windowStart('7', end), end - 7_000)
  equal(
    windowStart('2026-12-22T17:22:08Z', end),
    Date.parse('2026-12-22T17:22:08Z'),
  )
  equal(
    windowStart('2026-12-22T17:22', end),
    Date.parse('2026-12-22T17:22:00Z'),
  )
  equal(windowStart('2026-12-22', end), Date.parse('2026-12-22T00:00:00Z'))
  equal(
    windowStart('2026-12-22 17:22', end),
    Date.parse('2026-12-22T17:22:00Z'),
  )
  let refused = (since: string) => {
    try {
      windowStart(since, end)
    } catch (error) {
      return error instanceof CallError
    }
    return false
  }
  for (
    let since of [
      '0',
      '-1',
      '1.5m',
      'forever',
      '2026-12-22 junk',
      '2026-13-01T00:00Z',
      '2026-12-23T00:00Z',
      '999999999999m',
    ]
  ) ok(refused(since), since)
})

test('the report takes a duration back or a time, and says which', async () => {
  let end = Date.parse('2026-12-22T17:30:00Z')
  let since = await errors(
    '2026-11-01T12:00:00Z',
    { remote },
    { fetch: go, end },
  )
  ok(since[0].startsWith('Tracker: 1 unresolved bugs'))
  ok(since[0].includes('last seen since 2026-11-01T12:00:00.000Z'))
  ok(since.some((line) => line.endsWith('space broke')))
  ok(!since.some((line) => line.endsWith('platform broke')))
  let short = await errors('10m', { remote }, { fetch: go, end })
  ok(short[0].startsWith('Tracker: 0 unresolved bugs'))
  ok(short[0].includes('last seen in the last 10m'))
})

test('admin_errors says which outside services failed, with what each answered, and leaves out the healthy', async () => {
  let s = store(ram(vocab, options), { sink: () => {} })
  let down = crypto.randomUUID(), up = crypto.randomUUID()
  let outside = (service: string) => ({
    service,
    operation: 'read',
    report_after: 900_000,
    answered: '2026-12-25T10:00:00.000Z',
  })
  await s.graph.apply([
    { entity: { eid: down }, outside: outside('nango') },
    { entity: { eid: up }, outside: outside('stripe') },
    {
      entity: { eid: crypto.randomUUID() },
      error: {
        at: '2026-12-25T11:00:00.000Z',
        level: 'warning',
        message: 'nango did not answer read',
        hits: 3,
        tags: { status: 503, upstream_request: 'req_01234567' },
      },
      unanswered: { outside: down },
    },
  ], { trusted: true })
  let answers = door(s, platform, secret)
  let ask =
    ((url: URL, init?: RequestInit) =>
      new URL(url).pathname == '/scopes'
        ? Promise.resolve(Response.json({ scopes: [] }))
        : answers(new Request(url, init))) as typeof fetch
  let report = await errors('1d', { remote }, {
    fetch: ask,
    end: Date.parse('2026-12-25T12:00:00Z'),
  })
  let at = report.findIndex((line) => line.startsWith('Outside services: 2'))
  equal(report.slice(at + 1), [
    '  3  nango read  last failed 2026-12-25T11:00:00.000Z  status 503  request req_01234567  last answered 2026-12-25T10:00:00.000Z',
  ])
})
