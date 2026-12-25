import { PLATFORM_OBJECT } from './machine.ts'
import { line } from '@yaks/query'
import { system } from '@yaks/fp'
import { BucketUnavailable } from '@yaks/blob'
// The clock, as every store now keeps it (D-37562): a wake row is owed at an
// instant, a write to one arms the object's own alarm, and the alarm fires
// what is due and comes back for the next. There is no heartbeat to drive, so
// a test names the instant it wants the tick read at — which is what the
// runtime's `alarm()` does with the present one.
import { assert, assertEquals } from '@std/assert'
import type { Bound, Bundle } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { clock, test, until } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { Store } from './graph.ts'
import { platform, state } from './testing.ts'
import { meta } from './speaks.ts'
import type { Wake } from './wake.ts'
import type { Load } from '@yaks/host'
import { directoryConfig } from './config.ts'
import { load } from './load.ts'
import { API } from '@yaks/cloudflare/analytics'
import { GIT, GIT_STORE } from '@yaks/platform/door'
import { storeOf } from './speaks.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import type { Env } from './env.ts'
import { MORE, reporting, resumed, STEP, STUCK } from './wake.ts'
import { Unavailable } from '@yaks/cloudflare/api'
import { appStore, storeName } from './directory.ts'
import { trash, trashSpace, untrash, untrashSpace } from './erase.ts'
import { ADA, platform as probe, seeded } from './serving-probe.ts'

let at = (time: string) => Date.parse(`2026-09-07T${time}:00Z`)
let iso = (time: string) => new Date(at(time)).toISOString()
let wake = async (env: ReturnType<typeof platform>['env'], eid: string) =>
  (await meta(env).query(line`.entity.eid=${eid}`))[0] as Wake
// The directory's own object, awake: the platform deploys it ahead of the
// first read through its door (testing.ts), which names it. Deploying it again
// here would be a second pass, owing planner statistics for every table the
// first one filled, which the first alarm then analyzes.
let directory = async (p: ReturnType<typeof platform>) => {
  await meta(p.env).query('.wake')
  await p.settled()
  return p.object(PLATFORM_OBJECT)
}
// The bell, as the runtime rings it: the alarm is cleared on delivery, and
// what the object arms afterwards is the next instant it owes.
let ring = async (p: ReturnType<typeof platform>, name = PLATFORM_OBJECT) => {
  await p.states.get(name)!.storage.deleteAlarm()
  await p.object(name).alarm()
}

test(
  'a wake fires in the store that holds it and its rule receives the tick instant',
  async () => {
    let seen: Bound[] = []
    let configured = { use: 'fixture', words: [] }
    let fixture: Load = (async (plugin, facet) => {
      if (plugin != 'fixture') return await load(plugin, facet)
      return facet == 'graph'
        ? {
          plugins: () => [{
            name: 'fixture',
            rules: [{
              phase: 'effect',
              match: '.wake, *fired, .doc, doc.title=fixture, #Now',
              run: (row) => {
                seen.push(row)
                return undefined
              },
            }],
          }],
        }
        : null
    }) as Load
    directoryConfig.plugins!.push(configured)
    try {
      let p = platform('wake fixture', {
        CLOCK: { ...system, now: () => at('09:00') },
      })
      let ctx = state(PLATFORM_OBJECT)
      let store = p.register(
        PLATFORM_OBJECT,
        ctx,
        () => new Store(ctx, p.env, undefined, undefined, fixture),
      )
      await store.fetch(
        new Request('http://store/vocab', {
          method: 'POST',
          headers: { 'x-store': PLATFORM_STORE, 'x-yak-kernel': '1' },
          body: '{}',
        }),
      )
      await meta(p.env).apply([{
        entity: { eid: 'fixture-wake' },
        wake: { at: iso('09:00'), every: '30m' },
        doc: { title: 'fixture' },
      }, {
        entity: { eid: 'fixture-paused' },
        wake: { at: null, every: '30m' },
      }])
      assertEquals(seen.length, 0)
      await store.tick(at('09:05'))
      await p.settled()
      assertEquals(seen.length, 1)
      assertEquals((await wake(p.env, 'fixture-paused')).wake.at, undefined)
      assertEquals(seen[0].Now.at, iso('09:05'))
      assertEquals(seen[0].fired, { at: iso('09:05') })
      assertEquals(seen[0].wake, {
        at: iso('09:30'),
        every: '30m',
      })
      // The same instant again takes the occurrence it already took, and a
      // patch that is not a firing is not one.
      await store.tick(at('09:05'))
      await meta(p.env).apply([{
        entity: { eid: 'fixture-wake' },
        wake: { note: 'same occurrence' },
      }])
      assertEquals(seen.length, 1)
      await store.tick(at('09:35'))
      await p.settled()
      assertEquals(seen.length, 2)
      assertEquals(seen[1].fired, { at: iso('09:35') })
    } finally {
      directoryConfig.plugins!.splice(
        directoryConfig.plugins!.indexOf(configured),
        1,
      )
    }
  },
)

