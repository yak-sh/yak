// Deploy hooks prove changed-bundle activation and reporting without account
// credentials, paid resources, or waiting for deployment propagation.
import { line } from '@yaks/query'
import { clock, equal, ok, test, throws } from '@yaks/testing'
import { deploy, fingerprint, type Hooks } from './deploy.ts'
import { canary, Failed } from '../../packages/tracker/hosted/canary.ts'
import {
  canary as receipt,
  worker,
} from '../../packages/tracker/hosted/worker.ts'
import { grouped } from '@yaks/tracker'
import { json } from '../../packages/tracker/hosted/door.ts'
import { matcher } from '@yaks/match'
import type { Bundle, Comp } from '@yaks/graph'
import { platform, vocab } from '../../packages/tracker/hosted/core.ts'
import { Tracker } from '../../packages/tracker/hosted/object.ts'
import { canaryHeaders, sign } from '../../packages/tracker/hosted/auth.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { system } from '@yaks/fp'

let fixture = (step = 15_000) => {
  let calls: string[] = []
  let time = clock()
  // What the hooks read is what is deployed, and from which commit: this
  // build's is `mine`, and a newer commit's build deploys through `another`.
  let live = { hash: 'old', ahead: false }
  let another = (hash: string, ahead = true) => live = { hash, ahead }
  let hooks: Hooks = {
    current: () => Promise.resolve(live),
    seen: () =>
      Promise.resolve({
        head: 'mine',
        live: [{ sha: 'live', ahead: live.ahead }],
      }),
    deploy: (hash) => {
      calls.push('deploy')
      another(hash, false)
      return Promise.resolve()
    },
    canary: () => Promise.resolve(false),
    report: () => Promise.resolve(void calls.push('report')),
    note: () => {},
    now: time.now,
    wait: () => time.advance(step),
  }
  return { hooks, calls, another }
}
test('unchanged bundle does not deploy; changed bundle requires a canary', async () => {
  let { hooks, calls } = fixture()
  equal(await deploy('old', hooks), false)
  equal(calls, [])
  hooks.canary = () => Promise.resolve(true)
  equal(await deploy('new', hooks), true)
  equal(calls, ['deploy'])
})
test('a missing or unavailable canary is reported after ten minutes, never rolled back', async () => {
  for (
    let probe of [
      () => Promise.resolve(false),
      () => Promise.reject(Error('tracker unavailable')),
    ]
  ) {
    let { hooks, calls } = fixture()
    hooks.canary = probe
    await throws(() => deploy('new', hooks))
    equal(calls, ['deploy', 'report'])
    equal(hooks.now(), 600_000)
  }
})
test('a failed canary is reported at once', async () => {
  let { hooks, calls } = fixture()
  hooks.canary = () => Promise.reject(new Failed('tracker canary failed'))
  await throws(() => deploy('new', hooks))
  equal(calls, ['deploy', 'report'])
  equal(hooks.now(), 0)
})
test('deployment waits for object convergence beyond one minute', async () => {
  let { hooks, calls } = fixture()
  hooks.canary = () => Promise.resolve(hooks.now() >= 360_000)
  equal(await deploy('new', hooks), true)
  equal(hooks.now(), 360_000)
  equal(calls, ['deploy'])
})
test('a build superseded by a newer deployment reports nothing', async () => {
  // A newer commit's build can deploy the same bundle again after an older
  // one replaced it, so the hash alone cannot tell.
  for (let bundle of ['newer', 'new']) {
    let { hooks, calls, another } = fixture()
    let wait = hooks.wait
    hooks.wait = () => (another(bundle), wait())
    equal(await deploy('new', hooks), false)
    equal(calls, ['deploy'])
  }
})
test('a build deploys unless a newer commit is already live', async () => {
  for (let ahead of [false, true]) {
    let { hooks, calls, another } = fixture()
    another('newer', ahead)
    hooks.canary = () => Promise.resolve(true)
    await deploy('new', hooks)
    equal(calls, ahead ? [] : ['deploy'])
  }
})
let hash = 'a'.repeat(64)
let authenticated = (
  w: ReturnType<typeof worker>,
  now: () => number = Date.now,
): ReturnType<typeof worker> => ({
  ...w,
  fetch: async (request) => {
    for (
      let [key, value] of Object.entries(
        await canaryHeaders(
          'canary-secret',
          new URL(request.url).searchParams.get('hash') ?? '',
          now(),
        ),
      )
    ) request.headers.set(key, value)
    return w.fetch(request)
  },
})
let setup = (now: () => number = Date.now) => {
  let sent: Bundle[][] = []
  let secret = 'scratch'
  let received: Bundle[] = []
  let object = {
    // The bundle the object runs; null is an object from before `/bundle`.
    runs: hash as string | null,
    fetch: (request: Request) =>
      Promise.resolve(
        request.headers.get('authorization') != 'Bearer scratch-ticket'
          ? json({ error: 'tracker scope denied' }, 403)
          : new URL(request.url).pathname == '/bundle'
          ? object.runs
            ? json({ hash: object.runs })
            : json({ error: 'tracker route not found' }, 404)
          : json(
            matcher(new URL(request.url).searchParams.get('q')!, vocab)(
              received,
            ),
          ),
      ),
    ingest: (rows: Bundle[]) => {
      received.push(...rows)
      return Promise.resolve()
    },
    alarm: () => {
      received = received.map((row) =>
        row.probe ? { ...row, ...grouped(row, undefined, [])[0] } : row
      )
      return Promise.resolve()
    },
    monitor: async () => {},
    admitTrace: () => Promise.resolve(false),
    ingestTrace: () => Promise.resolve(false),
    settle: () => Promise.resolve(0),
    changed: () => Promise.resolve(),
    enroll: () => Promise.resolve(),
  }
  let w = worker({
    BUNDLE_HASH: hash,
    CANARY_SECRET: 'canary-secret',
    CF_VERSION_METADATA: { id: '00000000-0000-4000-8000-000000000010' },
    TRACKER_SECRET: secret,
    ERRORS: {
      send: (rows) => {
        sent.push(rows)
        return Promise.resolve()
      },
    },
    TRACKERS: { getByName: () => object },
  }, (access, key) => {
    equal(key, secret)
    equal(access.scope, platform)
    equal(access.person, platform)
    equal(access.admin, true)
    return Promise.resolve('scratch-ticket')
  }, { ...system, now })
  let url = `https://tracker.test/canary?scope=platform&hash=${hash}`
  return { sent, object, untrusted: w, w: authenticated(w, now), url }
}
let publication = (url: string) =>
  new Request(
    `${url}&nonce=${crypto.randomUUID()}&at=${new Date().toISOString()}`,
    {
      method: 'POST',
      body: '{"during":{"space":"poison"}}',
    },
  )
