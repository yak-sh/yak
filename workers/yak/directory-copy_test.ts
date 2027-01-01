import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import {
  COPY,
  EPOCH,
  fenceTurns,
  FORMER,
  gathered,
  handover,
  LOOK,
  LOWERED,
  publicDirectory,
  RAISING,
  READS,
  readsAnswer,
  type ServingCopyDoor,
  STALL,
} from '@yaks/directory/directory-copy'
import { anonymousPage } from '@yaks/identity/browser-cookie'
import { within } from '@yaks/workerd/defects'
import { PAUSED, RETIRED, ServingCopy } from '@yaks/durable-object/serving-copy'
import { directory } from './directory.ts'
import { storeOf } from './speaks.ts'
import { tallying } from '@yaks/workerd/hops'
import { type Namespace } from '@yaks/durable-object/door'

let fixture = () => {
  let state = new ServingCopy({
    persistence: { read: () => undefined, write: () => {} },
  })
  let reads = 0, fills: Promise<boolean>[] = []
  let copy: ServingCopyDoor = {
    begin: () => Promise.resolve(state.begin()),
    finish: (n) => Promise.resolve(state.finish(n)),
    kept: (k) => Promise.resolve(state.kept(k)),
    get: (k) => {
      reads++
      return Promise.resolve().then(() => state.get(k))
    },
    put: (n, k, b) => {
      let out = Promise.resolve(state.put(n, k, b))
      fills.push(out)
      return out
    },
  }
  return { state, copy, reads: () => reads, fills }
}
let req = () => new Request('https://directory/query?q=page')
let flush = async () => {
  // A turn apart: gathered reads leave on the next one (directory-copy.ts).
  for (let turns = 0; turns < 3; turns++) {
    await new Promise((turned) => setTimeout(turned, 0))
    for (let n = 0; n < 12; n++) await Promise.resolve()
  }
}