test('seeded wake rows survive a directory restart without rewinding or resuming', async () => {
  let p = platform('wake restart')
  let store = await directory(p)
  let planted = await meta(p.env).query('.wake')
  let ids = planted.map((row) => row.entity.eid).sort()
  assert(ids.includes('yak-meter'))
  assert(ids.includes('yak-trash'))
  assert(ids.includes('yak-git'))
  // A recurring seed with no first instant is owed one, and it is ahead.
  let meter = await wake(p.env, 'yak-meter')
  assert(Date.parse(meter.wake.at!) > Date.now())
  await meta(p.env).apply([{
    entity: { eid: 'yak-trash' },
    wake: { at: null, note: 'paused by the owner' },
  }])
  // The object goes and comes back: the rows are the storage's, and the seed
  // pass finds them already there.
  store = new Store(p.states.get(PLATFORM_OBJECT)!, p.env)
  p.env.STORE = {
    idFromName: (n) => n,
    get: () => ({ fetch: (req: Request) => store.fetch(req) }),
  } as typeof p.env.STORE
  assertEquals((await wake(p.env, 'yak-trash')).wake?.at, undefined)
  assertEquals(
    (await wake(p.env, 'yak-trash')).wake?.note,
    'paused by the owner',
  )
  assertEquals(
    (await meta(p.env).query('.wake')).map((row) => row.entity.eid).sort(),
    ids,
  )
})

test('a job is marked begun on its row while it runs, and cleared after', async () => {
  let marks: unknown[] = []
  let META = {
    apply: (b: Bundle[], headers?: Record<string, string>) => {
      assertEquals(headers, KERNEL)
      marks.push(b[0].sweep)
      return Promise.resolve(b)
    },
  }
  let row = {
    entity: { eid: 'yak-trash' },
    sweep: { kind: 'trash' },
    wake: { every: '@daily' },
  }
  await reporting({ META } as unknown as Env, row, () => {
    assertEquals(marks.length, 1)
    return Promise.resolve()
  })
  assert((marks[0] as { began: string }).began)
  assertEquals(marks[1], { began: null, since: null, reported: null })
})

// A day with more to do than one alarm can hold: the run is told when it has
// gone a step, and one that stops there fires its row again, unless paused.
let stepped = async (wake: Record<string, unknown>, answer: unknown) => {
  let writes: Bundle[] = []
  let META = {
    apply: (b: Bundle[]) => (writes.push(b[0]), Promise.resolve(b)),
  }
  let row = { entity: { eid: 'yak-trash' }, sweep: { kind: 'trash' }, wake }
  let now = at('04:20'), told: boolean[] = []
  await reporting({ META } as unknown as Env, row, (spent) => {
    told.push(spent())
    now += STEP
    told.push(spent())
    return Promise.resolve(answer)
  }, () => now)
  return { told, ended: writes[1] }
}

test('a run with more to do than a step stops, and its row fires again', async () => {
  let every = '20 4 * * *'
  let more = await stepped({ at: iso('04:20'), every }, MORE)
  assertEquals(more.told, [false, true])
  assertEquals(more.ended.sweep, { began: null, since: null, reported: null })
  assert((more.ended.wake as { at: string }).at)
  assertEquals(
    (await stepped({ at: iso('04:20'), every }, 3)).ended.wake,
    undefined,
  )
  assertEquals(
    (await stepped({ at: null, every }, MORE)).ended.wake,
    undefined,
  )
})

// A remake's row is one per release: spent once its run finishes, it is
// deleted, so the rows every alarm reads stay the ones still owed.
test('a one-shot row is deleted once its run finishes, and kept while it has more', async () => {
  assertEquals((await stepped({ at: null }, undefined)).ended, {
    entity: { eid: 'yak-trash' },
    $delete: true,
  })
  assert(((await stepped({ at: null }, MORE)).ended.wake as { at: string }).at)
})

// A run Cloudflare could not answer through every resend, on a row holding
// `sweep`, at `now`: the marks it ends with, and what it reported.
let down = new Unavailable(
  'analytics: HTTP 500: Internal authentication error',
)
let ran = async (
  sweep: Record<string, string | null>,
  now: number,
  run: () => Promise<unknown> = () => Promise.reject(down),
) => {
  let ended: unknown
  let reported: [string, string?][] = []
  let META = {
    apply: (b: Bundle[]) => (ended = b[0].sweep, Promise.resolve(b)),
  }
  let row = {
    entity: { eid: 'yak-kills' },
    sweep: { kind: 'kills', ...sweep },
    wake: { every: '@hourly' },
  }
  let warn = console.warn
  console.warn = () => {}
  try {
    await reporting({ META } as unknown as Env, row, run, () => now, (_, e) => {
      let { message, cause } = e as Error
      reported.push([message, (cause as Error | undefined)?.message])
      return Promise.resolve()
    }).catch(() => {})
  } finally {
    console.warn = warn
  }
  return { ended, reported }
}

test('a run Cloudflare could not answer is reported once no run has finished for STUCK, once', async () => {
  let began = iso('05:00'), since = new Date(at('05:00') - STUCK).toISOString()
  // Inside the allowance it starts or continues the streak, and says nothing.
  assertEquals(await ran({}, at('05:00')), {
    ended: { began: null, since: began, reported: null },
    reported: [],
  })
  // Once no run has finished for STUCK, it is reported with its cause.
  assertEquals(await ran({ since }, at('05:00')), {
    ended: { began: null, since, reported: began },
    reported: [[
      `wake kills: no run has finished since ${since}; ` +
      `the run begun ${began} was not answered`,
      down.message,
    ]],
  })
  // Reported, it says nothing more; a run that finishes ends the streak.
  let told = { since, reported: began }
  assertEquals((await ran(told, at('05:05'))).reported, [])
  assertEquals(
    (await ran(told, at('05:10'), () => Promise.resolve())).ended,
    { began: null, since: null, reported: null },
  )
  // Any other failure is reported at once.
  let refused = () => Promise.reject(new Error('analytics: HTTP 403'))
  assertEquals((await ran({}, at('05:00'), refused)).reported, [[
    'analytics: HTTP 403',
    undefined,
  ]])
})

