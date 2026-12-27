// Platform catches deliver failures and bounded repeat counts through the
// tracker's queue interface, with invocation context kept apart.
import { clock, equal, ok, test } from '@yaks/testing'
import { type Bundle, Refused } from '@yaks/graph'
import { capture, faultOf, origin } from '@yaks/tracker/report'
import { batch } from '../../packages/tracker/hosted/queue.ts'
import {
  options as trackerOptions,
  platform,
  store as trackerStore,
  vocab as trackerVocab,
} from '../../packages/tracker/hosted/core.ts'
import { door as trackerDoor } from '../../packages/tracker/hosted/door.ts'
import { ram } from '@yaks/ram'
import { stalled } from '@yaks/workerd/stalls'
import { CallError } from '@yaks/tools/errors'
import {
  caught,
  defect,
  delivery,
  redone,
  refusing,
  responding,
  streaming,
  within,
} from '@yaks/workerd/defects'
import { reporter } from '@yaks/connector/tool-reporter'
import { Unfenced } from '@yaks/directory/directory-copy'
import { Pending } from '@yaks/api/log'
import type { Ctx } from './tools.ts'
import { Undeliverable, Unsent } from '@yaks/host/senders'
import { answered, written } from '@yaks/store/meta'
import { faults, refuse as answer } from '@yaks/api/refuse'
import { type Own, replaced, Stopped } from '@yaks/durable-object'

let recorded = () => {
  let rows: Bundle[][] = []
  let time = clock()
  let env = {
    ERRORS: {
      send: (sample: Bundle[]) => {
        rows.push(sample)
        return Promise.resolve()
      },
    },
    CF_VERSION_METADATA: { id: 'deploy' },
    ENVIRONMENT: 'staging',
  }
  return { rows, time, env }
}

// A failure with its stack already said: a report reads the stack, and
// formatting a fresh one is the runtime's work, not what these check.
let said = <E extends Error>(e: E) =>
  Object.assign(e, {
    stack: `${e.name}: ${e.message}\n    at failed (app.ts:1:1)`,
  })
let storm = said(new TypeError('storm'))

test('platform repeats reach tracker with hit counts and catch tags', async () => {
  let { rows, time, env } = recorded()
  let sink = delivery(env, time)
  let sample = () =>
    capture(storm, {
      sink,
      tags: { space: 'throwaway', app: 'probe', request_id: 'request' },
    })
  for (let i = 0; i < 7; i++) await sink(sample())
  equal(rows.length, 1)
  await time.advance(10_000)
  equal(rows.map((r) => (r[0].error as { hits?: number }).hits ?? 1), [1, 6])
  for (let sample of rows) {
    equal(batch(sample).scope, platform)
    equal(sample[0].during, undefined)
    equal((sample[0].error as { tags: unknown }).tags, {
      space: 'throwaway',
      app: 'probe',
      request_id: 'request',
    })
  }
})

let reused = Error('reused error')
// Stack capture belongs to the input fixture, rather than the repeat counter.
void reused.stack

let request = new Request('https://yaks.app/mcp?token=secret', {
  method: 'POST',
  headers: { authorization: 'secret' },
  body: 'secret',
})
test('nested catches retain runtime origin and its request companion', async () => {
  let { rows, time, env } = recorded()
  await within(
    env,
    {},
    () => {
      return within(env, { tool: 'inspect' }, () => {
        caught(reused, { request: 'tool catch' })
      })
    },
    time,
    { origin: origin('yak', 'deploy', 'gateway fetch', request) },
  )
  let [error, http] = rows[0]
  equal((error.error as { tags: unknown }).tags, {
    script: 'yak',
    version: 'deploy',
    entrypoint: 'gateway fetch',
    tool: 'inspect',
    request: 'tool catch',
  })
  equal(error.during, { request: http.entity.eid })
  equal(http.request, {
    method: 'POST',
    url: 'https://yaks.app/mcp',
    route: 'gateway fetch',
    status: undefined,
    ms: undefined,
    agent: undefined,
  })
})

