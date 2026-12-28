import { equal, ok, test } from '@yaks/testing'
import { faultKey, normalize, stablePlace } from './fault.ts'
import { broken, capture, thrown } from './report.ts'
import { grouped } from './group.ts'
import { title } from './model.ts'
import type { Bundle } from '@yaks/graph'

let failures = [
  [
    "Unsupported image_size '2400x3040': over 4.2 MP, e.g. 2048x2048.",
    "Unsupported image_size '1808x2288': over 4.2 MP, e.g. 2048x2048.",
    "unsupported image_size '#x#': over # mp, e.g. #x#.",
  ],
  [
    'Durable Object on an older deploy refused a caller on a newer one: ' +
    'no component called opening (closest declared: .pending)',
    'Durable Object on an older deploy refused a caller on a newer one: ' +
    'no component called parish_key — no property has that name either. Declare it, like https://yaks.app/docs/a',
    'durable object on an older deploy refused a caller on a newer one: ' +
    'no component called #',
  ],
  [
    'unknown component release_remake',
    'unknown component zzqx',
    'unknown component #',
  ],
  [
    'Native dispatch timing drift: 895ms > 259.5ms prior median',
    'Native dispatch timing drift: 1200ms > 300.25ms prior median',
    'native dispatch timing drift: #ms > #ms prior median',
  ],
  [
    'a letter waited 250687 ms at the edge',
    'a letter waited 318904 ms at the edge',
    'a letter waited # ms at the edge',
  ],
  [
    'sample -1.25e+3ns, 0xdeadbeef, 550e8400-e29b-41d4-a716-446655440000',
    'sample +2.5e-2ns, 0xcafebabe, 850e8400-e29b-41d4-a716-446655440111',
    'sample #ns, #, #',
  ],
  [
    'no space owns subscription sub_1UJMxrRMiIEYfSxgXadXUHqB',
    'no space owns subscription sub_2VK0zMnPJagWaYV',
    'no space owns subscription sub_#',
  ],
  [
    "stripe: No such subscription: 'sub_1UJMxrRMiIEYfSxgXadXUHqB'",
    "stripe: No such subscription: 'sub_2VK0zMnPJagWaYV'",
    "stripe: no such subscription: 'sub_#'",
  ],
  [
    'No such customer: cus_VK0zMnPJagWaYV',
    'No such customer: cus_1UJMxrRMiIEYfSxgXadXUHqB',
    'no such customer: cus_#',
  ],
  [
    'internal error; reference = s9gqbk7i3cdgmgq8ovlkm2e',
    'internal error; reference = abc123',
    'internal error; reference = #',
  ],
  [
    'Internal error while starting up Durable Object storage caused object ' +
    'to be reset; reference = k6485n9hkq5dtpqlkoqrhvt1',
    'Internal error while starting up Durable Object storage caused object ' +
    'to be reset; reference = 48q6hau1fptrm6g69pk2lqqh',
    'internal error while starting up durable object storage caused object ' +
    'to be reset; reference = #',
  ],
]

test('provider occurrence ids normalize to the same fault', () => {
  for (let [a, b, expected] of failures) {
    equal(normalize(a), expected)
    equal(normalize(b), expected)
    equal(faultKey('request', a), faultKey('request', b))
  }
  equal(
    normalize(
      'checkout cs_test_aB3VK0zMnPJagWaYV and cs_live_Xy4VK0zMnPJagWaYV',
    ),
    'checkout cs_# and cs_#',
  )
})

test('normalization keeps failure meaning, object types, kinds and sites distinct', () => {
  for (
    let message of [
      'missing sub_total',
      'missing cus_email',
      'missing custom_VK0zMnPJagWaYV',
      'missing my_sub_VK0zMnPJagWaYV',
      'reference = s9gqbk7i3cdgmgq8ovlkm2e',
    ]
  ) equal(normalize(message), message.toLowerCase())
  let provider = failures.find(([a]) => a.startsWith('no space'))!
  let key = faultKey('request', provider[0], 'at own (/a.ts:1:2)')
  for (
    let other of [
      faultKey('request', failures[1][0], 'at own (/a.ts:1:2)'),
      faultKey(
        'request',
        provider[0].replace('sub_', 'cus_'),
        'at own (/a.ts:1:2)',
      ),
      faultKey('call', provider[0], 'at own (/a.ts:1:2)'),
      faultKey('request', provider[0], 'at lookup (/a.ts:1:2)'),
    ]
  ) ok(key != other)
})

test('captured provider failures group under one bug without losing their messages', () => {
  for (let [a, b] of failures) {
    let rows = [a, b].map((message, i) =>
      capture(message, {
        sink: () => {},
        eid: String(i),
        during: { app: 'app', kind: 'request' },
      })[0]
    )
    let bugs = rows.map((row) => grouped(row, undefined, [])[1])
    equal(bugs[0].entity.eid, bugs[1].entity.eid)
    equal(rows.map(title), [a, b])
  }
})