// A one-shot row whose run was not answered, after a streak begun at
// `since`: the instant it is armed to run again, if any.
let retried = async (since: string, wake: Record<string, unknown>) => {
  let writes: Bundle[] = []
  let META = {
    apply: (b: Bundle[]) => (writes.push(b[0]), Promise.resolve(b)),
  }
  let row = {
    entity: { eid: 'remake-1' },
    sweep: { kind: 'remake', since },
    wake,
  }
  let warn = console.warn
  console.warn = () => {}
  try {
    await reporting(
      { META } as unknown as Env,
      row,
      () => Promise.reject(down),
      () => at('05:00'),
      () => Promise.resolve(),
    )
  } finally {
    console.warn = warn
  }
  return (writes.at(-1)!.wake as { at?: string } | undefined)?.at
}

test('an unanswered one-shot runs again, later the longer it has gone unanswered', async () => {
  let after = (minutes: number) =>
    retried(new Date(at('05:00') - minutes * 60_000).toISOString(), {
      at: null,
    })
  assertEquals(
    await retried(iso('05:00'), { at: null }),
    '2026-09-07T05:00:30.000Z',
  )
  assertEquals(await after(2), '2026-09-07T05:02:00.000Z')
  assertEquals(await after(40), '2026-09-07T05:05:00.000Z')
  // A recurring job's next run is its next instant.
  assertEquals(
    await retried(iso('05:00'), { at: null, every: '0 * * * *' }),
    undefined,
  )
})

test('a job whose R2 retries ran out reports a lasting outage once with its cause', async () => {
  let error = new Error(
    'head: We encountered an internal error. Please try again. (10001)',
  )
  let run = () => Promise.reject(new BucketUnavailable(error))
  let began = iso('05:00'), since = new Date(at('05:00') - STUCK).toISOString()
  assertEquals((await ran({}, at('05:00'), run)).reported, [])
  let lasted = await ran({ since }, at('05:00'), run)
  assertEquals(lasted.reported.length, 1)
  assertEquals(lasted.reported[0][1], error.message)
  assertEquals(
    (await ran({ since, reported: began }, at('05:05'), run)).reported,
    [],
  )
  assertEquals(
    (await ran(
      {},
      at('05:00'),
      () => Promise.reject(new Error('other: HTTP 500')),
    )).reported,
    [['other: HTTP 500', undefined]],
  )
})

// The runtime moved the directory to a new instance in the middle of its
// hourly reading and retried the alarm on the new one. The reading's
// occurrence was spent, so that retry is what runs it again. A move is
// expected and says nothing; a job no run has finished for `STUCK` does.
// `resumed` over a directory holding one meter row, as the alarm calls it.
let BORN = at('06:00')
let died = async (
  sweep: { began: string; since?: string | null },
  wake: { at: string | null; every?: string } = { at: iso('05:00') },
  deployed: number | null = null,
) => {
  let row: Bundle = {
    entity: { eid: 'yak-meter' },
    sweep: { kind: 'meter', ...sweep },
    wake,
  }
  let writes: Bundle[] = []
  let reported: string[] = []
  let graph = {
    read: () => Promise.resolve([row]),
    apply: (b: Bundle[]) => (writes.push(...b), Promise.resolve(b)),
  }
  await resumed(
    graph as never,
    BORN,
    (_job, e) => (reported.push(e.message), Promise.resolve()),
    deployed,
  )
  return { writes, reported }
}

test('a job its instance died in runs again at the next alarm, reported once stuck', async () => {
  let began = iso('05:55'), since = new Date(BORN - STUCK).toISOString()
  // A death inside the streak's allowance says nothing, and fires the job now.
  let quiet = await died({ began })
  assertEquals(quiet.reported, [])
  assertEquals(quiet.writes[0].sweep, { began: null, since: began })
  assert((quiet.writes[0].wake as { at: string }).at)
  // Once no run has finished for STUCK, it is reported.
  let stuck = await died({ began, since })
  assertEquals(stuck.reported, [
    `wake meter: no run has finished since ${since}; ` +
    `the run begun ${began} died unfinished`,
  ])
  assertEquals(stuck.writes[0].sweep, { began: null, since })
  // A deploy inside the allowance starts it over: the burst killed the run.
  let burst = await died({ began, since }, undefined, at('05:50'))
  assertEquals(burst.reported, [])
  assertEquals(burst.writes[0].sweep, { began: null, since })
  // A run this incarnation began is still going, and a paused job stays so.
  assertEquals((await died({ began: iso('06:01') })).writes, [])
  let paused = await died({ began }, { at: null, every: 'daily' })
  assertEquals(paused.writes[0].wake, undefined)
  // A one-shot wake's firing cleared its `at`; the run it died in fires again.
  let once = await died({ began }, { at: null })
  assert((once.writes[0].wake as { at: string }).at)
})

