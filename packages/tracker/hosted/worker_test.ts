// Caught Worker failures identify their runtime invocation independently of
// incoming records and retain a scrubbed request for HTTP entrypoints.
import type { Bundle, Comp } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { canaryHeaders } from './auth.ts'
import { type Env, type Stub, worker } from './worker.ts'
import { backoff } from '@yaks/durable-object'
import { type Clock, system } from '@yaks/fp'

// The worker's clock, on which a resend waits out no pause.
let instant: Clock = {
  ...system,
  after: (_ms, go) => (queueMicrotask(go), () => {}),
}

// The object's failure as its stub hands it over, its stack already said: a
// report reads the stack, and formatting a fresh one is the runtime's work,
// not what these check.
let unavailable = () =>
  Object.assign(Error('tracker object unavailable'), {
    stack: 'Error: tracker object unavailable\n    at fetch (object.ts:1:1)',
  })

let hash = 'a'.repeat(64)
let fixture = (doors: Partial<Stub> = {}, KERNEL?: Env['KERNEL']) => {
  let sent: Bundle[][] = [], behind: Promise<unknown>[] = []
  let fail = () => Promise.reject(unavailable())
  let stub: Stub = {
    fetch: fail,
    ingest: fail,
    monitor: fail,
    admitTrace: fail,
    ingestTrace: fail,
    settle: fail,
    changed: () => Promise.resolve(),
    enroll: fail,
    ...doors,
  }
  // No stub reads a ticket, so a scratch one stands in for signing: a
  // WebCrypto call, which Deno answers from a thread pool on a later turn.
  let w = worker(
    {
      BUNDLE_HASH: hash,
      KERNEL,
      CANARY_SECRET: 'canary-secret',
      TRACKER_SECRET: 'scratch',
      CF_VERSION_METADATA: { id: '00000000-0000-4000-8000-000000000012' },
      TRACKERS: { getByName: () => stub },
      ERRORS: {
        send: (rows) => {
          sent.push(rows)
          return Promise.resolve()
        },
      },
    },
    () => Promise.resolve('scratch-ticket'),
    instant,
    (work) => behind.push(work),
  )
  // What the invocations left running once they answered.
  let settled = () => Promise.all(behind)
  let check = (entrypoint: string, rows = sent.at(-1)!) => {
    let [failure, companion] = rows
    equal((failure.error as Comp).tags, {
      script: 'yak-tracker',
      version: '00000000-0000-4000-8000-000000000012',
      entrypoint,
    })
    equal(
      (failure.error as Comp).commit,
      '00000000-0000-4000-8000-000000000012',
    )
    equal(failure.during, { request: companion.entity.eid })
    equal((companion.request as Comp).route, entrypoint)
    return companion.request as Comp
  }
  return { w, check, sent, settled }
}

test('caught tracker fetch preserves its scrubbed request and origin', async () => {
  let { w, check } = fixture()
  equal(
    (await w.fetch(
      new Request(
        'https://tracker.test/query?scope=platform&token=private',
      ),
    )).status,
    503,
  )
  let request = check('fetch')
  equal(request.method, 'GET')
  equal(request.url, 'https://tracker.test/query')
})

test('tracker queue and scheduled failures identify their entrypoint', async () => {
  // The queue's failure is told to the object itself, never queued.
  let told: Bundle[][] = []
  let { w, check, sent } = fixture({
    ingest: (rows) => (told.push(rows), Promise.reject(Error('object down'))),
  })
  let retried = false
  await w.queue([{
    body: [{ entity: { eid: crypto.randomUUID() }, error: {} }],
    ack: () => {},
    retry: () => void (retried = true),
  }])
  equal([retried, told.length, sent.length], [true, 2, 0])
  check('queue', told[1])
  await throws(() => w.scheduled())
  check('scheduled')
})

// A mark, its body read again by each send, through `failures` lost or reset
// sends; what the Worker answers and how many sends the object saw.
let marked = async (failures: Error[]) => {
  let bodies: string[] = []
  let { w, sent } = fixture({
    fetch: async (request) => {
      bodies.push(await request.text())
      let failure = failures.shift()
      if (failure) throw failure
      return Response.json({ ok: true })
    },
  })
  let response = await w.fetch(
    new Request('https://tracker.test/take?scope=platform', {
      method: 'POST',
      body: '{"bug":"b"}',
    }),
  )
  return [response.status, bodies, sent.length]
}
// What a send to the object meets: its connection lost, the object reset (by
// the runtime's flag, or in words alone when its storage failed to start), the
// runtime's opaque refusal while it moves the object, and a failure no resend
// mends.
let lost = Error('Network connection lost.')
let reset = Object.assign(Error('reset'), { retryable: true })
let unstarted = Error(
  'Internal error while starting up Durable Object storage caused object ' +
    'to be reset; reference = k6485n9hkq5dtpqlkoqrhvt1',
)
let refused = Error('internal error; reference = c7hprk25808kaqd3nagvsed3')
let broken = Error('boot failed')

test('a mark lost, reset or refused on its way to the object is sent again', async () => {
  equal(await marked([lost, refused, reset, unstarted]), [
    200,
    Array(5).fill('{"bug":"b"}'),
    0,
  ])
  equal((await marked(Array(backoff.pauses.length + 1).fill(lost)))[0], 503)
  equal(await marked([broken]), [503, ['{"bug":"b"}'], 1])
})

