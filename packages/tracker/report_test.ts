import { equal, ok, test, throws } from '@yaks/testing'
import { CallError } from '@yaks/tools'
import { type Bundle, mint, Refused } from '@yaks/graph'
import {
  broken,
  capture,
  caught,
  door,
  origin,
  post,
  queue,
  QUEUED,
  report,
  spool,
} from './report.ts'
import { comp, str, title } from './model.ts'
import { faultOf } from './fault.ts'
import { fixture } from './fixture_test.ts'
import { intake } from './service.ts'
import { runs as mail } from '@yaks/mail/tools'

let g = fixture()

let crumb = (category: string, message: string) => ({
  at: '2026-10-31T16:13:13.864Z',
  category,
  message,
})
let filed = (report: Record<string, unknown>) =>
  broken(JSON.stringify(report)).length

test('an old reporter is not filed for a fetch of its page with no answer', () => {
  let query = crumb('fetch', '/flavors/api/query: Failed to fetch')
  let me = crumb('fetch', '/flavors/api/me: Failed to fetch')
  // Bug dfce5b87: a cached copy's console hook, as a page logged the rejection.
  equal(
    filed({
      message: 'Failed to fetch',
      stack: 'TypeError: Failed to fetch\n    at globalThis.fetch (x:246:21)',
      mechanism: 'console',
      breadcrumbs: [query, me, crumb('console', 'Failed to fetch')],
    }),
    0,
  )
  equal(
    filed({
      message: 'Failed to fetch',
      mechanism: 'onerror',
      breadcrumbs: [query],
    }),
    0,
  )
  equal(
    filed({
      message: 'unhandled rejection: Load failed',
      mechanism: 'onunhandledrejection',
      breadcrumbs: [crumb('fetch', '/a/api/me: Load failed')],
    }),
    0,
  )
})

test('a failure with an answer or off the page is still filed', () => {
  let down = crumb('fetch', '/flavors/api/query: Failed to fetch')
  let says = (message: string, breadcrumbs: unknown[]) =>
    filed({ message, mechanism: 'console', breadcrumbs })
  // A fetch elsewhere leaves no crumb, and a later answer means it was not this.
  equal(says('Failed to fetch', []), 1)
  equal(
    says('Failed to fetch', [down, crumb('fetch', '200 /flavors/api/me')]),
    1,
  )
  equal(says('x is undefined', [down]), 1)
  equal(filed({ message: '500 /flavors/api/query: boom', status: 500 }), 1)
  equal(filed({ message: '/a/api/query: signal timed out' }), 1)
})

test('an old reporter is not filed for a socket probe it wrapped', () => {
  let probe = (message: string, more: Record<string, unknown> = {}) =>
    filed({
      message,
      url: 'https://yaks.app/john/operator',
      mechanism: 'wrapper',
      ...more,
    })
  equal(probe('/manage/account/reach/ws: signal timed out'), 0)
  equal(probe('503 /manage/account/reach/ws: body', { status: 503 }), 0)
  equal(probe('/manage/account/reach/apply: signal timed out'), 1)
  equal(probe('/manage/ada/operator: signal timed out'), 1)
  equal(
    filed({ message: '/manage/account/reach/ws: x', mechanism: 'onerror' }),
    1,
  )
})

test('old iOS shells do not file caught fetch disconnects as bugs', () => {
  let lost = {
    type: 'shell',
    message: 'fetch failed: The network connection was lost.',
    stack: 'Error: The network connection was lost.',
    cause: 'Details: {}',
    mechanism: 'catch',
    page: 'https://yaks.app/manage/ada/operator',
    tags: { variant: 'yaks-app', runtime: 'exposdk:58.0.0' },
  }
  equal(filed(lost), 0)
  equal(filed({ ...lost, status: 502 }), 1)
  equal(filed({ ...lost, answer: 'Bad gateway' }), 1)
  equal(filed({ ...lost, mechanism: 'onerror' }), 1)
  equal(filed({ ...lost, mechanism: 'onunhandledrejection' }), 1)
  let occurrence = mint()
  let [trail] = broken(JSON.stringify({
    ...lost,
    filed: occurrence,
    breadcrumbs: [crumb('navigation', lost.page)],
  }))
  equal(trail.filed, occurrence)
  equal(filed({ ...lost, type: 'page' }), 1)
  equal(
    filed({ ...lost, message: 'fetch failed: The certificate has expired.' }),
    1,
  )
  equal(filed({ ...lost, message: 'Network connection lost.' }), 1)
})

test('a tool refusing bad input does not report a failure', async () => {
  let error = await throws(() =>
    mail().mail_send({
      entity: { eid: 'send' },
      call: {
        args: { to: 'reader@example.org', subject: 'Hello', body: 'Hi' },
      },
    }, g)
  )
  let failures: unknown[] = []
  await caught(error, {
    sink: (rows) => {
      failures.push(...rows)
    },
  })
  equal(failures, [])
  ok(error instanceof CallError)
})

