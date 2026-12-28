// The clock settles the initial lens mover, then leaves a schedule-free app
// asleep across alarms and evictions. No live object or store is contacted.
import { assertEquals } from '@std/assert'
import { test, tick, until } from '@yaks/testing'
import { takingBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { Store } from './graph.ts'
import { INSTALLS, platform, seededState, state } from './testing.ts'
import type { Env } from './env.ts'
import words from '../../apps/vale/vocab.json' with { type: 'json' }

const headers = {
  'x-store': 'ada/idle',
  'x-yak-access': 'private',
  'x-yak-role': 'owner',
  'x-yak-person': 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  'x-yak-app': 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',
}

let alarm = async (store: Store) => {
  await store.alarm()
  await tick()
}

let app = (ctx: ReturnType<typeof state>) => {
  let store: Store = new Store(
    ctx,
    takingBells(Object.values(bells), () => store, INSTALLS),
  )
  let post = (path: string, body: unknown) =>
    store.fetch(
      new Request(`http://store${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
  return { store, post }
}

let idle = async (ctx: ReturnType<typeof state>) => {
  let { store, post } = app(ctx)
  assertEquals((await post('/vocab', words)).status, 200)
  await ctx.storage.deleteAlarm()
  await alarm(store)
  await until(async () => {
    let res = await store.fetch(
      new Request('http://store/move', {
        method: 'POST',
        headers: { ...headers, 'x-yak-kernel': '1' },
      }),
    )
    let held = await res.json() as {
      rules: { done?: string; live?: boolean }[]
    }
    return held.rules.every((r) => !r.live || r.done)
  })
  await ctx.settled()
  await ctx.storage.deleteAlarm()
  await alarm(store)
  return { store, post }
}

let sleeping = seededState(idle)

test('an idle Vale-shaped store sleeps after the initial lens pass', async () => {
  let ctx = await sleeping()
  let { store } = app(ctx)
  assertEquals(await ctx.storage.getAlarm(), null)
  await alarm(store)
  assertEquals(await ctx.storage.getAlarm(), null)
  store = new Store(ctx)
  await alarm(store)
  assertEquals(await ctx.storage.getAlarm(), null)
})

test('a comment owes no unhandled effect and leaves its app store asleep', async () => {
  let ctx = await sleeping()
  let { store, post } = app(ctx)
  let target = crypto.randomUUID()
  assertEquals(
    (await post('/apply', [
      { entity: { eid: target }, doc: { title: 'A target' } },
      {
        entity: { eid: crypto.randomUUID() },
        comment: { target },
        doc: { body: 'A comment' },
      },
    ])).status,
    200,
  )
  await alarm(store)
  assertEquals(await ctx.storage.getAlarm(), null)
  let pending = await store.fetch(
    new Request(
      'http://store/query?q=.effect.state=pending',
      { headers },
    ),
  )
  assertEquals(await pending.json(), [])
})

test('old unhandled pending effects stay stored without waking an app', async () => {
  let ctx = await sleeping()
  let { store } = app(ctx)
  let eid = crypto.randomUUID()
  let wrote = await store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...headers, 'x-yak-kernel': '1' },
      body: JSON.stringify([{
        entity: { eid },
        effect: {
          handler: 'mail_inbox',
          kind: 'created',
          comp: 'comment',
          state: 'pending',
          next: new Date().toISOString(),
        },
      }]),
    }),
  )
  assertEquals(wrote.status, 200)
  await alarm(store)
  assertEquals(await ctx.storage.getAlarm(), null)
  let read = await store.fetch(
    new Request(
      `http://store/query?q=.effect.state=pending&.entity.eid=${eid}`,
      { headers },
    ),
  )
  assertEquals((await read.json()).length, 1)
  store = new Store(ctx)
  await alarm(store)
  assertEquals(await ctx.storage.getAlarm(), null)
})

test('a handled pending effect arms the app alarm for its next attempt', async () => {
  let ctx = await sleeping()
  let { store } = app(ctx)
  let next = Date.now() + 120_000
  let wrote = await store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...headers, 'x-yak-kernel': '1' },
      body: JSON.stringify([{
        entity: { eid: crypto.randomUUID() },
        effect: {
          handler: 'call_ready',
          kind: 'matched',
          comp: 'call',
          state: 'pending',
          next: new Date(next).toISOString(),
        },
      }]),
    }),
  )
  assertEquals(wrote.status, 200)
  await alarm(store)
  await until(async () => await ctx.storage.getAlarm() == next)
})