test('the meter wake owes one reading, up to the hour it fired', async () => {
  let asked: Record<string, unknown>[] = []
  let fetch = globalThis.fetch
  globalThis.fetch = (url, init) => {
    assertEquals(url, `${API}/graphql`)
    asked.push(JSON.parse(String(init?.body)).variables)
    return Promise.resolve(
      Response.json({ data: { viewer: { accounts: [] } } }),
    )
  }
  try {
    let now = at('04:55')
    let p = platform('meter wake', {
      CF_ANALYTICS_TOKEN: 'test',
      CLOCK: { ...system, now: () => now },
    })
    let store = await directory(p)
    // The hour this test means, said outright: the seed plants the next real
    // one, and what is being proved is the firing, not the calendar.
    await meta(p.env).apply([{
      entity: { eid: 'yak-meter' },
      wake: { at: iso('05:00'), every: '@hourly' },
    }])
    await store.tick(now)
    await p.settled()
    assertEquals(asked.length, 0)
    now = at('05:00')
    await store.tick(now)
    await p.settled()
    assertEquals(asked.length, 1)
    assertEquals(asked[0].until, iso('05:00'))
    let row = await wake(p.env, 'yak-meter')
    assertEquals(row.fired, { at: iso('05:00') })
    assertEquals(row.wake?.at, iso('06:00'))
    await store.tick(now)
    await p.settled()
    assertEquals(asked.length, 1)
  } finally {
    globalThis.fetch = fetch
  }
})

test('the kills wake owes the directory a run that reads on from the last one', async () => {
  let asked: { since: string; until: string }[] = []
  let fetch = globalThis.fetch
  globalThis.fetch = (url, init) => {
    if (url != `${API}/graphql`) return fetch(url, init)
    asked.push(JSON.parse(String(init?.body)).variables)
    return Promise.resolve(
      Response.json({ data: { viewer: { accounts: [] } } }),
    )
  }
  try {
    let p = platform('kills wake', { CF_ANALYTICS_TOKEN: 'test' })
    await directory(p)
    let through = new Date(Date.now() - 3_600_000).toISOString()
    await meta(p.env).apply([{
      entity: { eid: 'yak-kills' },
      sweep: { through },
      fired: { at: new Date().toISOString() },
    }], KERNEL)
    await p.settled()
    assertEquals(asked.map((v) => v.since), [through])
    let row = await wake(p.env, 'yak-kills')
    assertEquals(
      (row.sweep as { through?: string }).through,
      asked[0].until,
    )
    assertEquals(
      await meta(p.env).query('.effect.handler=report_kills'),
      [],
    )
  } finally {
    globalThis.fetch = fetch
  }
})

// A Durable Object shares one I/O context across its in-flight requests, so a
// fetch to its own stub deepens the chain rather than starting one; the meter
// asking the directory once per space ran past the runtime's depth limit
// (T-34844). The alarm removes the last of that hop: the tick is the object's
// own method, so the heartbeat's knock on /tick is gone too.
test('a directory job reads and writes the directory in-process, never through its own stub', async () => {
  let fetch = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({ data: { viewer: { accounts: [] } } }))
  try {
    let now = at('04:55')
    let p = platform('tick depth', {
      CF_ANALYTICS_TOKEN: 'test',
      CLOCK: { ...system, now: () => now },
    })
    let store = await directory(p)
    await meta(p.env).apply([
      {
        entity: { eid: '$s' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$a' },
        doc: { title: 'app' },
        app: { slug: 'app', space: '$s', store: 'ada/app' },
      },
      { entity: { eid: 'yak-meter' }, wake: { at: iso('05:00') } },
    ])
    let ns = p.env.STORE
    let knocks: string[] = []
    p.env.STORE = {
      idFromName: (n) => ns.idFromName(n),
      get: (id) => {
        let stub = ns.get(id)
        return {
          fetch: (r) => {
            knocks.push(`${id} ${new URL(r.url).pathname}`)
            return stub.fetch(r)
          },
        }
      },
    }
    now = at('05:00')
    await store.tick(now)
    await p.settled()
    assertEquals(knocks.filter((k) => k.startsWith(PLATFORM_STORE)), [])
    let [space] = await meta(p.env).query('.space.slug=ada&?meter')
    assertEquals((space.meter as { month: string }).month, '2026-09')
  } finally {
    globalThis.fetch = fetch
  }
})

test('a refused wake stays due, says why in the break log, and is tried again', async () => {
  let rows: Bundle[] = []
  // The runtime rings what is due by the platform's clock, so it stands at the
  // tick: by the wall clock the retry is long due, and rung before it is read.
  let p = platform('wake refusal', {
    CLOCK: { ...system, now: () => at('05:00') },
    ERRORS: {
      send: (sample: Bundle[]) => {
        rows.push(...sample)
        return Promise.resolve()
      },
    },
  })
  let store = await directory(p)
  await meta(p.env).apply([{
    entity: { eid: 'yak-meter' },
    wake: { at: iso('05:00'), every: '@hourly' },
  }])
  let { graph } = await store.door
  graph.use({
    name: 'refuse-meter',
    hooks: {
      precondition: (rows) => {
        if (rows.some((row) => row.entity.eid == 'yak-meter' && row.fired)) {
          throw new Error('meter write refused')
        }
        return rows
      },
    },
  })
  // The runtime clears the alarm as it delivers it; the tick is what sets the
  // next one, and a refusal is what it is being asked to set here.
  await p.states.get(PLATFORM_OBJECT)!.storage.deleteAlarm()
  await within(p.env, {}, () => store.tick(at('05:00')), clock())
  assertEquals((await wake(p.env, 'yak-meter')).wake.at, iso('05:00'))
  assertEquals(rows.length, 1)
  assertEquals((rows[0].error as { tags: unknown }).tags, {
    request: 'wake yak-meter',
    store: PLATFORM_STORE,
  })
  assertEquals(
    (rows[0].exception as { value: string }).value,
    'meter write refused',
  )
  assertEquals(await meta(p.env).query('.exception'), [])
  // A refusal is not a dropped occurrence: the object comes back for it.
  assertEquals(
    await p.states.get(PLATFORM_OBJECT)!.storage.getAlarm(),
    at('05:00') + Store.RETRY,
  )
})

