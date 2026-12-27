/// <reference lib="deno.ns" />
// A store and its `letters` worker, each composed apart: the store has none of
// the handler's code, and the two meet only through the ring and the door.
import { AsyncLocalStorage } from 'node:async_hooks'
import { clock, equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Load } from '@yaks/host'
import type { Config } from '@yaks/host/config'
import type { Handlers } from '@yaks/effects'
import { effectDoc } from '@yaks/effects/vocab'
import { children } from './children.ts'
import { composed } from './compose.ts'
import * as machine from './graph.ts'
import { Durable } from './object.ts'
import { type Rung, rung, type WorkFailure, type Working } from './rung.ts'
import { durable } from './testing.ts'

let vocab = {
  docs: [effectDoc, {
    $defs: {
      letter: {
        component: true,
        properties: { to: { type: 'string' }, sent: { type: 'boolean' } },
      },
      mail_post: { effect: true, created: ['letter'] },
    },
  }],
}
let TRUST = { 'x-trusted': '1' }

// What the runtime counts toward its subrequest depth limit (./resets.ts
// `looped`): an object makes every call at the depth of its newest event still
// running, or of its newest where all have returned (workerd io-context.c++
// `getIncomingRequestForIoChannels`). A call's is its caller's and one more, an
// alarm's is zero.
type Actor = { running: { depth: number }[]; last: number }
let actor = (): Actor => ({ running: [], last: 0 })
let calling = new AsyncLocalStorage<Actor>()
let depthNow = () => {
  let at = calling.getStore()
  return at ? at.running.at(-1)?.depth ?? at.last : -1
}
let took = async <T>(at: Actor, depth: number, run: () => Promise<T>) => {
  let event = { depth }
  at.last = depth
  at.running.push(event)
  try {
    return await calling.run(at, run)
  } finally {
    at.running.splice(at.running.indexOf(event), 1)
  }
}