test('a slow service is a warning, counted once per invocation in a row of its own', async () => {
  let { rows, time, env } = recorded()
  for (let i = 0; i < 4; i++) {
    await within(env, { request_id: 'invocation' }, () => {
      caught(new Unsent('voip.ms is slow to answer getSubAccounts'), {})
    }, time)
  }
  equal(rows.length, 1)
  await time.advance(10_000)
  equal(rows.length, 2)
  equal((rows[0][0].error as { level: string }).level, 'warning')
  equal((rows[1][0].error as { hits: number }).hits, 3)
})

test('a caught failure counts once per invocation, and refusals and stopped stores stay back', async () => {
  let { rows, time, env } = recorded()
  let error = reused
  // A stopped store's answer, as a kernel call to it relays it (preview.ts).
  let stop = await answered(answer(new Stopped(42_000, 'written')))
  for (let i = 0; i < 4; i++) {
    await within(env, { request_id: 'invocation' }, () => {
      caught(new Refused('no'), {})
      caught(stop, { request: 'draft notice' })
      defect(error, { store: 'ada/notes' })
      caught(error, { request: 'outer catch' })
    }, time)
  }
  equal(rows.length, 1)
  await time.advance(10_000)
  equal(rows.length, 2)
  equal((rows[1][0].error as { hits: number }).hits, 3)
  equal(rows[0][0].error, {
    at: (rows[0][0].error as { at: string }).at,
    level: 'error',
    commit: 'deploy',
    environment: 'staging',
    tags: { request_id: 'invocation', store: 'ada/notes' },
  })
  ok(rows.every((r) => batch(r).scope == platform))
})

test('a recipient the provider refused is no defect, and a refused key is', async () => {
  let { rows, time, env } = recorded()
  let told = (cause: Error, words: string) =>
    said(new Error(words, { cause: said(cause) }))
  await within(env, {}, () => {
    defect(told(new Undeliverable('Not accepted.'), 'refused recipient'), {})
    defect(told(new Unsent('Paused.'), 'refused key'), {})
  }, time)
  equal(
    rows.flat().flatMap((row) =>
      row.exception ? [(row.exception as { value: string }).value] : []
    ),
    ['refused key'],
  )
})

test('a door keeps a refusal, a hung-up caller or relayed answer at its status and throws its own failure on, each reported once', async () => {
  let { rows, time, env } = recorded()
  let door = (e: unknown) => {
    try {
      return refusing(e, { request: 'door' })
    } catch (thrown) {
      caught(thrown, { request: 'entry' })
      return thrown
    }
  }
  let broke = said(new TypeError('fell over'))
  let answers = await within(env, {}, () =>
    [
      new Refused('no'),
      new CallError('missing', 'no such product'),
      Object.assign(new Error('relayed'), { status: 403 }),
      Object.assign(new Error('stalled'), { name: 'Refused', status: 503 }),
      new Pending('kept'),
      new TypeError(
        "Can't read from request stream because client disconnected.",
      ),
      said(Object.assign(new Error('store fell over'), { status: 500 })),
      broke,
    ].map(door), time)
  equal(answers, [400, 404, 403, 503, 202, 499, 500, broke])
  equal(
    rows.map(([row]) => [
      (row.exception as { value: string }).value,
      (row.error as { tags: unknown }).tags,
    ]),
    [
      ['store fell over', { request: 'door' }],
      ['fell over', { request: 'door' }],
    ],
  )
})

// A tool that hands on its store's kept write answered its caller
// (@yaks/mcp `accepted`); a tool that broke is filed with its tool's tags.
test('a connector files a broken tool and never a kept write', async () => {
  let { rows, time, env } = recorded()
  let report = reporter({} as Ctx, 'claude')
  await within(env, {}, async () => {
    await report(new Pending('kept'), undefined, 'app_errors')
    await report(
      new CallError('missing', 'no such app'),
      undefined,
      'app_errors',
    )
    await report(new Error('broke'), undefined, 'app_errors')
  }, time)
  equal(
    rows.map(([row]) => (row.exception as { value: string }).value),
    ['broke'],
  )
})