// A deploy moving the directory's serving copy fails every fenced write in
// the runtime's own words for minutes (T-1630): each tick is a line in the
// log, the wake is reported once it has been refused for STUCK, and once.
test('a wake the runtime refuses is reported only once refused for STUCK', async () => {
  let rows: Bundle[] = []
  let p = platform('wake moving', {
    CLOCK: { ...system, now: () => at('05:00') },
    ERRORS: {
      send: (sample: Bundle[]) => (rows.push(...sample), Promise.resolve()),
    },
  })
  let store = await directory(p)
  await meta(p.env).apply([{
    entity: { eid: 'yak-meter' },
    wake: { at: iso('05:00'), every: '@hourly' },
  }])
  let moving = true
  ;(await store.door).graph.use({
    name: 'moving-copy',
    hooks: {
      precondition: (rows) => {
        if (
          moving && rows.some((r) => r.entity.eid == 'yak-meter' && r.fired)
        ) {
          throw new Error('internal error; reference = moving')
        }
        return rows
      },
    },
  })
  let told = async (now: number) => {
    let warn = console.warn
    console.warn = () => {}
    try {
      await within(p.env, {}, () => store.tick(now), clock())
    } finally {
      console.warn = warn
    }
    return rows.splice(0).filter((r) => r.exception)
      .map((r) => (r.exception as { value: string }).value)
  }
  assertEquals(await told(at('05:00')), [])
  assertEquals(await told(at('05:00') + STUCK - 1), [])
  let since = iso('05:00')
  assertEquals(await told(at('05:00') + STUCK), [
    `wake yak-meter: the runtime has refused its firing since ${since}`,
  ])
  assertEquals(await told(at('05:00') + STUCK + Store.RETRY), [])
  // The wake fires once the runtime answers, and a new streak starts afresh.
  moving = false
  assertEquals(await told(at('05:00') + STUCK + 2 * Store.RETRY), [])
  assert((await wake(p.env, 'yak-meter')).wake.at! > since)
})

test('a write arms the object for the wake it just heard, and the alarm fires it', async () => {
  let p = platform('wake alarm')
  await directory(p)
  let storage = p.states.get(PLATFORM_OBJECT)!.storage
  // The directory seeds schedules of its own, the hourly meter among them, and
  // near the top of an hour one falls due inside the minute looked ahead here.
  // Paused, with their alarm gone, they leave the one alarm to the wakes this
  // test writes, whatever the clock says.
  let seeded = await meta(p.env).query('.wake') as Wake[]
  await meta(p.env).apply(
    seeded.filter((w) => w.wake.at != null)
      .map((w) => ({ entity: { eid: w.entity.eid }, wake: { at: null } })),
  )
  await storage.deleteAlarm()
  let soon = Date.now() + 60_000
  await meta(p.env).apply([{
    entity: { eid: '$w' },
    doc: { title: 'a later wake' },
    wake: { at: new Date(soon).toISOString() },
  }])
  assertEquals(await storage.getAlarm(), soon)
  // An earlier wake wins the one alarm; a later one leaves it alone.
  let now = Date.now() - 1
  await meta(p.env).apply([{
    entity: { eid: '$d' },
    doc: { title: 'a wake already owed' },
    wake: { at: new Date(now).toISOString() },
  }])
  assertEquals(await storage.getAlarm(), now)
  await ring(p)
  let [fired] = await meta(p.env).query('.fired&?wake&.doc.title~=already')
  assert(fired, 'the overdue wake fired')
  assertEquals((fired.wake as { at?: string }).at, undefined)
  // And it re-armed for the one still ahead.
  assertEquals(await storage.getAlarm(), soon)
})

test('an app store keeps its own schedule, with no platform in the middle', async () => {
  let p = platform('app wake')
  let door = metaOf(storeOf(p.env.STORE, 'ada/app'))
  let now = Date.now() - 1
  await door.apply([{
    entity: { eid: 'water' },
    doc: { title: 'water the plants' },
    wake: { at: new Date(now).toISOString(), every: '1d' },
  }], KERNEL)
  assertEquals(await p.states.get('ada/app')!.storage.getAlarm(), now)
  await ring(p, 'ada/app')
  let [row] = await door.query('.fired&?wake') as unknown as {
    wake: { at: string }
  }[]
  assert(row, 'the app store fired its own wake')
  // A completed effect leaves its recovery alarm for one final delivery.
  await p.settled()
  await ring(p, 'ada/app')
  // A recurrence moves on and the object is armed for the next one.
  assertEquals(
    await p.states.get('ada/app')!.storage.getAlarm(),
    Date.parse(row.wake.at),
  )
})