let made = (
  mail_post: Handlers[string],
  queued = false,
  // How many runs a room of the worker takes at once; none has it no rooms.
  roomed = 0,
  lent: Pick<Rung, 'staying' | 'clock'> = {},
) => {
  let pending = new Set<Promise<unknown>>()
  let waitUntil = (work: Promise<unknown>) => {
    pending.add(work)
    work.then(() => pending.delete(work), () => pending.delete(work))
  }
  let settled = async () => {
    while (pending.size) await Promise.allSettled([...pending])
  }
  let errors: string[] = [], failed: [unknown, string, WorkFailure?][] = []
  let line = { cut: false }
  let service = {
    fetch: (request: Request): Promise<Response> =>
      line.cut
        ? Promise.reject(new Error('the call was dropped'))
        : took(actor(), depthNow() + 1, () =>
          letters.fetch(request, env, { waitUntil })),
  }
  // A Queue delivers after the send has answered.
  let queue = {
    send: (body: unknown) => {
      waitUntil(
        Promise.resolve().then(() =>
          letters.queue({ messages: [{ body }] }, env)
        ),
      )
      return Promise.resolve()
    },
  }
  let config: Config = {
    plugins: ['mail', {
      use: 'machine',
      with: { workers: { letters: queued ? queue : service } },
    }],
    workers: { letters: { realtime: true, plugins: ['mail'] } },
  }
  let facets = (own: Record<string, unknown>): Load => (plugin, name) =>
    Promise.resolve(
      (plugin == 'machine' ? { graph: machine } : own as Record<string, never>)[
        name as 'graph'
      ] ?? null,
    ) as ReturnType<Load>
  let inStore = facets({
    vocab,
    get effects() {
      throw new Error("the store loaded its worker's code")
    },
  })
  let inWorker = facets({ vocab, effects: { effects: () => ({ mail_post }) } })

  let storage = durable()
  // An instance of the one object: another over the same storage is what an
  // eviction or a deploy leaves.
  let instance = () =>
    new Durable(
      {
        id: { name: 'shop' },
        storage,
        acceptWebSocket() {},
        getWebSockets: () => [],
        waitUntil,
      },
      composed(config, inStore, {
        trust: (request, graph) =>
          request.headers.has('x-trusted') ? { graph, actor: null } : undefined,
        report: (e) => void errors.push((e as Error).message),
      }),
    )
  let at = { object: instance() }, store = actor()
  let arrive = (request: Request) =>
    took(store, depthNow() + 1, () => at.object.fetch(request))
  let env = {
    STORE: {
      idFromName: (name: string): unknown => name,
      get: () => ({ fetch: (request: Request) => arrive(request) }),
    },
  }
  // The Worker's own objects. The runtime runs one alarm of an object at a
  // time, after the call that set it.
  let rooms = new Map<string, { fetch(r: Request): Promise<Response> }>()
  let ROOMS = {
    idFromName: (name: string): unknown => name,
    get: (id: unknown): { fetch(r: Request): Promise<Response> } => {
      let name = String(id), held = rooms.get(name)
      if (held) return held
      let kept = new Map<string, unknown>(), last = Promise.resolve()
      let own = actor()
      let room: InstanceType<typeof letters.Room> = new letters.Room({
        storage: {
          get: <T>(key: string) => Promise.resolve(kept.get(key) as T),
          put: (key, value) => Promise.resolve(void kept.set(key, value)),
          setAlarm: () => {
            last = last.then(() => took(own, 0, () => room.alarm()))
            waitUntil(last)
            return Promise.resolve()
          },
        },
      }, env)
      let door = {
        fetch: (request: Request) =>
          took(own, depthNow() + 1, () => room.fetch(request)),
      }
      rooms.set(name, door)
      return door
    },
  }
  let letters: Working<typeof env> = rung('letters', config, inWorker, (e) => ({
    ...roomed ? { rooms: ROOMS, max: roomed } : {},
    ...lent,
    children: children({ binding: e.STORE }),
    headers: TRUST,
    report: (e, entry, work) => {
      errors.push((e as Error).message)
      failed.push([e, entry, work])
    },
  }))
  let send = (path: string, body: unknown, headers = {}) =>
    arrive(
      new Request(`https://do${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
  let read = async (q: string): Promise<Bundle[]> =>
    await (await at.object.fetch(new Request(`https://do/query?q=${q}`))).json()
  let restart = () => void (at.object = instance())
  let consume = (body: unknown) => letters.queue({ messages: [{ body }] }, env)
  return {
    at,
    send,
    read,
    settled,
    restart,
    line,
    errors,
    failed,
    storage,
    service,
    consume,
    rooms,
  }
}
let letter = [{ entity: { eid: 'l1' }, letter: { to: 'ada@example.com' } }]
let sent = async (read: (q: string) => Promise<Bundle[]>) =>
  (await read('.letter')).map((b) => (b.letter as { sent?: boolean }).sent)

test('a write is answered while its letter waits in the other Worker, which then sends it', async () => {
  let gate = Promise.withResolvers<void>()
  let s = made(async ({ entity }, _tx, write) => {
    await gate.promise
    write([{ entity, letter: { sent: true } }])
  })
  // The handler cannot end before the gate opens, so a store that awaited it
  // would never answer.
  equal((await s.send('/apply', letter)).status, 200)
  equal((await s.read('.effect')).length, 1)
  gate.resolve()
  await s.settled()
  equal(await sent(s.read), [true])
  equal(await s.read('.effect'), [])
  equal(s.errors, [])
})

test("a dropped ring costs a wait: the alarm's own gets the run done", async () => {
  let s = made(({ entity }, _tx, write) =>
    write([{ entity, letter: { sent: true } }])
  )
  s.line.cut = true
  await s.send('/apply', letter)
  await s.settled()
  equal((await s.read('.effect')).length, 1)
  equal(s.errors, ['the call was dropped'])
  equal(await s.storage.getAlarm() != null, true)
  s.line.cut = false
  s.restart()
  await s.at.object.alarm()
  await s.settled()
  equal(await sent(s.read), [true])
  equal(await s.read('.effect'), [])
})

test('a rung Worker answers before the run it takes is done', async () => {
  let gate = Promise.withResolvers<void>()
  let s = made(async ({ entity }, _tx, write) => {
    await gate.promise
    write([{ entity, letter: { sent: true } }])
  })
  s.line.cut = true
  await s.send('/apply', letter)
  await s.settled()
  s.line.cut = false
  // The gate opens only after the answer, so one that waited never comes.
  let answer = await s.service.fetch(
    new Request('https://worker/ring', {
      method: 'POST',
      body: JSON.stringify({ kind: '', name: 'shop' }),
    }),
  )
  equal(answer.status, 202)
  gate.resolve()
  await s.settled()
  equal(await sent(s.read), [true])
})

test('a caller the store does not trust claims nothing', async () => {
  let s = made(() => {})
  let ask = { handlers: ['mail_post'], owner: 'x' }
  equal((await s.send('/effects/claim', ask)).status, 404)
  equal((await s.send('/effects/claim', ask, TRUST)).status, 200)
})

test('a worker rung through a Queue takes the run, and holds its message until it is done', async () => {
  let gate = Promise.withResolvers<void>()
  let s = made(async ({ entity }, _tx, write) => {
    await gate.promise
    write([{ entity, letter: { sent: true } }])
  }, true)
  await s.send('/apply', letter)
  equal((await s.read('.effect')).length, 1)
  gate.resolve()
  await s.settled()
  equal(await sent(s.read), [true])
  // A message sent twice finds nothing left.
  await s.consume({ kind: '', name: 'shop' })
  equal(s.errors, [])
})

test('a store its Queue-rung worker cannot reach costs a report, not the message', async () => {
  let s = made(() => {}, true)
  let gone = new Error('gone')
  s.at.object = {
    fetch: () => Promise.reject(gone),
  } as unknown as Durable
  await s.consume({ kind: '', name: 'shop' })
  equal(s.errors, ['gone'])
  let [[error, entry, work]] = s.failed
  equal(error === gone, true)
  equal(entry, 'work letters')
  equal(work, { kind: '', store: 'shop', operation: 'POST /effects/claim' })
})

test('a claim the store refused unserved is sent again, and its run is done', async () => {
  let time = clock(1_000_000)
  let s = made(
    ({ entity }, _tx, write) => write([{ entity, letter: { sent: true } }]),
    false,
    0,
    { clock: time },
  )
  s.line.cut = true
  await s.send('/apply', letter)
  await s.settled()
  s.errors.length = 0
  let store = s.at.object, refused = Promise.withResolvers<void>()
  let claims = 0
  s.at.object = {
    fetch: (request: Request) => {
      if (!request.url.endsWith('/effects/claim') || ++claims > 1) {
        return store.fetch(request)
      }
      refused.resolve()
      return Promise.reject(
        Object.assign(new Error('queued too long'), { overloaded: true }),
      )
    },
  } as unknown as Durable
  let done = s.consume({ kind: '', name: 'shop' })
  await refused.promise
  await time.advance(1000)
  await done
  equal(claims > 1, true)
  equal(await sent(s.read), [true])
  equal(s.errors, [])
})

// What a store's replaced instance throws to its caller, as the runtime hands
// it over.
let reset = () =>
  Object.assign(
    new Error('Durable Object reset because its code was updated.'),
    { retryable: true, durableObjectReset: true, remote: true },
  )
for (let path of ['/effects/claim', '/effects/land']) {
  let again = path == '/effects/claim'
  test(`a deploy that cuts off ${path} has it sent ${again ? 'again' : 'only once'}`, async () => {
    let time = clock(1_000_000)
    let s = made(
      async ({ entity }, _tx, _write, attempt) => {
        await attempt!.land!([{ entity, letter: { sent: true } }])
      },
      false,
      0,
      { clock: time },
    )
    s.line.cut = true
    await s.send('/apply', letter)
    await s.settled()
    s.errors.length = 0
    let store = s.at.object, cut = Promise.withResolvers<void>(), calls = 0
    s.at.object = {
      fetch: (request: Request) => {
        if (!request.url.endsWith(path) || ++calls > 1) {
          return store.fetch(request)
        }
        cut.resolve()
        return Promise.reject(reset())
      },
    } as unknown as Durable
    let done = s.consume({ kind: '', name: 'shop' })
    await cut.promise
    await time.advance(1000)
    await done
    s.at.object = store
    equal(calls > 1, again)
    equal((await sent(s.read))[0] ?? false, again)
    if (again) equal(s.errors, [])
  })
}

for (let queued of [false, true]) {
  test(`a ring its room's reset lost is sent again, rung ${queued ? 'through a Queue' : 'as a service'}`, async () => {
    let time = clock(1_000_000)
    let s = made(
      ({ entity }, _tx, write) => write([{ entity, letter: { sent: true } }]),
      queued,
      1,
      { clock: time },
    )
    let lost = Promise.withResolvers<void>(), calls = 0
    s.rooms.set('0  shop', {
      fetch: () => {
        calls++
        // The next call finds the live room.
        s.rooms.delete('0  shop')
        lost.resolve()
        return Promise.reject(
          new Error(
            'Internal error while starting up Durable Object storage caused ' +
              'object to be reset; reference = rldj49ek',
          ),
        )
      },
    })
    await s.send('/apply', letter)
    await lost.promise
    await time.advance(1000)
    await s.settled()
    equal(calls, 1)
    equal(await sent(s.read), [true])
    equal(s.errors, [])
  })
}

for (let queued of [false, true]) {
  test(`as many rooms work as there are runs, rung ${queued ? 'through a Queue' : 'as a service'}`, async () => {
    let gate = Promise.withResolvers<void>(),
      five = Promise.withResolvers<void>()
    let going = 0
    // None may finish until all five are under way, so a sixth waiting its
    // turn, or one at a time, would never end.
    let s = made(
      async ({ entity }, _tx, write) => {
        if (++going == 5) five.resolve()
        await gate.promise
        write([{ entity, letter: { sent: true } }])
      },
      queued,
      1,
    )
    await s.send(
      '/apply',
      [1, 2, 3, 4, 5].map((n) => ({
        entity: { eid: `l${n}` },
        letter: { to: 'ada@example.com' },
      })),
    )
    await five.promise
    gate.resolve()
    await s.settled()
    equal(await sent(s.read), [true, true, true, true, true])
    equal(await s.read('.effect'), [])
    equal(s.errors, [])
  })
}

// Where the first run is still going a second on, whether the next goes to its
// room or to another.
for (let [staying, rooms] of [[1000, 2], [undefined, 1]] as const) {
  test(`a run ${staying ? 'after a room stops taking them goes to the next' : 'within the default time joins its room'}`, async () => {
    let gate = Promise.withResolvers<void>()
    let began = [1, 2].map(() => Promise.withResolvers<void>())
    let time = clock(1_000_000), n = 0
    let s = made(
      async ({ entity }, _tx, write) => {
        began[n++].resolve()
        await gate.promise
        write([{ entity, letter: { sent: true } }])
      },
      false,
      20,
      { clock: time, staying },
    )
    await s.send('/apply', letter)
    await began[0].promise
    await time.advance(1000)
    await s.send('/apply', [{ ...letter[0], entity: { eid: 'l2' } }])
    await began[1].promise
    gate.resolve()
    await s.settled()
    equal(s.rooms.size, rooms)
    equal(await sent(s.read), [true, true])
    equal(s.errors, [])
  })
}

// One room that holds them all, and a room for each.
for (let max of [20, 1]) {
  test(`a chain of runs, each written by the last before it ends, goes no deeper, ${max} to a room`, async () => {
    let depths: number[] = []
    let began = Array.from({ length: 21 }, () => Promise.withResolvers<void>())
    let s = made(
      async ({ entity }, _tx, write) => {
        let n = depths.push(depthNow())
        began[n].resolve()
        if (n < 20) {
          await s.send('/apply', [{
            ...letter[0],
            entity: { eid: `l${n + 1}` },
          }])
          // Still going when the next is taken, so its ring finds the room at
          // work.
          await began[n + 1].promise
        }
        write([{ entity, letter: { sent: true } }])
      },
      false,
      max,
    )
    await s.send('/apply', letter)
    await s.settled()
    equal(depths, Array(20).fill(0))
    equal(s.errors, [])
  })
}