test('expired serving fence retries file on one fault across writers', async () => {
  let { rows, time, env } = recorded()
  for (let writer of ['Directory write', 'App write', 'Mover']) {
    await within(env, {}, () => caught(new Unfenced(writer), { writer }), time)
    await time.advance(10_000)
  }
  let samples = rows.map(([row]) => row)
  equal(samples.length, 3)
  equal(new Set(samples.map(faultOf)).size, 1)
  equal(samples.map((row) => (row.exception as { value: string }).value), [
    'Directory write lost its serving fence',
    'App write lost its serving fence',
    'Mover lost its serving fence',
  ])
})

test('a failure one object answers another with is filed once, where it was caught, and the caller files its own', async () => {
  let { rows, time, env } = recorded()
  let stop = faults((error, where) => caught(error, { request: where }))
  try {
    // A store's write catch (@yaks/api `applier`), answered to its caller.
    let filed = await within(env, {}, () => {
      let lost = said(new Error('Directory write lost its serving fence'))
      caught(lost, { request: 'write' })
      return answer(lost)
    }, time)
    let unfiled = Response.json({ error: 'Error', message: 'fell over' }, {
      status: 502,
    })
    await within(env, {}, async () => {
      for (let said of [filed, unfiled]) {
        caught(await written(said).catch((e) => e), { request: 'answered' })
      }
      caught(said(new TypeError('the wake fell over')), { request: 'wake' })
    }, time)
  } finally {
    stop()
  }
  equal(
    rows.map(([row]) => [
      (row.exception as { value: string }).value,
      (row.error as { tags: { request: string } }).tags.request,
    ]),
    [
      ['Directory write lost its serving fence', 'write'],
      ['fell over', 'answered'],
      ['the wake fell over', 'wake'],
    ],
  )
})

// An error as the runtime hands it to a calling Worker: a new object with the
// thrown one's words and own properties, marked remote, without its stack.
let across = (thrown: Error): Error => {
  let own = Object.getOwnPropertyNames(thrown)
    .filter((name) => name != 'stack' && name != 'message')
    .map((name) => [name, Reflect.get(thrown, name)])
  return Object.assign(new Error(thrown.message), Object.fromEntries(own), {
    remote: true,
    stack: `Error: ${thrown.message}`,
  })
}
let throws = (
  { env, time }: Pick<ReturnType<typeof recorded>, 'env' | 'time'>,
  script: string,
  error: Error,
): Promise<Error> =>
  within(env, { script, request: 'fetch' }, () => Promise.reject(error), time)
    .catch((e) => e)

test('a failure thrown to another Worker is one occurrence, which that Worker joins', async () => {
  let at = recorded()
  let thrown = await throws(at, 'inner', said(new Error('crossed once')))
  await throws(at, 'outer', across(thrown))
  let [[occurrence], [joined]] = at.rows
  equal(at.rows.length, 2)
  equal(joined.entity.eid, occurrence.entity.eid)
  equal([!!joined.error, !!joined.exception], [false, false])
  let { items } = joined.breadcrumbs as {
    items: { category: string; message: string }[]
  }
  equal(items.map(({ category, message }) => [category, message]), [
    ['worker', 'outer fetch'],
  ])
})

test('a failure its Worker never filed is filed by the caller', async () => {
  let at = recorded()
  await throws(at, 'outer', across(new Error('died unheard')))
  equal(at.rows.map(([row]) => !!row.error), [true])
})