let publish = async (
  w: ReturnType<typeof worker>,
  url: string,
  request = publication(url),
) => {
  let response = await w.fetch(request)
  equal(response.status, 200)
  let { eid } = await response.json()
  return `${url}&eid=${eid}`
}
let read = async (w: ReturnType<typeof worker>, url: string) =>
  (await w.fetch(new Request(url))).json()
let unsigned = setup()
let unsignedPublication = publication(unsigned.url)
await publish(unsigned.w, unsigned.url, unsignedPublication)

test('signed canary is one probe occurrence and ignores caller data', () => {
  let { sent } = unsigned
  equal(sent.length, 1)
  let [probe, ...rest] = sent[0]
  equal([rest, probe.probe, probe.during], [[], {}, undefined])
  equal((probe.error as Comp).tags, {
    script: 'yak-tracker',
    version: '00000000-0000-4000-8000-000000000010',
    entrypoint: 'fetch.canary',
  })
})
test('a canary is sent only once the object runs the deployed bundle', async () => {
  let { sent, object, w, url } = setup()
  let request = publication(url)
  for (let runs of [null, 'b'.repeat(64)]) {
    object.runs = runs
    equal(await read(w, await publish(w, url, request.clone())), {
      arrived: false,
    })
  }
  equal(sent, [])
  object.runs = hash
  await publish(w, url, request.clone())
  equal(sent.length, 1)
})
test('canary republication retains its immutable capture', async () => {
  let { sent, w, url } = setup()
  let request = publication(url)
  let first = await publish(w, url, request.clone())
  equal(await publish(w, url, request.clone()), first)
  equal(sent[1], sent[0])
})
test('unsigned canary waits for delivery', async () => {
  let { w, url } = setup()
  let [row] = receipt(hash)
  equal(await read(w, `${url}&eid=${row.entity.eid}`), { arrived: false })
})
test('unsigned canary waits for grouping after delivery', async () => {
  let { sent, object, w, url } = setup()
  let receipt = await publish(w, url)
  await object.ingest(sent[0])
  equal(await read(w, receipt), { arrived: false })
})
test('unsigned canary reveals its grouped receipt', async () => {
  let { sent, object, w, url } = setup()
  let receipt = await publish(w, url)
  let acknowledged = false, retried = false
  await w.queue([{
    body: sent[0],
    ack: () => void (acknowledged = true),
    retry: () => void (retried = true),
  }])
  equal([acknowledged, retried], [true, false])
  await object.alarm()
  equal(await read(w, receipt), { arrived: true })
})
// A canary delivered and grouped, and one published to an object from before
// content-hash eids, which admits UUID entities only.
let grouping = setup()
let groupingReceipt = await publish(grouping.w, grouping.url)
await grouping.object.ingest(grouping.sent[0])
await grouping.object.alarm()
let uuidOnly = setup()
let admits = uuidOnly.object.ingest
let uuids = Error('old object only admits UUID entities')
uuidOnly.object.ingest = (rows) =>
  rows.some((row) => !row.entity.eid.includes('-'))
    ? Promise.reject(uuids)
    : admits(rows)