// An instance a deploy cut off spent its alarm without arming the next one.
let effect = (next: number) => ({
  entity: { eid: crypto.randomUUID() },
  effect: {
    handler: 'call_ready',
    kind: 'matched',
    comp: 'call',
    state: 'pending',
    next: new Date(next).toISOString(),
  },
})

let kernel = (store: Store, body: unknown) =>
  store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...headers, 'x-yak-kernel': '1' },
      body: JSON.stringify(body),
    }),
  )

test('a new incarnation re-arms the alarm its pending effects owe', async () => {
  let ctx = await sleeping()
  let { store } = app(ctx)
  let next = Date.now() + 120_000
  assertEquals((await kernel(store, [effect(next)])).status, 200)
  await ctx.storage.deleteAlarm()
  store = new Store(ctx)
  let read = await store.fetch(
    new Request('http://store/query?q=.effect.state=pending', { headers }),
  )
  assertEquals((await read.json()).length, 1)
  // Re-armed behind the answer, which waits for none of it.
  await ctx.settled()
  assertEquals(await ctx.storage.getAlarm(), next)
})

test("a new incarnation comes back for a worker's run once its claim lapses", async () => {
  let ctx = await sleeping()
  let rings = 0
  let STEPS = {
    fetch: () => {
      rings++
      return Promise.resolve(new Response(null, { status: 202 }))
    },
  }
  let now = Date.now(), lapses = now + 13_000
  let open = () => new Store(ctx, { STEPS }, [], { now: () => now })
  let wrote = await kernel(open(), [{
    entity: { eid: crypto.randomUUID() },
    effect: {
      handler: 'call_ready',
      target: crypto.randomUUID(),
      comp: 'call',
      kind: 'matched',
      state: 'pending',
      attempts: 1,
      at: new Date(now).toISOString(),
      lease_owner: crypto.randomUUID(),
      lease_token: crypto.randomUUID(),
      lease_expiry: new Date(lapses).toISOString(),
    },
  }])
  assertEquals(wrote.status, 200)
  await ctx.settled()
  await ctx.storage.deleteAlarm()
  rings = 0
  let store = open()
  let read = await store.fetch(
    new Request('http://store/query?q=.effect.state=pending', { headers }),
  )
  assertEquals((await read.json()).length, 1)
  await ctx.settled()
  assertEquals([await ctx.storage.getAlarm(), rings], [lapses, 0])
  now = lapses + 1
  await ctx.storage.deleteAlarm()
  await alarm(store)
  await ctx.settled()
  assertEquals(rings, 1)
})

test('a failed effect run the kernel retries is owed again, and its worker rung', async () => {
  await using p = platform('retry-effect-alarm')
  let ctx = state()
  let rings = 0
  let UPKEEP = {
    fetch: () => {
      rings++
      return Promise.resolve(new Response(null, { status: 202 }))
    },
  } as unknown as Env['UPKEEP']
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, { UPKEEP }),
  )
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  let eid = crypto.randomUUID(), target = crypto.randomUUID()
  let failed = {
    entity: { eid },
    effect: {
      handler: 'delete_upload',
      kind: 'removed',
      comp: 'blob',
      target,
      state: 'failed',
      at: new Date().toISOString(),
    },
  }
  assertEquals((await kernel(store, [failed])).status, 200)
  let retry = (kernel: boolean) =>
    store.fetch(
      new Request('http://store/effects?of=delete_upload', {
        method: 'POST',
        headers: kernel ? { ...headers, 'x-yak-kernel': '1' } : headers,
      }),
    )
  assertEquals((await retry(false)).status, 404)
  assertEquals(rings, 0)
  assertEquals(await (await retry(true)).json(), { retried: 1 })
  await until(() => rings)
  let read = await store.fetch(
    new Request(`http://store/query?q=.entity.eid=${eid}%26?effect`, {
      headers,
    }),
  )
  assertEquals((await read.json())[0].effect.state, 'pending')
})

test('a store hands its runs to a worker through the kernel and no one else', async () => {
  await using p = platform('worker-door')
  let ctx = state()
  let store = p.register('ada/idle', ctx, () => new Store(ctx, {}))
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  let claim = (more: Record<string, string>) =>
    store.fetch(
      new Request('http://store/effects/claim', {
        method: 'POST',
        headers: { ...headers, ...more },
        body: JSON.stringify({
          handlers: ['delete_upload'],
          owner: crypto.randomUUID(),
        }),
      }),
    )
  assertEquals((await claim({})).status, 404)
  let answer = await claim({ 'x-yak-kernel': '1' })
  assertEquals([answer.status, await answer.json()], [200, []])
})