let warmRead = await (async () => {
  let f = fixture(), time = clock()
  let door = publicDirectory(
    { fetch: () => Promise.resolve(new Response('current')) },
    f.copy,
    time,
  )
  return { body: await (await door.fetch(req())).text(), reads: f.reads() }
})()
test('directory deadline: no copy hop on a warm authoritative request', () => {
  assertEquals(warmRead, { body: 'current', reads: 0 })
})
test('directory deadline: stale answer is used at the stall deadline, never before', async () => {
  let f = fixture(), time = clock()
  f.state.put(0, 'page', 'public')
  let door = publicDirectory(
    { fetch: () => new Promise(() => {}) },
    f.copy,
    time,
  )
  let got: string | null = null
  let done = door.fetch(req()).then(async (r) => {
    got = await r.text()
  })
  await time.advance(STALL - 1)
  assertEquals(got, null)
  await time.advance(1)
  await done
  assertEquals(got, 'public')
  assertEquals(door.stale, true)
})
test('directory deadline: cold and fenced copies do not shorten authoritative wait', async () => {
  for (let blocked of [false, true]) {
    let f = fixture(), time = clock()
    if (blocked) f.state.begin()
    let resolve!: (r: Response) => void
    let door = publicDirectory(
      { fetch: () => new Promise((r) => resolve = r) },
      f.copy,
      time,
    )
    let got = false,
      done = door.fetch(req()).then(() => {
        got = true
      })
    await time.advance(STALL)
    await flush()
    assertEquals(got, false)
    resolve(new Response('authoritative'))
    await done
    assertEquals(got, true)
  }
})
test('public directory serves kept rows when the primary transport fails', async () => {
  for (let response of [null, new Response('unavailable', { status: 503 })]) {
    let f = fixture()
    f.state.put(0, 'page', 'public')
    let door = publicDirectory(
      {
        fetch: () =>
          response
            ? Promise.resolve(response)
            : Promise.reject(Error('directory transport failed')),
      },
      f.copy,
      clock(),
    )
    let answer = await door.fetch(req())
    assertEquals({ status: answer.status, body: await answer.text() }, {
      status: 200,
      body: 'public',
    })
    assertEquals(door.stale, true)
  }
})
test('public directory preserves the primary failure when the copy has no rows', async () => {
  let f = fixture()
  let door = publicDirectory(
    {
      fetch: () =>
        Promise.resolve(new Response('unavailable', { status: 503 })),
    },
    f.copy,
    clock(),
  )
  let answer = await door.fetch(req())
  assertEquals({ status: answer.status, body: await answer.text() }, {
    status: 503,
    body: 'unavailable',
  })
  let thrown = publicDirectory(
    {
      fetch: () => Promise.reject(Error('directory transport failed')),
    },
    f.copy,
    clock(),
  )
  await assertRejects(
    () => thrown.fetch(req()),
    Error,
    'directory transport failed',
  )
})
test('public directory keeps a deliberate refusal even with warmed rows', async () => {
  let f = fixture()
  f.state.put(0, 'page', 'public')
  let door = publicDirectory(
    {
      fetch: () => Promise.resolve(new Response('missing', { status: 404 })),
    },
    f.copy,
    clock(),
  )
  let answer = await door.fetch(req())
  assertEquals({
    status: answer.status,
    body: await answer.text(),
    reads: f.reads(),
  }, {
    status: 404,
    body: 'missing',
    reads: 0,
  })
})
test('public directory returns a primary failure within a bounded copy wait', async () => {
  let f = fixture(), time = clock()
  let door = publicDirectory(
    {
      fetch: () =>
        Promise.resolve(new Response('unavailable', { status: 503 })),
    },
    { ...f.copy, get: () => new Promise(() => {}) },
    time,
  )
  let reading = door.fetch(req())
  await flush()
  await time.advance(STALL)
  assertEquals((await reading).status, 503)
})
test('directory deadline: a late directory result cannot refill a fenced revision', async () => {
  let f = fixture(), time = clock(), resolve!: (r: Response) => void
  let door = publicDirectory(
    { fetch: () => new Promise((r) => resolve = r) },
    f.copy,
    time,
  )
  let done = door.fetch(req())
  let revision = f.state.begin()
  f.state.finish(revision)
  await flush()
  resolve(new Response('old', { headers: { [EPOCH]: '0' } }))
  await done
  await flush()
  assertEquals(f.state.put(0, 'page', 'old'), false)
})
test('directory deadline: writes and credentials never gain a stale read', async () => {
  for (
    let init of [
      { method: 'POST' },
      { headers: { cookie: 'yak_session=person' } },
      { headers: { authorization: 'Bearer person' } },
      { headers: { upgrade: 'websocket' } },
    ] as RequestInit[]
  ) {
    assertEquals(
      anonymousPage(new Request('https://ada.yaks.app/app/', init)),
      false,
    )
  }
  assertEquals(
    anonymousPage(new Request('https://ada.yaks.app/app/api/query')),
    false,
  )
  assertEquals(anonymousPage(new Request('https://ada.yaks.app/app/')), true)
  let f = fixture(), time = clock(), got = false
  let door = publicDirectory(
    { fetch: () => new Promise(() => {}) },
    f.copy,
    time,
  )
  void door.fetch(new Request('https://directory/apply', { method: 'POST' }))
    .then(() => {
      got = true
    })
  await time.advance(100)
  assertEquals(got, false)
  assertEquals(f.reads(), 0)
})

// A signature is not needed for this conservative exclusion: only a possible
// person is sent to authority; browser-only payloads never lend standing.
let encoded = (value: unknown) => btoa(JSON.stringify(value)) + '.mac'
test('directory deadline: a browser seal is anonymous but a person seal is not', () => {
  let page = (value: unknown) =>
    new Request('https://ada.yaks.app/app/', {
      headers: { cookie: `yak_session=${encoded(value)}` },
    })
  assertEquals(anonymousPage(page({ via: 'browser', exp: 42 })), true)
  assertEquals(
    anonymousPage(page({ person: 'ada', space: null, exp: 42 })),
    false,
  )
})