test('an app arms its earliest wake according to its own clock', async () => {
  let p = platform('app wake clock', { CLOCK: clock(at('09:00')) })
  let door = metaOf(storeOf(p.env.STORE, 'ada/app'))
  await door.apply([{
    entity: { eid: 'first' },
    wake: { at: iso('09:05') },
  }], KERNEL)
  await door.apply([{
    entity: { eid: 'later' },
    wake: { at: iso('09:10') },
  }], KERNEL)
  assertEquals(await p.states.get('ada/app')!.storage.getAlarm(), at('09:05'))
})

test('the git object store keeps a clock too, with nothing owed', async () => {
  let p = platform('git wake')
  await metaOf(storeOf(p.env.STORE, GIT)).query('.gitobj')
  assertEquals(await p.object(GIT_STORE).tick(Date.now()), {
    fired: [],
    refused: [],
  })
})

// An app's own vocabulary, with a rule in it: what an app declares to say what
// a firing means. The wake carries no action — the rule is the reaction.
let GARDEN = JSON.stringify({
  $defs: {
    plant: { properties: { name: { type: 'string' } } },
    watered: { properties: { by: { type: 'string' } } },
    waters: {
      rule: true,
      description: 'a plant whose wake has fired is watered',
      match: '.plant, .wake, .fired, +!watered, +watered.by=wake',
    },
  },
})

test("an app's rule on `fired` advances the row its wake was about", async () => {
  let ctx = state()
  let store = new Store(ctx)
  let head = {
    'x-store': 'ada/garden',
    'x-yak-app': 'a0000000-0000-4000-8000-000000000001',
    'x-yak-person': 'b0000000-0000-4000-8000-000000000002',
    'x-yak-role': 'owner',
  }
  let ask = (path: string, body?: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: body ? 'POST' : 'GET',
        headers: head,
        body: body == null
          ? undefined
          : typeof body == 'string'
          ? body
          : JSON.stringify(body),
      }),
    )
  assertEquals((await ask('/vocab', GARDEN)).status, 200)
  let now = Date.now() - 1
  assertEquals(
    (await ask('/apply', [{
      entity: { eid: 'fern' },
      plant: { name: 'fern' },
      wake: { at: new Date(now).toISOString(), note: 'water me' },
    }])).status,
    200,
  )
  // The write armed the object, and firing is the server's write: an app's
  // own guard is about a person writing its data, and no person is ticking.
  assertEquals(await ctx.storage.getAlarm(), now)
  await ctx.storage.deleteAlarm()
  await store.alarm()
  let [row] =
    await (await ask(`/query?q=${encodeURIComponent('.watered&?wake')}`))
      .json() as {
        watered: { by: string }
        wake: { at: string | null }
      }[]
  assertEquals(row.watered.by, 'wake')
  assertEquals(row.wake.at, undefined)
})

// An app's own command, called later (T-37605). A `call` is a row in the
// app's store — what was asked, the claim while it runs, the answer beside it
// — so a call wearing a `wake` is work asked for later, and nothing outside
// this object has to be awake for it.
let CHORES = JSON.stringify({
  add_chore: {
    description: 'Write down a chore',
    input: { name: { type: 'string' } },
    required: ['name'],
    apply: { entity: { eid: '$chore' }, chore: { name: '$name' } },
  },
})
let CHORE_WORDS = JSON.stringify({
  $defs: { chore: { properties: { name: { type: 'string' } } } },
})

let app = (name = 'ada/chores', ctx = state(), now = Date.now) => {
  let p = platform('wake commands', { CLOCK: { ...system, now } })
  let store = p.register(
    name,
    ctx,
    () => new Store(ctx, { CLOCK: p.env.CLOCK }),
  )
  let head = {
    'x-store': name,
    'x-yak-app': 'a0000000-0000-4000-8000-000000000001',
    'x-yak-person': 'b0000000-0000-4000-8000-000000000002',
    'x-yak-role': 'owner',
  }
  let ask = (path: string, body?: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: body == null ? 'GET' : 'POST',
        headers: head,
        body: body == null
          ? undefined
          : typeof body == 'string'
          ? body
          : JSON.stringify(body),
      }),
    )
  let rows = async (line: string) =>
    await (await ask(`/query?q=${encodeURIComponent(line)}`))
      .json() as Bundle[]
  // A call runs in the store's effect pool once the write that owes it
  // commits, so what it writes is waited for rather than read at once.
  let holds = (line: string, n: number) =>
    until(async () => {
      await p.settled()
      return (await rows(line)).length == n
    }, {
      label: `${n} of ${line}`,
    })
  let settled = p.settled
  return { ctx, store, ask, rows, holds, settled }
}

let chores = async () => {
  let a = app()
  assertEquals((await a.ask('/vocab', CHORE_WORDS)).status, 200)
  assertEquals((await a.ask('/tools', CHORES)).status, 200)
  return a
}