let uuidOnlyReceipt = await publish(uuidOnly.w, uuidOnly.url)
test('canary waits for the object to run the deployed bundle', async () => {
  let { object, w } = grouping
  for (let runs of [null, 'b'.repeat(64)]) {
    object.runs = runs
    equal(await read(w, groupingReceipt), { arrived: false })
  }
  object.runs = hash
  equal(await read(w, groupingReceipt), { arrived: true })
})
test('canary cannot declare a UUID-only object ready for content hashes', async () => {
  let { sent, object, w } = uuidOnly
  let receipt = uuidOnlyReceipt
  let acknowledged = false, retried = false
  await w.queue([{
    body: sent[0],
    ack: () => void (acknowledged = true),
    retry: () => void (retried = true),
  }])
  await object.alarm()
  equal([acknowledged, retried], [false, true])
  equal(await read(w, receipt), { arrived: false })
})
let older = setup()
let olderReceipt = await publish(older.w, older.url)
await older.object.ingest(older.sent[0])
await older.object.alarm()
test('an older grouped canary cannot satisfy a fresh publication', async () => {
  let { w, url } = older
  equal(await read(w, olderReceipt), { arrived: true })
  let next = await publish(w, url)
  equal(await read(w, next), { arrived: false })
})
test('unsigned caller cannot read tracker errors', async () => {
  let { w } = setup()
  equal(
    (await w.fetch(
      new Request('https://tracker.test/query?scope=platform&q=.error'),
    )).status,
    403,
  )
})
test('signed canary rejects tenant scopes, other bundles and malformed receipts', async () => {
  let { sent, w, url } = setup()
  for (
    let [target, method, status] of [
      [
        url.replace('platform', '00000000-0000-4000-8000-000000000001'),
        'POST',
        403,
      ],
      [url.replace(hash, 'b'.repeat(64)), 'POST', 409],
      [url.replace(hash, 'invalid'), 'POST', 400],
      [url, 'GET', 400],
      [`${url}&eid=invalid`, 'GET', 400],
      [url, 'PUT', 405],
    ] as const
  ) {
    equal((await w.fetch(new Request(target, { method }))).status, status)
  }
  equal(sent, [])
})
test('build republishes its canary and reports it missing if it never arrives', async () => {
  let methods: string[] = []
  let eid = '00000000-0000-4000-8000-000000000001'
  let time = clock()
  let probe = canary(
    'https://tracker.test',
    hash,
    'canary-secret',
    (input, init) => {
      let request = new Request(input, init)
      let url = new URL(request.url)
      equal(request.headers.has('authorization'), true)
      equal(url.searchParams.get('hash'), hash)
      equal(url.searchParams.get('scope'), 'platform')
      methods.push(`${request.method} ${url.pathname}`)
      if (url.pathname == '/canary/missing') return Promise.resolve(json({}))
      if (request.method == 'POST') return Promise.resolve(json({ eid }))
      equal(url.searchParams.get('eid'), eid)
      return Promise.resolve(json({ arrived: false }))
    },
    (ms) => {
      let controller = new AbortController()
      time.after(ms, () => controller.abort())
      return controller.signal
    },
    time.now,
  )
  let { hooks, calls } = fixture(300_000)
  hooks.now = time.now
  hooks.wait = () => time.advance(300_000)
  hooks.canary = probe.arrived
  hooks.report = () => (calls.push('report'), probe.report())
  await throws(() => deploy(hash, hooks))
  equal(calls, ['deploy', 'report'])
  let publish = ['POST /canary', 'GET /canary']
  equal(methods, [...publish, ...publish, 'POST /canary/missing'])
})
test('a canary the tracker says failed stops the wait', async () => {
  let probe = canary(
    'https://tracker.test',
    hash,
    'canary-secret',
    (input, init) =>
      Promise.resolve(
        new Request(input, init).method == 'POST'
          ? json({ eid: '00000000-0000-4000-8000-000000000001' })
          : json({ arrived: false, failed: true }),
      ),
  )
  ok(await throws(() => probe.arrived()) instanceof Failed)
})