test('a kill crossing Workers is filed whole by both, as one occurrence of one fault', async () => {
  let at = recorded()
  let kill = new Error(
    "Durable Object's isolate exceeded its memory limit and was reset.",
  )
  let thrown = await throws(at, 'inner', said(kill))
  await at.time.advance(10_000)
  await throws(at, 'outer', across(thrown))
  let [[first], [second]] = at.rows
  equal([!!first.error, !!second.error], [true, true])
  equal(second.entity.eid, first.entity.eid)
  equal(faultOf(second), faultOf(first))
})

// What an instance the runtime moved meets is its replacement's to redo; the
// same words reaching a live object or the Worker are a call out of retries.
let GONE =
  'Connection closed: this Durable Object instance is no longer active. Reconnect or retry the request.'
let CODE = 'Durable Object reset because its code was updated.'
let LOST = 'Network connection lost.'
let KILL = "Durable Object's isolate exceeded its memory limit and was reset."
let TIMEOUT =
  'Durable Object storage operation exceeded timeout which caused object to be reset.'
// An instance's storage. One reset for a deploy refuses writes and still
// answers reads; one no longer active refuses both.
let refuse = (words: string) => {
  let error = new Error(words)
  return (): never => {
    throw error
  }
}
let storage = (write = () => {}, read: () => unknown = () => []): Own => ({
  sql: { exec: read },
  transactionSync: (body) => (write(), body()),
})

let resets = [GONE, CODE, LOST, TIMEOUT].map((words) => new Error(words))
let resetCases: [string, Own | undefined, boolean[]][] = [
  [
    'a moved instance reports none of its resets; a live caller and our own reset do',
    storage(refuse(CODE)),
    [true, true, true, false],
  ],
  [
    'an unreadable moved instance reports none of its resets',
    storage(undefined, refuse(GONE)),
    [true, true, true, false],
  ],
  [
    'an instance whose storage connection was lost reports none of its resets',
    storage(undefined, refuse(LOST)),
    [true, true, true, false],
  ],
  [
    'an instance killed for memory reports none of the resets that follow',
    storage(refuse(KILL), refuse(LOST)),
    [true, true, true, false],
  ],
  ['a live instance reports each reset', storage(), [
    false,
    false,
    false,
    false,
  ]],
  ['a caller outside an instance reports each reset', undefined, [
    false,
    false,
    false,
    false,
  ]],
]
for (let [name, instance, expected] of resetCases) {
  test(name, () => {
    equal(
      resets.map((error) =>
        redone(error, instance && (() => replaced(instance)))
      ),
      expected,
    )
  })
}

test('the kill itself is reported by the instance it killed', () => {
  let killed = storage(refuse(KILL), refuse(LOST))
  equal(redone(new Error(KILL), () => replaced(killed)), false)
})

test('an object killed for memory fails before its own report is taken', async () => {
  let told = async (gone: boolean) => {
    let { time, env } = recorded()
    let stuck = { ...env, ERRORS: { send: () => new Promise<void>(() => {}) } }
    let said: string | undefined
    void within(stuck, {}, () => Promise.reject(new Error(KILL)), time, {
      replaced: () => gone,
    }).catch((e: Error) => said = e.message)
    await time.advance(0)
    return said
  }
  equal(await told(true), KILL)
  // A live object relaying another's kill still sends its report first.
  equal(await told(false), undefined)
})

test('a local runtime reset is retried even if the alarm’s storage still answers', () => {
  let error = Object.assign(new Error(CODE), { durableObjectReset: true })
  let live = () => false
  equal(redone(error, live), true)
  equal(redone(error, undefined), false)
  equal(redone(Object.assign(error, { remote: true }), live), false)
})

test('parallel invocation tags remain isolated and escaping failures reach tracker', async () => {
  let { rows, time, env } = recorded()
  let resume = Promise.withResolvers<void>()
  let first = within(env, { request_id: 'first' }, async () => {
    await resume.promise
    caught(Error('first failure'), { request: 'first catch' })
  }, time)
  let second = within(env, { request_id: 'second' }, () => {
    resume.resolve()
    return Promise.reject(Error('second failure'))
  }, time)
  let results = await Promise.allSettled([first, second])
  equal(results.map((r) => r.status), ['fulfilled', 'rejected'])
  equal(rows.map((r) => (r[0].error as { tags: unknown }).tags), [
    { request_id: 'first', request: 'first catch' },
    { request_id: 'second' },
  ])
})

