/// <reference lib="deno.ns" />
// A store and its `letters` worker, each composed apart: the store has none of
// the handler's code, and the two meet only through the ring and the door.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import type { Load } from '@yaks/host'
import type { Config } from '@yaks/host/config'
import type { Handlers } from '@yaks/effects'
import { effectDoc } from '@yaks/effects/vocab'
import { children } from './children.ts'
import { composed } from './compose.ts'
import * as machine from './graph.ts'
import { Durable } from './object.ts'
import { rung } from './rung.ts'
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

let made = (
  mail_post: Handlers[string],
  queued = false,
  roomed = false,
) => {
  let pending = new Set<Promise<unknown>>()
  let waitUntil = (work: Promise<unknown>) => {
    pending.add(work)
    work.then(() => pending.delete(work), () => pending.delete(work))
  }
  let settled = async () => {
    while (pending.size) await Promise.allSettled([...pending])
  }
  let errors: string[] = []
  let line = { cut: false }
  let service = {
    fetch: (request: Request): Promise<Response> =>
      line.cut
        ? Promise.reject(new Error('the call was dropped'))
        : letters.fetch(request, env, { waitUntil }),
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
  let at = { object: instance() }
  let env = {
    STORE: {
      idFromName: (name: string): unknown => name,
      get: () => ({ fetch: (request: Request) => at.object.fetch(request) }),
    },
  }
  // The Worker's own objects. The runtime runs one alarm of an object at a
  // time, after the call that set it.
  let rooms = new Map<string, { fetch(r: Request): Promise<Response> }>()
  let ROOMS = {
    idFromName: (name: string): unknown => name,
    get: (id: unknown) => {
      let name = String(id), held = rooms.get(name)
      if (held) return held
      let kept = new Map<string, unknown>(), last = Promise.resolve()
      let room = new letters.Room({
        storage: {
          get: <T>(key: string) => Promise.resolve(kept.get(key) as T),
          put: (key, value) => Promise.resolve(void kept.set(key, value)),
          setAlarm: () => {
            last = last.then(() => room.alarm())
            waitUntil(last)
            return Promise.resolve()
          },
        },
      }, env)
      rooms.set(name, room)
      return room
    },
  }
  let letters = rung('letters', config, inWorker, (e: typeof env) => ({
    ...roomed ? { rooms: ROOMS, max: 1 } : {},
    children: children({ binding: e.STORE }),
    headers: TRUST,
    report: (e) => void errors.push((e as Error).message),
  }))
  let send = (path: string, body: unknown, headers = {}) =>
    at.object.fetch(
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
  s.at.object = {
    fetch: () => Promise.reject(new Error('gone')),
  } as unknown as Durable
  await s.consume({ kind: '', name: 'shop' })
  equal(s.errors, ['gone'])
})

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
      true,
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