let recoveryTime = clock(Date.now())
let recovery = setup(recoveryTime.now)
let recoveryProbe = canary(
  'https://tracker.test',
  hash,
  'canary-secret',
  (input, init) => recovery.w.fetch(new Request(input, init)),
  () => new AbortController().signal,
  recoveryTime.now,
)
let readiness = [await recoveryProbe.arrived()]
// The first publication exhausted transport retries without reaching the DO.
await recoveryTime.advance(29_999)
readiness.push(await recoveryProbe.arrived())
let beforeRetry = recovery.sent.length
await recoveryTime.advance(1)
readiness.push(await recoveryProbe.arrived())
let acknowledged = false, retried = false
await recovery.w.queue([{
  body: recovery.sent[1],
  ack: () => void (acknowledged = true),
  retry: () => void (retried = true),
}])
await recovery.object.alarm()
readiness.push(await recoveryProbe.arrived())
test('lost canary delivery recovers with the same capture after convergence', () => {
  equal(readiness, [false, false, false, true])
  equal(beforeRetry, 1)
  equal(recovery.sent.length, 2)
  equal(recovery.sent[1], recovery.sent[0])
  equal([acknowledged, retried], [true, false])
})

test('canary publication refuses malformed or stale caller parameters', async () => {
  let { w, url, sent } = setup()
  let valid = publication(url).url
  for (
    let edit of [
      (url: URL) => url.searchParams.delete('nonce'),
      (url: URL) => url.searchParams.set('nonce', 'chosen-entity'),
      (url: URL) => url.searchParams.delete('at'),
      (url: URL) => url.searchParams.set('at', 'invalid'),
      (url: URL) =>
        url.searchParams.set(
          'at',
          new Date(Date.now() - 16 * 60_000).toISOString(),
        ),
      (url: URL) =>
        url.searchParams.set(
          'at',
          new Date(Date.now() + 2 * 60_000).toISOString(),
        ),
    ]
  ) {
    let target = new URL(valid)
    edit(target)
    equal((await w.fetch(new Request(target, { method: 'POST' }))).status, 400)
  }
  equal(sent, [])
})