// Once authority won, a copy already in flight must not taint its page.
let directWinner = await (async () => {
  let time = clock(), used = 0
  let direct = Promise.withResolvers<Response>()
  let copy = Promise.withResolvers<string | null>()
  let f = fixture()
  let door = publicDirectory(
    { fetch: () => direct.promise },
    { ...f.copy, get: () => copy.promise },
    time,
    () => {
      used++
    },
  )
  let reading = door.fetch(req())
  await time.advance(STALL)
  direct.resolve(new Response('authority'))
  let answer = await reading
  copy.resolve('late copy')
  await flush()
  return { body: await answer.text(), stale: !!door.stale, used }
})()
test('directory deadline: a late copy cannot make an authoritative winner uncacheable', () => {
  assertEquals(directWinner, { body: 'authority', stale: false, used: 0 })
})

// The Store independently validates this revision; the public transport only
// preserves the stamp attached to these exact bytes, without a valid RPC.
let publicPolicies = await (async () => {
  let row = {
    entity: { eid: 'page' },
    app: { slug: 'page', space: 'space', access: 'public' },
  }
  let f = fixture(), time = clock(), validations = 0
  f.copy.valid = () => {
    validations++
    return Promise.resolve(true)
  }
  let direct = directory(
    {
      fetch: () =>
        Promise.resolve(Response.json([row], {
          headers: { [EPOCH]: '7' },
        })),
    },
    { copy: f.copy, time, public: true },
  )
  let current = await direct.app(
    { eid: 'space', slug: 'space' } as never,
    'page',
  )
  f.copy.read = () =>
    Promise.resolve({ revision: 8, body: JSON.stringify([row]) })
  let copied = directory(
    { fetch: () => new Promise(() => {}) },
    { copy: f.copy, time, public: true },
  )
    .app({ eid: 'space', slug: 'space' } as never, 'page')
  await time.advance(STALL)
  let held = await copied
  delete f.copy.read
  let legacy = directory(
    { fetch: () => new Promise(() => {}) },
    {
      copy: {
        ...f.copy,
        get: () => Promise.resolve(JSON.stringify([row])),
      },
      time,
      public: true,
    },
  ).app({ eid: 'space', slug: 'space' } as never, 'page')
  let rejected = assertRejects(
    () => legacy,
    Error,
    'without a serving revision',
  )
  await time.advance(STALL)
  await rejected
  return {
    current: current?.policy,
    copied: held?.policy,
    reads: f.reads(),
    validations,
  }
})()
test('public directory stamps current and copied Apps but never invents legacy authority', () => {
  assertEquals(publicPolicies, {
    current: 7,
    copied: 8,
    reads: 0,
    validations: 0,
  })
})