test('caught omits refusals and report survives a failing sink and fallback', async () => {
  let called = 0
  let context = {
    sink: () => {
      called++
    },
  }
  await caught(new CallError('input', 'no'), context)
  await caught(new Refused('no'), context)
  class Named extends CallError {
    override name = 'Named'
  }
  await caught(new Named('arguments', 'no such account'), context)
  equal(called, 0)
  await caught(new Error('broken'), context)
  equal(called, 1)
  await report(new Error('broken'), {
    sink: () => {
      throw Error('offline')
    },
    fallback: () => {
      throw Error('still offline')
    },
  })
})

test('capture preserves provenance, scrubs request secrets and bounds breadcrumbs', () => {
  let rows = capture(new TypeError('broken'), {
    sink: () => {},
    eid: 'error',
    actor: { by: 'person', via: 'client' },
    during: { request: 'request', app: 'app' },
    request: {
      entity: { eid: 'request' },
      request: {
        method: 'POST',
        url: 'https://host/path?token=secret',
        headers: { authorization: 'secret' },
        body: 'secret',
      },
    },
    tags: { arguments: ['secret'], step: 'read' },
    breadcrumbs: Array.from({ length: 35 }, (_, i) => ({
      at: String(i),
      category: 'fetch',
      message: '/api/query',
    })),
  })
  equal(rows[0].$actor, { by: 'person', via: 'client' })
  equal(comp(rows[0], 'exception').type, 'TypeError')
  equal(comp(rows[0], 'error').tags, { step: 'read' })
  equal(comp(rows[1], 'request').url, 'https://host/path')
  ok(!comp(rows[1], 'request').headers && !comp(rows[1], 'request').body)
  equal((comp(rows[0], 'breadcrumbs').items as unknown[]).length, 30)
})

test('capture keeps every credential an address carries out of each component', () => {
  let secret = 'eyJhIjoxfQ.c2ln'
  let rows = capture(
    new Error(`/emberwild/~${secret}/trail: signal timed out`, {
      cause: new Error(`fetch https://ada.yaks.app/~${secret}/api/query`),
    }),
    {
      sink: () => {},
      tags: { request: `page /emberwild/~${secret}/` },
      breadcrumbs: [{
        at: '1',
        category: 'fetch',
        message: `200 /x?key=${secret}`,
      }],
      request: {
        entity: { eid: 'request' },
        request: { url: `https://ada.yaks.app/emberwild/~${secret}/trail` },
      },
    },
  )
  let said = JSON.stringify(rows)
  ok(!said.includes(secret))
  equal(
    comp(rows[0], 'exception').value,
    '/emberwild/~token/trail: signal timed out',
  )
  equal(
    comp(rows[1], 'request').url,
    'https://ada.yaks.app/emberwild/~token/trail',
  )
})

test('an error that names its fault files under it wherever it is caught', () => {
  let outage = () => Object.assign(new Error('API down'), { fault: 'api down' })
  let call = capture(outage(), { sink: () => {}, during: { kind: 'call' } })[0]
  let duty = capture(outage(), { sink: () => {}, tags: { duty: 'look' } })[0]
  equal([faultOf(call), faultOf(duty)], ['api down', 'api down'])
  let told = capture(outage(), { sink: () => {}, fault: 'told' })[0]
  equal(faultOf(told), 'told')
})

test('a thrown object reports its contents and the place that reported it', async () => {
  let top = (row: Bundle) => str(comp(row, 'exception').stack).split('\n')[1]
  let reportedHere = (value: unknown) => capture(value, { sink: () => {} })[0]
  let refusal = reportedHere({ error: 'Refused', message: 'bug.fault moved' })
  let plain = reportedHere({ id: 7 })
  equal(title(refusal), 'Refused: bug.fault moved')
  equal(title(plain), 'Object: {"id":7}')
  ok(top(refusal).includes('reportedHere'))
  ok(faultOf(refusal) != faultOf(plain))
  let rows: Bundle[] = []
  let caughtHere = () => caught({ id: 7 }, { sink: (r) => void (rows = r) })
  await caughtHere()
  ok(top(rows[0]).includes('caughtHere'))
})

test('queue, spool and post transport the same reporter eids', async () => {
  let rows = capture('failed', { sink: () => {}, eid: 'same' })
  let seen: unknown[] = []
  await queue({
    send: (body) => {
      seen.push(body)
      return Promise.resolve()
    },
  })(rows)
  await spool((line) => {
    seen.push(JSON.parse(line))
  })(rows)
  await post('https://host/report', (_url, init) => {
    seen.push(JSON.parse(String(init?.body)))
    return Promise.resolve(new Response())
  })(rows)
  equal(seen, [rows, rows, rows])
})

test('a queued report too long for a message is cut to fit, its start kept', async () => {
  let stack = 'at test\n'.repeat(40_000)
  let rows = capture(Object.assign(new Error('failed'), { stack }), {
    sink: () => {},
    eid: 'long',
  })
  let sent: Bundle[] = []
  await queue({ send: (body) => Promise.resolve(void (sent = body)) })(rows)
  ok(new TextEncoder().encode(JSON.stringify(sent)).length <= QUEUED)
  equal(sent[0].entity.eid, rows[0].entity.eid)
  ok(JSON.stringify(sent).includes('at test\\nat test'))
})