test(
  'a call wearing a wake waits for it, and answers when it fires',
  async () => {
    let a = await chores()
    // A call nobody scheduled is due when it is written: the other rule.
    await a.ask('/apply', [{
      entity: { eid: 'now' },
      call: { to: toolEid('add_chore'), args: { name: 'take the bins out' } },
    }])
    await a.holds('.result.call=now', 1)
    let now = Date.now() - 1
    assertEquals(
      (await a.ask('/apply', [{
        entity: { eid: 'later' },
        call: { to: toolEid('add_chore'), args: { name: 'water the plants' } },
        wake: { at: new Date(now).toISOString() },
      }])).status,
      200,
    )
    // Written and sleeping: the ready rule says `!wake` and this one wears one.
    assertEquals((await a.rows('.result.call=later')).length, 0)
    assertEquals((await a.rows('.chore')).length, 1)
    assertEquals(await a.ctx.storage.getAlarm(), now)
    await a.ctx.storage.deleteAlarm()
    await a.store.alarm()
    // The firing is what ran it: the chore the template names is written, and
    // the answer is beside the ask.
    await a.holds('.result.call=later', 1)
    assertEquals(
      (await a.rows('.chore')).map((b) => (b.chore as { name: string }).name)
        .sort(),
      ['take the bins out', 'water the plants'],
    )
    assertEquals(
      ((await a.rows('.execution'))[0].execution as { state: string }).state,
      'done',
    )
  },
)

test('a recurring call is one invocation per firing, never a re-run', async () => {
  let a = await chores()
  let first = Date.now() - 1
  await a.ask('/apply', [{
    entity: { eid: 'daily' },
    call: { to: toolEid('add_chore'), args: { name: 'sweep' } },
    wake: { at: new Date(first).toISOString(), every: '1d' },
  }])
  await a.ctx.storage.deleteAlarm()
  await a.store.alarm()
  // The schedule keeps asking: the firing wrote a call of its own, and the
  // schedule is never answered itself.
  await a.holds('.chore', 1)
  assertEquals((await a.rows('.call.source=daily')).length, 1)
  assertEquals((await a.rows('.result.call=daily')).length, 0)
  // The next occurrence, a day on, is its own invocation and its own answer.
  let [row] = await a.rows('.entity.eid=daily&?wake')
  await a.ctx.storage.setAlarm(Date.parse((row.wake as { at: string }).at))
  await a.store.tick(Date.parse((row.wake as { at: string }).at))
  await a.holds('.result', 2)
  assertEquals((await a.rows('.call.source=daily')).length, 2)
  assertEquals((await a.rows('.chore')).length, 2)
})

// The offline simulation, as the guide writes it (docs/wakes.md, T-37613).
// An idle game wants a cadence of a few minutes that keeps advancing while
// nobody has the page open. The whole of it is one row: the world wears the
// ask (`call`) and the cadence (`wake{every}`), so every firing runs the
// app's own command once — and a stretch nobody was there for collapses into
// one firing, which is what catching up means here.
let IDLER = JSON.stringify({
  $defs: {
    world: { properties: { name: { type: 'string' } } },
    tick: { properties: {} },
  },
})
let ADVANCE = JSON.stringify({
  advance: {
    description: 'Advance the world to now',
    input: {},
    apply: { entity: { eid: '$tick' }, tick: {} },
  },
})

test('an idle world advances offline, a missed stretch in one firing', async () => {
  let time = at('09:00')
  let a = app('ada/idler', state(), () => time)
  assertEquals((await a.ask('/vocab', IDLER)).status, 200)
  assertEquals((await a.ask('/tools', ADVANCE)).status, 200)
  // The command's own row, found by name — what a page writes into `call.to`.
  let [advance] = await a.rows('.tool.name=advance')
  assertEquals(advance.entity.eid, toolEid('advance'))
  assertEquals(
    (await a.ask('/apply', [{
      entity: { eid: 'world' },
      world: { name: 'Eldermoor' },
      call: { to: advance.entity.eid, args: {} },
      wake: { at: iso('09:05'), every: '5m' },
    }])).status,
    200,
  )
  let world = async () =>
    (await a.rows('.entity.eid=world&?wake&?fired'))[0] as unknown as {
      wake: { at: string; every: string }
      fired: { at: string }
    }
  await a.store.tick(time = at('09:05'))
  await a.holds('.tick', 1)
  assertEquals((await a.rows('.call.source=world')).length, 1)
  assertEquals((await world()).fired.at, iso('09:05'))
  assertEquals((await world()).wake.at, iso('09:10'))
  // Half an hour with nothing awake to notice: the seven occurrences owed in
  // between are one firing, so the command runs once more and not seven
  // times, and the cadence carries on from where the catch-up left it.
  await a.store.tick(time = at('09:40'))
  await a.holds('.tick', 2)
  let calls = await a.rows('.call.source=world&?created')
  assertEquals(calls.length, 2)
  // Each invocation says when it was asked for, so the stretch a firing
  // covered is the gap between the last two — what an idle world advances by.
  assert(calls.every((c) => (c.created as { at: string })?.at))
  assertEquals((await world()).fired.at, iso('09:40'))
  assertEquals((await world()).wake.at, iso('09:45'))
  assertEquals((await world()).wake.every, '5m')
})

// A world that sleeps when nobody is there (docs/wakes.md, T-40561). It ticks
// every 30 seconds while a player is active, every five minutes while one is
// idle, and not at all once nobody is in it: no firing, and no alarm. The
// player who comes back is a write, and that write is what wakes it.
let VILLAGE = JSON.stringify({
  $defs: {
    world: { properties: { name: { type: 'string' } } },
    tick: { properties: {} },
    player: { properties: { active: { type: 'boolean' } } },
  },
})

