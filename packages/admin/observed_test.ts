import { equal, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { CallError } from '@yaks/tools/errors'
import type { Filter } from '@yaks/cloudflare/observability'
import { logLines, observe } from './observed.ts'

let now = Date.parse('2026-12-08T12:00:00Z')
let ray = 'a6684244dac669cd', trace = 'ae34d358535cf6c8a99602d267ed4435'
let at = Date.parse('2026-12-08T02:14:50.380Z')

let invocation = {
  timestamp: at + 294,
  $metadata: {
    type: 'cf-worker-event',
    service: 'yak-front',
    level: 'error',
    message: 'POST https://ada.yaks.app/~abc.def/notebook/api/ai/run',
    error: 'POST https://ada.yaks.app/~abc.def/notebook/api/ai/run',
    rayId: ray,
    requestId: '8cbbfc641ce21b777bdba5b7132284e3',
    traceId: trace,
  },
  $workers: {
    eventType: 'fetch',
    outcome: 'ok',
    wallTimeMs: 297,
    cpuTimeMs: 1,
    scriptVersion: { id: 'af3bb301-e451-4a62-a46e-0cf218b1a912' },
    event: {
      request: { headers: { 'cf-connecting-ip': '2a06:98c0::103' } },
      response: { status: 502 },
    },
  },
}
let span = {
  timestamp: at,
  $metadata: {
    type: 'span',
    service: 'yak-front',
    level: 'error',
    message: 'yak-front fetch 502',
    error: '502',
    traceId: trace,
    spanId: '724e419021e571c9',
    parentSpanId: '1443bf6d1d87ec52',
  },
  source: {
    url: { full: 'https://api.example/v1/run?model=m1&api_key=s3' },
    http: { response: { status_code: 502 } },
    geo: { locality: { name: 'Mesa' } },
    durationMS: 293,
  },
}
let line = {
  timestamp: at + 100,
  $metadata: {
    type: 'cf-worker',
    service: 'yak',
    level: 'warn',
    message: 'store slow',
    traceId: trace,
  },
  source: {
    level: 'warn',
    message: 'store slow',
    store: 'ada/notebook',
    ms: 900,
    statements: [{ shape: 'select "entry"', read: 5 }],
  },
}

// A stand-in for Workers Logs that answers each query in turn and keeps what
// it was asked.
type Asked = {
  limit: number
  timeframe: { from: number; to: number }
  parameters: { filters: Filter[] }
}
let logs = (...answers: unknown[][]) => {
  let asked: Asked[] = []
  let go = (_url: string | URL | Request, init?: RequestInit) => {
    asked.push(JSON.parse(String(init?.body)))
    let events = answers.shift() ?? []
    return Promise.resolve(
      Response.json({ success: true, result: { events: { events } } }),
    )
  }
  return { asked, go: go as typeof fetch }
}
let door = { CF_ACCOUNT: 'account', token: 'token', now }

test('a ray answers the whole of its trace, oldest first, with nothing that names a person', async () => {
  let { asked, go } = logs([invocation], [invocation, span, line])
  let lines = await observe({ ray }, door, go)
  equal(asked.map((q) => q.parameters.filters), [
    [{ key: '$metadata.rayId', operation: 'eq', value: ray, type: 'string' }],
    [{
      key: '$metadata.traceId',
      operation: 'eq',
      value: trace,
      type: 'string',
    }],
  ])
  equal(asked[1].timeframe, {
    from: at + 294 - 900_000,
    to: at + 294 + 900_000,
  })
  equal(lines, [
    '3 events, 2026-12-08T01:59:50.674Z to 2026-12-08T02:29:50.674Z',
    '2026-12-08T02:14:50.380Z  yak-front  span  error  502  293ms  yak-front fetch 502  https://api.example/v1/run?model=m1&api_key=redacted  error=502  trace=ae34d358535cf6c8a99602d267ed4435  span=724e419021e571c9  parent=1443bf6d1d87ec52',
    '2026-12-08T02:14:50.480Z  yak  log  warn  store slow  store=ada/notebook  ms=900  statements=[{"shape":"select \\"entry\\"","read":5}]  trace=ae34d358535cf6c8a99602d267ed4435',
    '2026-12-08T02:14:50.674Z  yak-front  invocation  error  fetch ok  502  297ms  cpu 1ms  POST https://ada.yaks.app/~token/notebook/api/ai/run  ray=a6684244dac669cd  request=8cbbfc641ce21b777bdba5b7132284e3  trace=ae34d358535cf6c8a99602d267ed4435  version=af3bb301',
  ])
  ok(!lines.join().includes('2a06') && !lines.join().includes('Mesa'))
})

test('a window reads the filters it names', async () => {
  let { asked, go } = logs([line])
  let [head] = await observe(
    {
      since: '2026-12-07T21:35:39Z',
      until: '2026-12-07T21:35:51Z',
      service: 'yak',
      match: '/mcp',
      errors: true,
      slow: 5000,
      limit: 1,
    },
    door,
    go,
  )
  equal(head, '1 events, 2026-12-07T21:35:39.000Z to 2026-12-07T21:35:51.000Z')
  equal(asked[0].limit, 1)
  equal(asked[0].parameters.filters.map((f) => f.key), [
    '$metadata.service',
    '$metadata.message',
    '$metadata.level',
    'durationMS',
  ])
  equal(asked[0].parameters.filters.at(-1), {
    key: 'durationMS',
    operation: 'gte',
    value: 5000,
    type: 'number',
  })
})

test('a read it cannot make is refused, naming the input', async () => {
  for (
    let ask of [
      { ray: 'nope' },
      { trace: ray },
      { since: 'yesterday' },
      { limit: 2001 },
      { since: '2026-12-01T00:00:00Z' },
      { since: '-1' },
      { since: '2026-12-08 junk' },
    ]
  ) {
    await assertRejects(() => observe(ask, door, logs().go), CallError)
  }
})

test('an answer the limit cut says so and what to narrow', () =>
  equal(
    logLines([line], 9, { since: at, until: at + 1000 })[0],
    'the newest 1 of 9 events, 2026-12-08T02:14:50.380Z to 2026-12-08T02:14:51.380Z: narrow the window or the filters, or raise limit',
  ))

test('a long statement in a logged list hides neither the next nor what each read', () => {
  let [, said] = logLines(
    [{
      timestamp: 0,
      $metadata: { type: 'cf-worker', service: 'yak-builder' },
      source: {
        statements: [
          { shape: 'select ' + 'x'.repeat(9_000), read: 7 },
          { shape: 'select "call"', read: 5 },
        ],
      },
    }],
    1,
    { since: 0, until: 1 },
  )
  ok(said.includes('…","read":7},{"shape":"select \\"call\\"","read":5}]'))
})

test('a console line keeps what it says last', () => {
  let [, said] = logLines(
    [{
      timestamp: 0,
      $metadata: {
        type: 'cf-worker',
        service: 'yak',
        message: 'timed ' + 'x'.repeat(2_000) + ' at_submit',
      },
    }],
    1,
    { since: 0, until: 1 },
  )
  ok(said.includes('at_submit'))
})

// Workers Logs that saw nothing, beside a zone's analytics answering these
// rows, keeping the filter each dataset was asked for.
let edged = (requests: unknown[], firewall: unknown[] = []) => {
  let asked: Record<string, unknown>[] = []
  let go = (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).endsWith('/graphql')) {
      return Promise.resolve(
        Response.json({ success: true, result: { events: { events: [] } } }),
      )
    }
    let { query, variables } = JSON.parse(String(init?.body))
    asked.push(variables.filter)
    let rows = query.includes('firewallEventsAdaptive') ? firewall : requests
    return Promise.resolve(
      Response.json({ data: { viewer: { zones: [{ rows }] } } }),
    )
  }
  return { asked, go: go as typeof fetch }
}
let zoned = { ...door, zone: { id: 'zone', token: 'edge' } }
let visit = {
  since: '2026-12-08T02:14:50Z',
  until: '2026-12-08T02:14:52Z',
  hostname: 'printbound.net',
  path: '/send.ts',
}
let refused = {
  datetime: '2026-12-08T02:14:51Z',
  clientRequestHttpMethodName: 'GET',
  clientRequestHttpHost: 'printbound.net',
  clientRequestPath: '/send.ts',
  edgeResponseStatus: 403,
  userAgent: 'Mozilla/5.0',
  rayName: ray,
}