// What a door behind `gathered` is sent, and a store that answers each line
// with the line itself.
let inRequest = <T>(read: () => Promise<T>) => within({}, {}, read)
let reading = (
  door = (lines: string[]) =>
    Response.json(lines.map((q) => ({ status: 200, epoch: '7', body: q }))),
) => {
  let trips: string[][] = []
  let via = gathered({
    fetch: (r) => {
      let url = new URL(r.url)
      let lines = url.searchParams.getAll('q')
      trips.push(lines)
      return Promise.resolve(
        url.pathname == READS ? door(lines) : new Response(lines[0]),
      )
    },
  })
  let ask = (q: string, headers: HeadersInit = {}) =>
    via.fetch(
      new Request(`http://directory/query?q=${encodeURIComponent(q)}`, {
        headers,
      }),
    )
  let answers = (rs: Response[]) => Promise.all(rs.map((r) => r.text()))
  return { trips, ask, answers }
}
test('reads asked in one turn are one trip, each answered its own line', async () => {
  let { trips, ask, answers } = reading()
  let rs = await inRequest(() => Promise.all([ask('.a'), ask('.b'), ask('.c')]))
  assertEquals(await answers(rs), ['.a', '.b', '.c'])
  assertEquals(trips, [['.a', '.b', '.c']])
  assertEquals(rs[0].headers.get(EPOCH), '7')
  // Each read outside a Worker invocation asks directly.
  let unscoped = await tallying(
    new Map(),
    () => Promise.all([ask('.d'), ask('.e')]),
  )
  assertEquals(await answers(unscoped), ['.d', '.e'])
  assertEquals(trips.slice(1), [['.d'], ['.e']])
})
test('an isolate-wide door batches reads only within the same request', async () => {
  let { trips, ask, answers } = reading()
  let request = (name: string) =>
    inRequest(async () =>
      answers(await Promise.all([ask(`${name}.a`), ask(`${name}.b`)]))
    )
  let both = await tallying(
    new Map(),
    () => Promise.all([request('first'), request('second')]),
  )
  assertEquals(both, [['first.a', 'first.b'], ['second.a', 'second.b']])
  assertEquals(trips, [['first.a', 'first.b'], ['second.a', 'second.b']])
})
test('a store reset mid-trip is read again whole, each caller its own line', async () => {
  let said = (q: string, n: number) =>
    n == 0 && q == '.b'
      ? Response.json({
        error: 'Error',
        message: 'Durable Object reset because a newer deploy reached it: b',
      }, { status: 500 })
      : new Response(q, { headers: { [EPOCH]: '7' } })
  let trips = 0
  let store = storeOf(
    {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: (r: Request) => {
          let n = trips++
          return readsAnswer(
            new URL(r.url).searchParams.getAll('q').map((q) => said(q, n)),
          )
        },
      }),
    } as unknown as Namespace,
    'meta',
    undefined,
    () => Promise.resolve(),
  )
  let via = gathered({
    fetch: (r) => store(new URL(r.url).pathname + new URL(r.url).search),
  })
  let ask = (q: string) =>
    via.fetch(new Request(`http://directory/query?q=${q}`))
  let rs = await inRequest(() => Promise.all([ask('.a'), ask('.b')]))
  assertEquals(await Promise.all(rs.map((r) => r.text())), ['.a', '.b'])
  assertEquals([trips, rs[0].headers.get(EPOCH)], [2, '7'])
})
test('a store on the code before the door is read one line at a time', async () => {
  let { trips, ask, answers } = reading(() =>
    new Response('no route', { status: 404 })
  )
  let rs = await inRequest(() => Promise.all([ask('.a'), ask('.b')]))
  assertEquals(await answers(rs), ['.a', '.b'])
  assertEquals(trips, [['.a', '.b'], ['.a'], ['.b']])
})
test("one refused line stays that line, and a failed trip is every line's", async () => {
  let { ask } = reading((lines) =>
    Response.json(lines.map((q) => ({
      status: q == '.bad' ? 400 : 200,
      epoch: null,
      body: q,
    })))
  )
  let [good, bad] = await inRequest(() =>
    Promise.all([ask('.good'), ask('.bad')])
  )
  assertEquals([good.status, bad.status], [200, 400])
  let failing = reading(() => new Response('down', { status: 503 }))
  let down = await inRequest(() =>
    Promise.all([failing.ask('.a'), failing.ask('.b')])
  )
  assertEquals(down.map((r) => r.status), [503, 503])
})
test('a long list of reads takes the trips its addresses need', async () => {
  let { trips, ask } = reading()
  let long = '.x'.repeat(1500)
  await inRequest(() => Promise.all(['a', 'b', 'c'].map((n) => ask(long + n))))
  assertEquals(trips.map((t) => t.length), [2, 1])
})

// The directory moves to a new copy (`handover`): the former copy is retired
// before the first fence the directory raises on the new one.
test('a handover retires the former copy before its first fence', async () => {
  let cores = new Map<string, ServingCopy>()
  let calls: string[] = []
  let retiring!: () => void
  let door = (name: string): ServingCopyDoor => {
    let core = new ServingCopy({
      persistence: { read: () => undefined, write: () => {} },
    })
    cores.set(name, core)
    // The former copy is retired by a begin, which code of every version has.
    let begin = (at?: number) =>
      name == FORMER
        ? new Promise<number>((done) => retiring = () => done(core.begin(at)))
          .finally(() => calls.push(`retire ${name}`))
        : (calls.push(`begin ${name}`), Promise.resolve(core.begin(at)))
    return {
      begin,
      finish: (n) => Promise.resolve(core.finish(n)),
      revision: () => Promise.resolve(core.revision),
      put: (n, k, b) => Promise.resolve(core.put(n, k, b)),
      get: () => Promise.resolve(null),
    }
  }
  let SERVING_COPY = { idFromName: (name: string) => name, get: door }
  let moved = 0
  let copy = handover({ SERVING_COPY }, () => FORMER, () => moved++)!
  let begun = copy.begin(7)
  await new Promise((r) => setTimeout(r, 0))
  let early = [...calls]
  retiring()
  assertEquals(await begun, 8)
  assertEquals(early, [])
  assertEquals(calls, [`retire ${FORMER}`, `begin ${COPY}`])
  assertEquals(moved, 1)
  assertEquals(cores.get(FORMER)!.revision, RETIRED)
  // Once handed over, the directory fences the new copy alone.
  calls.length = 0
  await handover({ SERVING_COPY }, () => COPY, () => moved++)!.begin(8)
  assertEquals(calls, [`begin ${COPY}`])
})