test('a world with nobody in it stops ticking, and a player arriving wakes it', async () => {
  let time = at('09:00')
  let a = app('ada/village', state(), () => time)
  assertEquals((await a.ask('/vocab', VILLAGE)).status, 200)
  assertEquals((await a.ask('/tools', ADVANCE)).status, 200)
  let player = (bundle: object) =>
    a.ask('/apply', [{ entity: { eid: 'bea' }, ...bundle }])
  let owed = async () =>
    ((await a.rows('.entity.eid=world&?wake'))[0].wake as { at: string | null })
      .at
  // Half-minute instants, which `at` and `iso` do not write.
  let sec = (time: string) => Date.parse(`2026-09-07T${time}Z`)
  let stamp = (time: string) => new Date(sec(time)).toISOString()
  await player({ player: { active: true } })
  await a.ask('/apply', [{
    entity: { eid: 'world' },
    world: { name: 'Mossvale' },
    call: { to: toolEid('advance'), args: {} },
    wake: {
      at: iso('09:05'),
      while: [
        { match: '.player.active=true', every: '30s' },
        { match: '.player', every: '5m' },
      ],
    },
  }])
  await a.store.tick(time = at('09:05'))
  await a.holds('.tick', 1)
  assertEquals(await owed(), stamp('09:05:30'))
  await player({ player: { active: false } })
  await a.store.tick(time = sec('09:05:30'))
  await a.holds('.tick', 2)
  assertEquals(await owed(), stamp('09:10:30'))
  // Half an hour nobody ticked through is one firing, on the cadence's phase.
  await a.store.tick(time = at('09:40'))
  await a.holds('.tick', 3)
  assertEquals(await owed(), stamp('09:40:30'))
  // Nobody is left: the firing owed goes off, and nothing is owed after it.
  await player({ $delete: true })
  await a.ctx.storage.deleteAlarm()
  await a.store.tick(time = sec('09:40:30'))
  await a.holds('.tick', 4)
  assertEquals(await owed(), undefined)
  // Finish the last call, then deliver the alarm that guarded its run.
  await a.settled()
  await a.ctx.storage.deleteAlarm()
  await a.store.alarm()
  await a.settled()
  assertEquals(await a.ctx.storage.getAlarm(), null)
  assertEquals((await a.store.tick(time = at('12:00'))).fired, [])
  // Somebody arrives, and the world is owed its next half minute again.
  let arrived = time = Date.now()
  await player({ player: { active: true } })
  await a.settled()
  let next = Date.parse((await owed())!)
  assert(next > arrived && next <= Date.now() + 30_000)
  assertEquals(await a.ctx.storage.getAlarm(), next)
  // Each firing asked for its own call, as every recurring call does.
  assertEquals((await a.rows('.call.source=world')).length, 4)
})

test('a condition naming a word the app does not speak is refused when written', async () => {
  let a = app('ada/village')
  assertEquals((await a.ask('/vocab', VILLAGE)).status, 200)
  let res = await a.ask('/apply', [{
    entity: { eid: 'world' },
    wake: { while: [{ match: '.ghost', every: '5m' }] },
  }])
  assert(res.status >= 400 && res.status < 500, `${res.status}`)
  assert((await res.text()).includes('ghost'))
})

// An app in the trash fires nothing (T-40596), and neither does any app in a
// trashed space: the directory durably delivers dormancy, so nothing
// fires and no alarm is left. A restore tells the store to come back, and the
// stretch it sat out is one catch-up firing before the cadence goes on.
type Seeded = Awaited<ReturnType<typeof seeded>> & { env: Env }
let OWNER = { person: ADA, role: 'owner' as const }
let binned = {
  app: [
    (k: Seeded) => trash(k.env, k.dir, k.space, k.app, OWNER),
    (k: Seeded) => untrash(k.env, k.dir, k.space, k.app, OWNER),
  ],
  space: [
    (k: Seeded) => trashSpace(k.env, k.dir, k.space, OWNER),
    (k: Seeded) => untrashSpace(k.env, k.dir, k.space, OWNER),
  ],
}

for (let [what, [out, back]] of Object.entries(binned)) {
  test(`a trashed ${what} fires no wakes, and catches up once restored`, async () => {
    await using p = probe({ CLOCK: { ...system, now: () => at('09:00') } })
    let k = { ...await seeded(p.env), env: p.env }
    let name = storeName(k.space, k.app)
    await metaOf(appStore(p.env.STORE, k.space, k.app)).apply([{
      entity: { eid: 'water' },
      wake: { at: iso('09:05'), every: '5m' },
    }], KERNEL)
    let storage = p.states.get(name)!.storage
    let fired = async (time: string) =>
      (await p.object(name).tick(at(time))).fired.length
    assertEquals(await fired('09:05'), 1)
    await out(k)
    await p.settled()
    await until(async () => await storage.get<boolean>('dormant') == true, {
      label: 'trash delivered',
    })
    await storage.deleteAlarm()
    assertEquals(await fired('09:10'), 0)
    assertEquals(await fired('09:40'), 0)
    assertEquals(await storage.getAlarm(), null)
    await back(k)
    await p.settled()
    await until(
      async () =>
        await storage.get<boolean>('dormant') == false &&
        await storage.getAlarm() != null,
      { label: 'restore delivered' },
    )
    assert((await storage.getAlarm())! <= at('10:00'))
    assertEquals(await fired('10:00'), 1)
    assertEquals(await fired('10:01'), 0)
    assertEquals(await fired('10:05'), 1)
  })
}