let bundled = (hash: string, fn = 'elapsed') => {
  let error = Error('Subrequest depth limit exceeded')
  error.stack =
    `Error: ${error.message}\n    at async ${fn} (kernel-${hash}.js:82:12)`
  return capture(error, { sink: () => {}, during: { kind: 'request' } })[0]
}
test('bundle content hashes keep the same bug and stable place across deploys', () => {
  let groups = ['CMPk0h6p', 'DU4oOsHq', 'B9ofLTzq'].map((hash) => {
    let row = bundled(hash)
    row.exception = {
      ...row.exception as object,
      frames: [{ file: `kernel-${hash}.js`, line: 82, function: 'elapsed' }],
    }
    return grouped(row, undefined, [])[1]
  })
  equal(new Set(groups.map((r) => r.entity.eid)).size, 1)
  equal(
    groups.map((r) => (r.bug as Record<string, unknown>).spot),
    Array(3).fill('kernel.js:82 elapsed'),
  )
  ok(
    groups[0].entity.eid !=
      grouped(bundled('CMPk0h6p', 'other'), undefined, [])[1].entity.eid,
  )
})

test('nested build hashes disappear while module and source names remain', () => {
  equal(stablePlace('mcp-UYAXGUQF-BwweQTu3.js:90 misfit'), 'mcp.js:90 misfit')
  equal(stablePlace('/src/long-module.ts:20 run'), '/src/long-module.ts:20 run')
})

// One storage reset, caught by three calls of one alarm (October 15).
let caught = (message: string, at: string) => {
  let error = Error(message)
  error.stack = `Error: ${message}\n    at ${at} (index.js:70:42443)`
  return capture(error, { sink: () => {}, during: { kind: 'request' } })[0]
}
let bugOf = (row: Bundle) => grouped(row, undefined, [])[1].entity.eid

test('a browser resource failure follows its asset across releases', () => {
  let failed = (url: string) => {
    let [entry] = broken(JSON.stringify({
      message: `failed to load script ${url}`,
      mechanism: 'onerror',
      url,
    }))
    let [error, context] = thrown(entry)
    return bugOf(capture(error, { ...context, sink: () => {} })[0])
  }
  let friends = failed('https://yaks.app/_yak/_friends.2cbf9b4156.js')
  equal(
    failed('https://yaks.app/_yak/_friends.7464bbbc41.js?retry=2#load'),
    friends,
  )
  ok(failed('https://yaks.app/_yak/_home.2cbf9b4156.js') != friends)
  ok(failed('https://tasks.yak.sh/web/app.js') != friends)
})

test('a refused script is its own bug, across releases and pages', () => {
  let refused = (status: number, path: string, page = '/admin/_web/people') => {
    let [entry] = broken(JSON.stringify({
      message: `${status} ${path}: `,
      mechanism: 'wrapper',
      url: `https://yaks.app${page}`,
      status,
      answer: '',
      refused: false,
    }))
    let [error, context] = thrown(entry)
    return bugOf(capture(error, { ...context, sink: () => {} })[0])
  }
  let friends = refused(500, '/_yak/_friends.2cbf9b4156.js')
  equal(refused(500, '/_yak/_friends.7464bbbc41.js', '/jeff'), friends)
  ok(refused(404, '/web/app.js') != friends)
  ok(refused(500, '/_yak/_home.2cbf9b4156.js') != friends)
  let inspector = (eid: string) =>
    refused(404, `/admin/${eid}/_web/web/inspector.js`)
  equal(
    inspector('550e8400-e29b-41d4-a716-446655440000'),
    inspector('850e8400-e29b-41d4-a716-446655440111'),
  )
})

test('a failure Cloudflare names by reference is one bug wherever it was caught', () => {
  let reset = (ref: string) =>
    'Internal error in Durable Object storage caused object to be reset; ' +
    `reference = ${ref}`
  let sites = ['answered', 'Object.tx', 'Object.getAlarm']
  let bugs = sites.map((at) =>
    bugOf(caught(reset('48q6hau1fptrm6g69pk2lqqh'), at))
  )
  equal(new Set(bugs).size, 1)
  equal(bugOf(caught(reset('k6485n9hkq5dtpqlkoqrhvt1'), 'run')), bugs[0])
  let others = [
    caught('internal error; reference = s9gqbk7i3cdgmgq8ovlkm2e', 'answered'),
    caught('Internal error in Durable Object storage', 'answered'),
    caught('Internal error in Durable Object storage', 'Object.tx'),
  ].map(bugOf)
  equal(new Set([...bugs, ...others]).size, 4)
})