test('a write of an object the runtime reset holds no turn or fence of the next object in its isolate', async () => {
  let reset = fenceTurns(), next = fenceTurns(), { copy } = fixture()
  // The reset object's write asked for its fence and never came back.
  void reset.fenced(
    { ...copy, begin: () => new Promise(() => {}) },
    () => 0,
    () => 0,
  )
  let settled: number[] = []
  await next.mend(
    {
      ...copy,
      revision: () => Promise.resolve(3),
      settle: (n) => Promise.resolve(!!settled.push(n)),
    },
    () => 2,
  )
  let timer
  let held = new Promise((r) => timer = setTimeout(() => r('held'), 1000))
  let written = next.fenced(copy, (at) => `written at ${at}`, () => 0)
  let first = await Promise.race([written, held])
  clearTimeout(timer)
  assertEquals([settled, first], [[3], 'written at 1'])
})

test('a rejected write answers while the serving copy restores its prior revision', async () => {
  let { state, copy } = fixture(), turns = fenceTurns()
  state.put(0, 'page', 'before')
  let release = Promise.withResolvers<void>(), kept: Promise<void>[] = []
  let refused = new Error('write rejected')
  let answer = within(
    {},
    {},
    () =>
      turns.fenced({
        ...copy,
        revision: () => release.promise.then(() => state.revision),
        settle: (at, committed) => Promise.resolve(state.settle(at, committed)),
      }, () => {
        throw refused
      }, () => 0).catch((e) => e),
    undefined,
    {
      retain: (work) => {
        kept.push(work)
      },
    },
  )
  let said: unknown
  void answer.then((e) => said = e)
  await flush()
  let during = [said, state.revision, kept.length]
  release.resolve()
  await answer
  await Promise.all(kept)
  assertEquals(during, [refused, 1, 1])
  assertEquals(state.get('page'), 'before')
})

test('directory deadline: a directory silent for PAUSED is answered from the kept row', async () => {
  let f = fixture(), time = clock()
  f.state.put(0, 'page', 'public')
  f.state.begin()
  let door = publicDirectory(
    { fetch: () => new Promise(() => {}) },
    f.copy,
    time,
  )
  let got: string | null = null
  let done = door.fetch(req()).then(async (r) => {
    got = await r.text()
  })
  await time.advance(PAUSED - 1)
  await flush()
  assertEquals(got, null)
  await time.advance(LOOK)
  await done
  assertEquals([got, door.stale], ['public', true])
})

test('a directory started again confirms a revision its copy confirmed before, without a trip to the copy', async () => {
  let kept = 0, repairs = 0
  let memory = { read: () => kept, write: (at: number) => void (kept = at) }
  let { state, copy } = fixture()
  let before = fenceTurns(memory)
  await before.mend(
    {
      ...copy,
      revision: () => Promise.resolve(state.revision),
      settle: (at, committed) => Promise.resolve(state.settle(at, committed)),
    },
    () => 5,
  )
  let after = fenceTurns(memory)
  let repair = () => Promise.resolve(void repairs++)
  assertEquals(
    [kept, await after.confirmed(5, repair), await after.confirmed(4, repair)],
    [5, true, true],
  )
  assertEquals(repairs, 0)
})

test('a read waits past LOWERED on a fence the directory is raising, which confirms its revision', async () => {
  let time = clock(), turns = fenceTurns(), { state, copy } = fixture()
  let begun = Promise.withResolvers<void>()
  let slow: ServingCopyDoor = {
    ...copy,
    begin: (committed) => begun.promise.then(() => state.begin(committed)),
  }
  let writing = turns.fenced(slow, () => 'written', () => 5, time)
  let answer: boolean | undefined
  let asked = Promise.resolve(turns.confirmed(5, () => Promise.resolve(), time))
    .then((seen) => answer = seen)
  await time.advance(LOWERED + 1)
  await flush()
  let during = answer
  begun.resolve()
  await asked
  assertEquals([during, answer, await writing], [undefined, true, 'written'])
})