// A platform object whose alarm has not run: its queue is stalled until the
// test runs it, so the canary's standing is read beside a pending grouping.
let stalled = new Tracker({
  id: { name: platform },
  storage: durable(),
  getWebSockets: () => [],
  acceptWebSocket: () => {},
}, { TRACKER_SECRET: 'scratch', BUNDLE_HASH: hash })
let later = Date.now()
let reports: Bundle[][] = []
let stalledWorker = authenticated(
  worker(
    {
      BUNDLE_HASH: hash,
      CANARY_SECRET: 'canary-secret',
      TRACKER_SECRET: 'scratch',
      ERRORS: { send: (rows) => Promise.resolve(void reports.push(rows)) },
      TRACKERS: { getByName: () => stalled },
    },
    sign,
    { ...system, now: () => later },
  ),
  () => later,
)
let nonce = crypto.randomUUID()
let canaryUrl = `https://tracker.test/canary?scope=platform&hash=${hash}`
let missingUrl = canaryUrl.replace('/canary?', '/canary/missing?') +
  `&nonce=${nonce}`
let { eid: stalledEid } = await (await stalledWorker.fetch(
  new Request(
    `${canaryUrl}&nonce=${nonce}&at=${new Date(later).toISOString()}`,
    {
      method: 'POST',
    },
  ),
)).json()
await stalled.ingest(reports[0])
let standing = [await read(stalledWorker, `${canaryUrl}&eid=${stalledEid}`)]
later += 180_000
standing.push(await read(stalledWorker, `${canaryUrl}&eid=${stalledEid}`))
let [groupingRun] = await stalled.tracker!.graph.read(
  line`.effect.handler=error_group .effect.target=${stalledEid}`,
)
let state = (effect: Comp) =>
  stalled.tracker!.graph.apply([{ entity: groupingRun.entity, effect }], {
    trusted: true,
  })
await state({
  error: 'temporary failure',
  next: new Date(later + 1000).toISOString(),
})
let retrying = await read(stalledWorker, `${canaryUrl}&eid=${stalledEid}`)
await state({ state: 'failed', error: 'grouping failed' })
let failedGrouping = await read(
  stalledWorker,
  `${canaryUrl}&eid=${stalledEid}`,
)
await state({ state: 'pending', error: null, next: null })
let missed = await stalledWorker.fetch(
  new Request(missingUrl, { method: 'POST' }),
)
let [report] = reports[1] ?? []
// The report reaches the tracker as a bug of its own, which owes a letter.
await stalled.ingest(reports[1])
await stalled.alarm()
standing.push(await read(stalledWorker, `${canaryUrl}&eid=${stalledEid}`))
let [opened] = await stalled.tracker!.graph.read(
  line`.bug.fault=${`tracker-deploy|${hash}`}`,
)
let filed = await stalled.tracker!.graph.read('.bug | .mail')
let late = await stalledWorker.fetch(
  new Request(missingUrl, { method: 'POST' }),
)

test('pending grouping waits for the deploy deadline regardless of its age', () => {
  equal(standing, [
    { arrived: false },
    { arrived: false },
    { arrived: true },
  ])
  equal(retrying, { arrived: false })
})
test('a failed grouping run fails its canary immediately', () => {
  equal(failedGrouping, { arrived: false, failed: true })
})
test('a missing canary is reported to the tracker with why, read there', () => {
  equal(missed.status, 200)
  equal((report.error as Comp).fault, `tracker-deploy|${hash}`)
  ok(
    String((report.exception as Comp).value).includes(
      'its grouping run is due',
    ),
  )
  ok(opened && !opened.archived)
})
test('an arrived canary is not reported missing', () => {
  equal(late.status, 409)
})
test('a grouped canary is no bug and owes no letter', () => {
  equal(filed.map((row) => row.entity.eid), [opened.entity.eid])
})

test('a deployment is its bundle and its configuration together', async () => {
  let bytes = (s: string) => new TextEncoder().encode(s)
  let code = bytes('bundle')
  let base = await fingerprint(code, bytes('MAIL_VIA = "binding"'))
  ok(base != await fingerprint(code, bytes('MAIL_VIA = "resend"')))
  ok(base != await fingerprint(bytes('bundleMAIL_VIA'), bytes(' = "binding"')))
  equal(base, await fingerprint(code, bytes('MAIL_VIA = "binding"')))
})

test('knowing a bundle hash grants no canary access', async () => {
  let { untrusted, url, sent } = setup()
  for (let path of [url, url.replace('/canary?', '/canary/missing?')]) {
    equal((await untrusted.fetch(publication(path))).status, 403)
  }
  equal(sent, [])
})