test('a request no Worker saw is listed as the edge answered it', async () => {
  let { asked, go } = edged(
    [{ ...refused, cacheStatus: 'none', securityAction: 'unknown' }],
    [{ ...refused, action: 'block', source: 'waf', ruleId: 'r1' }],
  )
  let lines = await observe(visit, zoned, go)
  equal(asked[0], {
    datetime_geq: '2026-12-08T02:14:50.000Z',
    datetime_leq: '2026-12-08T02:14:52.000Z',
    clientRequestHttpHost: 'printbound.net',
    clientRequestPath: '/send.ts',
  })
  equal(lines, [
    '0 events, 2026-12-08T02:14:50.000Z to 2026-12-08T02:14:52.000Z',
    'edge: 1 requests, 1 firewall events, to 2026-12-08T02:14:52.000Z; sampled, so a missing row proves nothing',
    '2026-12-08T02:14:51Z  edge  request  403  GET  https://printbound.net/send.ts  cache=none  ray=a6684244dac669cd  agent="Mozilla/5.0"',
    '2026-12-08T02:14:51Z  edge  firewall block  403  GET  https://printbound.net/send.ts  source=waf  rule=r1  ray=a6684244dac669cd  agent="Mozilla/5.0"',
  ])
})

test('a window past what firewall events keep reads requests alone and says so', async () => {
  let { asked, go } = edged([])
  let [, head] = await observe(
    {
      since: '2026-10-29T00:00:00Z',
      until: '2026-10-29T01:00:00Z',
      hostname: 'a.test',
    },
    zoned,
    go,
  )
  equal(asked.length, 1)
  equal(
    head,
    'edge: 0 requests, firewall events are kept 31 days, to 2026-10-29T01:00:00.000Z; sampled, so a missing row proves nothing',
  )
})

test('since reads a duration back from until, or a time; a zone-less time is UTC', async () => {
  let until = '2026-12-08T02:20:00Z'
  let { asked, go } = logs([line], [line])
  await observe({ since: '10m', until }, door, go)
  await observe({ since: '2026-12-08T02:10:00Z', until }, door, go)
  await observe(
    { since: '2026-12-08 02:10', until: '2026-12-08T02:20' },
    door,
    go,
  )
  let range = {
    from: Date.parse('2026-12-08T02:10:00Z'),
    to: Date.parse(until),
  }
  equal(asked.map((q) => q.timeframe), [range, range, range])
})