test('spool intake acknowledges only admitted records and replay counts once', async () => {
  let g = fixture()
  let rows = capture('failed', { sink: () => {}, eid: 'same' })
  let acks = 0
  let source = async function* () {
    yield {
      rows,
      ack: () => {
        acks++
      },
    }
  }
  await intake(g, source)
  await intake(g, source)
  equal(acks, 2)
  equal((await g.read('.error')).length, 1)
})

let request = new Request('https://app.test/api/query?token=secret', {
  method: 'POST',
  headers: { authorization: 'secret' },
  body: 'secret',
})
let failure = Error('internal error; reference = opaque')
void failure.stack
test('runtime reports retain script, release, entrypoint and a scrubbed request', () => {
  for (let http of [request, undefined]) {
    let rows = capture(failure, {
      ...origin('yak', 'release-id', 'Store.fetch', http),
      sink: () => {},
    })
    equal(comp(rows[0], 'error').tags, {
      script: 'yak',
      version: 'release-id',
      entrypoint: 'Store.fetch',
    })
    equal(comp(rows[0], 'error').commit, 'release-id')
    equal(comp(rows[0], 'during').request, rows[1].entity.eid)
    equal(comp(rows[1], 'request'), {
      route: 'Store.fetch',
      method: http ? 'POST' : undefined,
      url: http ? 'https://app.test/api/query' : undefined,
      status: undefined,
      ms: undefined,
      agent: undefined,
    })
  }
})

test("an agent's call is tagged with the session it names in x-via", () => {
  let asked = new Request('https://yaks.app/mcp', {
    headers: { 'x-via': 's1' },
  })
  let tags = (r: Request) =>
    comp(
      capture(failure, {
        ...origin('yak', 'v', 'fetch', r),
        sink: () => {},
      })[0],
      'error',
    ).tags
  equal(tags(asked), {
    script: 'yak',
    version: 'v',
    entrypoint: 'fetch',
    via: 's1',
  })
  equal(tags(request), { script: 'yak', version: 'v', entrypoint: 'fetch' })
})

test("a report door files a person's breaks under the release their page ran, and nothing a bot's render or a flood sends", async () => {
  let filed: [string, number | null][] = [], asked = 0, over = false
  let report = door({
    file: (b) => void filed.push([b.message, b.version]),
    flooding: () => over,
    serving: () => (asked++, 9),
  })
  let post = (body: unknown, bot = false, method = 'POST') =>
    report(Object.assign(
      new Request('https://box.test/api/report', {
        method,
        ...method == 'POST' ? { body: JSON.stringify(body) } : {},
      }),
      bot ? { cf: { verifiedBotCategory: 'Search Engine Crawler' } } : {},
    )).then((r) => r.status)
  equal(await post({ message: 'ran', version: 0 }), 204)
  equal(asked, 0)
  equal(await post({ message: 'old tab' }), 204)
  equal(await post({}, false, 'GET'), 405)
  over = true
  equal(await post({ message: 'crawled' }, true), 204)
  equal(await post({ message: 'looped' }), 429)
  equal(filed, [['ran', 0], ['old tab', 9]])
})

test("a report door files what an agent's check of a page sends, though a verified bot rendered it", async () => {
  let filed: string[] = []
  let report = (check?: string) =>
    door({ file: (b) => void filed.push(b.message), check })
  let post = (page: string, check?: string) =>
    report(check)(Object.assign(
      new Request('https://box.test/api/report', {
        method: 'POST',
        body: JSON.stringify({ message: page, page }),
      }),
      { cf: { verifiedBotCategory: 'Signed Agent' } },
    ))
  let page = (source: string) => `https://box.test/vale/?utm_source=${source}`
  await post(page('agent-check'), 'agent-check')
  await post(page('agent-check'))
  await post(page('meta'), 'agent-check')
  await post('https://box.test/vale/', 'agent-check')
  equal(filed, [page('agent-check')])
})

test("a break naming its server's occurrence joins its trail there, never filed anew", async () => {
  let filed: string[] = [], joined: unknown[] = [], eid = mint()
  let breadcrumbs = [{
    at: '2026-12-14',
    category: 'press',
    message: 'Connect',
  }]
  let report = door({
    file: (b) => void filed.push(b.message),
    trail: (b) => void joined.push([b.filed, b.breadcrumbs]),
  })
  await report(
    new Request('https://box.test/api/report', {
      method: 'POST',
      body: JSON.stringify([
        { message: '400 /manage', status: 400, filed: eid, breadcrumbs },
        { message: '400 /manage', status: 400, filed: eid },
        { message: '500 /manage', status: 500, filed: 'not an eid' },
      ]),
    }),
  )
  equal([filed, joined], [[], [[eid, breadcrumbs]]])
})