test('a report its queue never takes holds the answer for 10 s, not for good', async () => {
  let { time, env } = recorded()
  let stuck = { ...env, ERRORS: { send: () => new Promise<void>(() => {}) } }
  let got: string | undefined
  let answer = within(stuck, {}, () => {
    caught(storm, { request: 'stuck queue' })
    return Promise.resolve('answered')
  }, time).then((answer) => got = answer)
  await time.advance(9_000)
  equal(got, undefined)
  await time.advance(1_000)
  equal(await answer, 'answered')
})

// A Worker whose tracker queue never takes a report, beside the tracker's own
// signed door. `late` is what the queue was sent and may still deliver.
let stuckQueue = () => {
  let secret = 'fixture', late: Bundle[][] = [], kept: Promise<void>[] = []
  let intake = trackerStore(ram(trackerVocab, trackerOptions), {
    sink: () => {},
  })
  let env = {
    ...recorded().env,
    ERRORS: {
      send: (rows: Bundle[]) => {
        late.push(rows)
        return new Promise<void>(() => {})
      },
    },
    // The door takes a version only by its id, as the runtime names one.
    CF_VERSION_METADATA: { id: crypto.randomUUID() },
    TRACKER: { fetch: trackerDoor(intake, platform, secret) },
    TRACKER_SECRET: secret,
  }
  let errors = async () =>
    (await intake.graph.read('.error *')).map((row) =>
      row.error as { fault?: string; tags: unknown }
    )
  // The ticket is signed by this clock and read by the door's own.
  return { env, intake, late, kept, errors, time: clock(Date.now()) }
}

let unsent = stuckQueue()
test('a report its queue never takes is filed once through the tracker’s door', async () => {
  let { env, intake, late, kept, errors, time } = unsent
  let answer = within(
    env,
    { store: 'ada/vale' },
    () => {
      caught(storm, { request: 'stuck queue' })
      return Promise.resolve('answered')
    },
    time,
    { retain: (work) => void kept.push(work) },
  )
  await time.advance(10_000)
  equal(await answer, 'answered')
  await Promise.all(kept)
  let filed = [{ store: 'ada/vale', request: 'stuck queue' }]
  equal((await errors()).map((error) => error.tags), filed)
  // The queue delivers it after all.
  for (let rows of late) await intake.ingest(rows)
  equal((await errors()).map((error) => error.tags), filed)
})

let restarting = stuckQueue()
test('a stall’s report its queue never takes is filed through the tracker’s door', async () => {
  let { env, errors, time } = restarting
  let filing = within(env, {}, () =>
    stalled(storm, {
      fault: 'store stalled',
      call: 'ERRORS.send',
      key: undefined,
      tags: { store: 'ada/vale' },
    }, time), time)
  await time.advance(1_000)
  await filing
  equal((await errors()).map(({ fault, tags }) => ({ fault, tags })), [{
    fault: 'store stalled',
    tags: { store: 'ada/vale', call: 'ERRORS.send' },
  }])
})

test('an internal buffered response keeps native cache clone cancellation', async () => {
  let answer = await responding(
    () => Promise.resolve(new Response('not found', { status: 404 })),
    {},
  )
  let cached = answer.clone()
  await answer.body!.cancel()
  equal(await cached.text(), 'not found')
})