test('a finish a newer fence overtook confirms its revision while that fence is still being raised', async () => {
  let time = clock(), turns = fenceTurns(), { state, copy } = fixture()
  state.put(0, 'page', 'before')
  let at = 0, begins = 0
  let stalled = Promise.withResolvers<void>()
  let finishing = Promise.withResolvers<void>()
  let door: ServingCopyDoor = {
    ...copy,
    // The second fence stands at the copy, and its answer is on the way.
    begin: async (committed) => {
      let revision = state.begin(committed)
      if (++begins == 2) await stalled.promise
      return revision
    },
    finish: (revision) => finishing.promise.then(() => state.finish(revision)),
  }
  let write = (revision: number) => at = revision
  let first = await turns.fenced(
    door,
    (revision) => {
      write(revision)
      turns.released(revision)
    },
    () => at,
    time,
  ).then(() => at)
  let second = turns.fenced(door, write, () => at, time)
  await flush()
  let answer: boolean | undefined
  let asked = Promise.resolve(
    turns.confirmed(first, () => Promise.resolve(), time),
  ).then((seen) => answer = seen)
  await flush()
  let before = answer
  finishing.resolve()
  await flush()
  await time.advance(5)
  await flush()
  assertEquals([begins, before, answer], [2, undefined, true])
  stalled.resolve()
  await Promise.all([asked, second])
})

test('a copy told of a commit under a newer fence drops the answers from before it', async () => {
  let time = clock()
  let copy = new ServingCopy({
    persistence: { read: () => undefined, write: () => {} },
    clock: time,
  })
  copy.put(0, 'page', 'before')
  let first = copy.begin(), second = copy.begin(0)
  await time.advance(PAUSED)
  let stood = copy.read('page').body
  let told = copy.finish(first)
  assertThrows(() => copy.read('page'))
  assertEquals([stood, told, copy.revision, copy.finish(second)], [
    'before',
    null,
    second,
    true,
  ])
})

test('a read gives up at RAISING on a fence that never stands', async () => {
  let time = clock(), turns = fenceTurns(), { copy } = fixture()
  let stuck: ServingCopyDoor = { ...copy, begin: () => new Promise(() => {}) }
  void turns.fenced(stuck, () => 'written', () => 5, time)
  let answer: boolean | undefined
  let asked = Promise.resolve(turns.confirmed(5, () => Promise.resolve(), time))
    .then((seen) => answer = seen)
  await time.advance(RAISING - 1)
  await flush()
  let during = answer
  await time.advance(1)
  await asked
  assertEquals([during, answer], [undefined, false])
})

test('a confirm reports on its clock when the copy stood up and when it was proven', async () => {
  let time = clock(), turns = fenceTurns(), { state, copy } = fixture()
  let begun = Promise.withResolvers<void>()
  let slow: ServingCopyDoor = {
    ...copy,
    begin: (committed) => begun.promise.then(() => state.begin(committed)),
  }
  let stages: [string, number][] = []
  let writing = turns.fenced(slow, () => 'written', () => 5, time)
  let asked = Promise.resolve(
    turns.confirmed(5, () => Promise.resolve(), time, (name, ms) => {
      stages.push([name, ms])
    }),
  )
  await time.advance(40)
  begun.resolve()
  assertEquals([await asked, await writing], [true, 'written'])
  assertEquals(stages, [['confirm_down', 40], ['confirm_proven', 40]])
})

test('a confirm that ends unproven reports the lapse on its clock', async () => {
  let time = clock(), turns = fenceTurns()
  let stages: [string, number][] = []
  let asked = Promise.resolve(
    turns.confirmed(5, () => Promise.resolve(), time, (name, ms) => {
      stages.push([name, ms])
    }),
  )
  await time.advance(LOWERED)
  assertEquals([await asked, stages], [false, [['confirm_lapsed', LOWERED]]])
})