// A deploy's canary read, through `failures` on its way to the object: what
// the Worker answers, and how many failures it reported.
let read = new Request(
  `https://tracker.test/canary?scope=platform&hash=${hash}&eid=${crypto.randomUUID()}`,
  { headers: await canaryHeaders('canary-secret', hash) },
)
let stood = async (failures: Error[]) => {
  let { w, sent } = fixture({
    fetch: (request) => {
      let failure = failures.shift()
      if (failure) return Promise.reject(failure)
      return Promise.resolve(
        Response.json(
          new URL(request.url).pathname == '/bundle' ? { hash } : [],
        ),
      )
    },
  })
  let response = await w.fetch(read)
  return [response.status, await response.json(), sent.length]
}

test("a canary's read of a moving object waits it out, unreported", async () => {
  equal(await stood([refused, lost, reset, unstarted]), [
    200,
    { arrived: false },
    0,
  ])
})

test("a canary's read refused past its last resend is reported", async () => {
  equal(
    await stood(Array(backoff.pauses.length + 1).fill(refused)),
    [503, { error: 'tracker temporarily unavailable' }, 1],
  )
})

// The minute's monitor or a queue's intake through `failures` on its way to
// the object: how many sends the object saw, and how many failures were
// reported.
let ran = async (door: 'monitor' | 'ingest', failures: Error[]) => {
  let sends = 0
  let { w, sent } = fixture({
    [door]: () => {
      sends++
      let failure = failures.shift()
      return failure ? Promise.reject(failure) : Promise.resolve()
    },
  })
  await (door == 'monitor' ? w.scheduled() : w.queue([{
    body: [{ entity: { eid: crypto.randomUUID() }, error: {} }],
    ack: () => {},
    retry: () => {},
  }])).catch(() => {})
  return [sends, sent.length]
}

test("the minute's monitor and a queue's intake wait out a moving object, unreported", async () => {
  for (let door of ['monitor', 'ingest'] as const) {
    equal(await ran(door, [lost, refused, reset, unstarted]), [5, 0])
  }
  equal(await ran('monitor', [broken]), [1, 1])
  // A failed intake is told to the object itself: a second send, none queued.
  equal(await ran('ingest', [broken]), [2, 0])
})

test("a space tracker that answers a door or takes intake joins the platform's list once", async () => {
  let enrolled: string[] = []
  let { w, settled } = fixture({
    fetch: (request) =>
      Promise.resolve(
        Response.json({}, {
          status: new URL(request.url).pathname == '/bugs' ? 200 : 403,
        }),
      ),
    ingest: () => Promise.resolve(),
    enroll: (scope) => (enrolled.push(scope), Promise.resolve()),
  })
  let [a, b, c] = [0, 1, 2].map(() => crypto.randomUUID())
  let ask = (path: string, scope: string) =>
    w.fetch(new Request(`https://tracker.test${path}?scope=${scope}`))
  await ask('/bugs', a)
  await ask('/bugs', a)
  await ask('/query', b)
  await ask('/bugs', 'platform')
  await w.queue([{
    body: [{
      entity: { eid: crypto.randomUUID() },
      error: {},
      during: { space: c },
    }],
    ack: () => {},
    retry: () => {},
  }])
  await settled()
  equal(enrolled, [a, c])
})

test('a door answers before its space joins the platform list, and reads while it joins call once', async () => {
  let calls = 0, join = () => {}
  let { w, settled } = fixture({
    fetch: () => Promise.resolve(Response.json([])),
    enroll: () => (calls++, new Promise<void>((go) => join = go)),
  })
  let scope = crypto.randomUUID()
  let ask = () =>
    w.fetch(new Request(`https://tracker.test/bugs?scope=${scope}`))
  equal((await Promise.all([ask(), ask()])).map((r) => r.status), [200, 200])
  equal((await ask()).status, 200)
  join()
  await settled()
  equal(calls, 1)
})

test('a platform object on the release before enroll is enrolled by a later request, unreported', async () => {
  let behind = true, enrolled: string[] = []
  let { w, sent, settled } = fixture({
    fetch: () => Promise.resolve(Response.json([])),
    enroll: (scope) =>
      behind
        ? Promise.reject(
          TypeError('The RPC receiver does not implement the method "enroll".'),
        )
        : (enrolled.push(scope), Promise.resolve()),
  })
  let scope = crypto.randomUUID()
  let ask = () =>
    w.fetch(new Request(`https://tracker.test/bugs?scope=${scope}`))
  await ask()
  await settled()
  behind = false
  await ask()
  await settled()
  equal([enrolled, sent.length], [[scope], 0])
})

test('the queue retries a missed Operator handoff after storing the app error', async () => {
  let events: string[] = []
  let space = crypto.randomUUID(), app = crypto.randomUUID()
  let failure = {
    entity: { eid: crypto.randomUUID() },
    during: { space, app },
    error: {},
  }
  let away = true
  let { w } = fixture({
    ingest: (rows) => {
      if (rows[0].entity.eid == failure.entity.eid) events.push('stored')
      return Promise.resolve()
    },
    enroll: () => Promise.resolve(),
  }, {
    rerun: () => Promise.resolve(),
    repair: (scope, rows) => {
      equal([scope, rows], [space, [failure]])
      events.push('repair')
      return away
        ? Promise.reject(Error('Operator unavailable'))
        : Promise.resolve()
    },
  })
  let send = () =>
    w.queue([{
      body: [failure, { entity: { eid: crypto.randomUUID() }, request: {} }],
      ack: () => events.push('ack'),
      retry: () => events.push('retry'),
    }])
  await send()
  away = false
  await send()
  equal(events, ['stored', 'repair', 'retry', 'stored', 'repair', 'ack'])
})