for (let queued of [false, true]) {
  test(`cancelling a storage read reports no failure with a chunk ${queued ? 'queued' : 'pending'}`, async () => {
    let { rows, time, env } = recorded()
    let reading = Promise.withResolvers<void>()
    let into!: ReadableStreamDefaultController<Uint8Array>
    let reason: unknown
    let source = new ReadableStream<Uint8Array>({
      start: (controller) => into = controller,
      pull: () => reading.resolve(),
      cancel: (why) => {
        reason = why
      },
    }, { highWaterMark: 0 })
    let body = within(
      env,
      { request: 'Files fetch' },
      () => streaming(source),
      time,
    )
    await reading.promise
    if (queued) into.enqueue(new Uint8Array([1]))
    await body.cancel('client left')
    equal(reason, 'client left')
    equal(rows, [])
  })
}

test('a storage stream failure still reaches the tracker and its reader', async () => {
  let { rows, time, env } = recorded()
  let error = said(new Error('storage failed'))
  let source = new ReadableStream<Uint8Array>({
    pull: (controller) => controller.error(error),
  }, { highWaterMark: 0 })
  let body = within(
    env,
    { request: 'Files fetch' },
    () => streaming(source),
    time,
  )
  equal(await body.getReader().read().catch((why) => why), error)
  equal(rows.length, 1)
  equal((rows[0][0].exception as { value: string }).value, 'storage failed')
})

test('a kill for the limits is one fault per script and path it killed', async () => {
  let { rows, env } = recorded()
  let kill = (script: string, method: string, url: string) =>
    within(
      env,
      {},
      () =>
        defect(
          Object.assign(Error(KILL), {
            stack: 'Error\n    at vacated (chunk-RPXJUGDA-CzRc7Naa.js:1:1224)',
          }),
          {},
        ),
      undefined,
      {
        origin: origin(
          script,
          'deploy',
          `${script} fetch`,
          new Request(url, { method }),
        ),
      },
    )
  kill('yak-builder', 'POST', 'https://builder/operator/receive')
  kill('yak-store', 'GET', 'http://store/query?q=.session')
  kill('yak-store', 'GET', 'http://store/query?q=.coloring_runtime')
  kill(
    'yak-store',
    'POST',
    'http://store/recover/8dc1d4c1-345c-411d-b0e7-75100d6a8236',
  )
  await Promise.resolve()
  let words =
    "reset:durable object's isolate exceeded its memory limit and was reset."
  equal(
    rows.flat().filter((row) => row.exception).map((row) =>
      (row.error as { fault?: string }).fault
    ),
    [
      `${words} in yak-builder POST /operator/receive`,
      // The second listing keys the same, so its window holds it as a repeat.
      `${words} in yak-store GET /query`,
      `${words} in yak-store POST /recover/#`,
    ],
  )
})

test('a reset out of retries is one fault per wording, whichever caller and deploy it names', async () => {
  let { rows, env } = recorded()
  let fails = (words: string, stack: string) =>
    within(env, {}, () => defect(Object.assign(Error(words), { stack }), {}))
  let NEWER = 'Durable Object reset because a newer deploy reached it: '
  fails(
    `${NEWER}8dc1d4c1-345c-411d-b0e7-75100d6a8236`,
    'Error\n    at async kernel-dSEYHG67.js:1233:7484',
  )
  fails(
    `${NEWER}7dde2b40-bcb0-4118-899b-859f59b93666`,
    'Error\n    at fetch (kernel-aaaaaaaa.js:9:9)',
  )
  fails(CODE, 'Error\n    at async kernel-dSEYHG67.js:1:1')
  fails(LOST, 'Error\n    at execute (kernel-CtzHyLJm.js:111:9375)')
  fails(LOST, 'Error\n    at answered (kernel-CtzHyLJm.js:135:128)')
  fails('boom', 'Error\n    at async kernel-dSEYHG67.js:1:1')
  await Promise.resolve()
  equal(
    rows.flat().filter((row) => row.exception).map((row) =>
      (row.error as { fault?: string }).fault
    ),
    [
      'reset:durable object reset because a newer deploy reached it: #',
      'reset:durable object reset because its code was updated.',
      'reset:network connection lost.',
      undefined,
    ],
  )
})
