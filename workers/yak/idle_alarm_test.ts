// The clock settles the initial lens mover, then leaves a schedule-free app
// asleep across alarms and evictions. No live object or store is contacted.
import { assertEquals } from '@std/assert'
import { test, tick, until } from '@yaks/testing'
import { Store } from './graph.ts'
import { platform, seededState, state } from './testing.ts'
import type { Handler } from '@yaks/effects'
import type { Load } from '@yaks/host'
import { load } from './load.ts'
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
  let store = new Store(ctx)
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
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(await ctx.storage.getAlarm(), next)
})

// Hold or observe a handler at the effects facet. Legacy upload deletion
// needs no target row, and the fixture needn't contact another store.
let uploadEffect = (delete_upload: Handler): Load => async (plugin, facet) =>
  plugin == '@yaks/directory' && facet == 'effects'
    ? { effects: () => ({ delete_upload }) }
    : await load(plugin, facet)

test('a run holds the alarm a minute out while it is in flight', async () => {
  let answer = () => {}, began = () => {}
  let held = new Promise<void>((resolve) => answer = resolve)
  let started = new Promise<void>((resolve) => began = resolve)
  let controlled = uploadEffect(async () => {
    began()
    await held
  })
  await using p = platform('running-effect-alarm')
  let ctx = state()
  let now = Date.now()
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], { now: () => now }, controlled),
  )
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  await ctx.storage.deleteAlarm()
  assertEquals(
    (await kernel(store, [{
      entity: { eid: crypto.randomUUID() },
      effect: {
        handler: 'delete_upload',
        kind: 'removed',
        comp: 'blob',
        state: 'pending',
        at: new Date(now).toISOString(),
      },
    }])).status,
    200,
  )
  try {
    await alarm(store)
    await started
    await ctx.storage.deleteAlarm()
    now += 1000
    await alarm(store)
    assertEquals(await ctx.storage.getAlarm(), now + Store.RETRY)
  } finally {
    answer()
  }
})

test('a later alarm runs available work while a document is still extracting', async () => {
  let held = Promise.withResolvers<void>()
  let began = false
  let deleted = false
  let extracting: Load = async (plugin, facet) =>
    plugin == 'yak/documents' && facet == 'effects'
      ? {
        effects: () => ({
          document_extract: async () => {
            began = true
            await held.promise
          },
        }),
      }
      : await load(plugin, facet)
  let controlled: Load = async (plugin, facet) =>
    plugin == '@yaks/directory' && facet == 'effects'
      ? { effects: () => ({ delete_upload: () => void (deleted = true) }) }
      : await extracting(plugin, facet)
  await using p = platform('overlapping-effect-alarms')
  let ctx = state()
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
  )
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  let pending = (handler: string, comp: string) => ({
    entity: { eid: crypto.randomUUID() },
    effect: {
      handler,
      kind: 'created',
      comp,
      state: 'pending',
      at: new Date().toISOString(),
    },
  })
  try {
    assertEquals(
      (await kernel(store, [pending('document_extract', 'attachment')])).status,
      200,
    )
    await alarm(store)
    await until(() => began)
    assertEquals(
      (await kernel(store, [pending('delete_upload', 'blob')])).status,
      200,
    )
    await alarm(store)
    await until(() => deleted)
  } finally {
    held.resolve()
  }
})

test('an app alarm leaves excess work queued until an effect frees a slot', async () => {
  let runs: ReturnType<typeof Promise.withResolvers<void>>[] = []
  let controlled = uploadEffect(async () => {
    let run = Promise.withResolvers<void>()
    runs.push(run)
    await run.promise
  })
  await using p = platform('bounded-effect-alarms')
  let ctx = state()
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
  )
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  let deletes = Array.from({ length: 5 }, () => ({
    entity: { eid: crypto.randomUUID() },
    effect: {
      handler: 'delete_upload',
      kind: 'removed',
      comp: 'blob',
      state: 'pending',
      at: new Date().toISOString(),
    },
  }))
  assertEquals((await kernel(store, deletes)).status, 200)
  try {
    await alarm(store)
    await until(() => runs.length >= 4)
    await alarm(store)
    assertEquals(runs.length, 4)
    runs[0].resolve()
    await until(() => runs.length == 5)
  } finally {
    for (let run of runs) run.resolve()
  }
  await p.settled()
})

test('selecting a release does not wait for an in-flight effect', async () => {
  let held = Promise.withResolvers<void>()
  let started = Promise.withResolvers<void>()
  let controlled = uploadEffect(async () => {
    started.resolve()
    await held.promise
  })
  await using p = platform('release-effect-alarm')
  let ctx = state()
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
  )
  let request = (
    path: string,
    release: string,
    body?: unknown,
    base?: string,
  ) =>
    new Request(`http://store${path}`, {
      headers: {
        ...headers,
        'x-yak-kernel': '1',
        'x-yak-release': release,
        ...base ? { 'x-yak-base-release': base } : {},
      },
      method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  assertEquals((await store.fetch(request('/vocab', '1', {}))).status, 200)
  let tools = { current: { description: 'Current release' } }
  assertEquals(
    (await store.fetch(request('/tools', '2', tools, '1'))).status,
    200,
  )
  assertEquals(
    (await kernel(store, [{
      entity: { eid: crypto.randomUUID() },
      effect: {
        handler: 'delete_upload',
        kind: 'removed',
        comp: 'blob',
        state: 'pending',
        at: new Date().toISOString(),
      },
    }])).status,
    200,
  )
  let notice: Promise<void> | undefined
  try {
    await alarm(store)
    await started.promise
    let received: Response | undefined
    notice = store.fetch(request('/released', '2', { version: 2 })).then(
      (res) => void (received = res),
    )
    let answer = await until(() => received, { label: 'release notice' })
    assertEquals(answer.status, 200)
    assertEquals(await answer.json(), { version: 2 })
    assertEquals(
      await (await store.fetch(request('/tools', '2'))).json(),
      tools,
    )
  } finally {
    held.resolve()
    await notice
  }
})

test('a failed effect run the kernel retries is worked again', async () => {
  await using p = platform('retry-effect-alarm')
  let ctx = state()
  let worked: string[] = []
  let controlled = uploadEffect(({ entity }) => void worked.push(entity.eid))
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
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
  assertEquals(worked, [])
  assertEquals(await (await retry(true)).json(), { retried: 1 })
  await p.settled()
  assertEquals(worked, [target])
  let read = await store.fetch(
    new Request(`http://store/query?q=.entity.eid=${eid}`, { headers }),
  )
  assertEquals(await read.json(), [])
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

test('a run open across a pool replacement holds up no other effect', async () => {
  let held = Promise.withResolvers<void>()
  let extracted = 0, deleted = false
  let controlled: Load = async (plugin, facet) =>
    facet == 'effects' && plugin == 'yak/documents'
      ? {
        effects: () => ({
          document_extract: async () => {
            extracted++
            await held.promise
          },
        }),
      }
      : await uploadEffect(() => void (deleted = true))(plugin, facet)
  await using p = platform('replaced-effect-pool')
  let ctx = state()
  let store = p.register(
    'ada/idle',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
  )
  assertEquals((await kernel(store, [])).status, 200)
  await p.settled()
  let pending = (handler: string, comp: string) => [{
    entity: { eid: crypto.randomUUID() },
    effect: {
      handler,
      kind: 'created',
      comp,
      state: 'pending',
      at: new Date().toISOString(),
    },
  }]
  try {
    await kernel(store, pending('document_extract', 'attachment'))
    await alarm(store)
    await until(() => extracted)
    // New words build a new graph, and with it a new pool.
    let taught = await store.fetch(
      new Request('http://store/vocab', {
        method: 'POST',
        headers: { ...headers, 'x-yak-kernel': '1' },
        body: JSON.stringify({ $defs: { pebble: { component: true } } }),
      }),
    )
    assertEquals(taught.status, 200)
    await taught.body?.cancel()
    await kernel(store, pending('delete_upload', 'blob'))
    await alarm(store)
    await until(() => deleted)
    // The new pool leaves the run still going alone.
    assertEquals(extracted, 1)
  } finally {
    held.resolve()
  }
  await p.settled()
})

test('a deploy pass waits for no run, so a slow one holds up no other effect', async () => {
  let held = Promise.withResolvers<void>()
  let packing = false, purged = false
  let controlled: Load = async (plugin, facet) =>
    facet != 'effects'
      ? await load(plugin, facet)
      : plugin == '@yaks/directory'
      ? {
        effects: () => ({
          purge_pages: () => void (purged = true),
          git_pack: async () => {
            packing = true
            await held.promise
          },
        }),
      }
      : {}
  await using p = platform('deploy-effect-alarm')
  let ctx = state()
  let open = (id: string) =>
    new Store(
      ctx,
      { CF_VERSION_METADATA: { id } },
      [],
      undefined,
      controlled,
    )
  let write = async (store: Store, handler: string) => {
    let answer = await store.fetch(
      new Request('http://store/apply', {
        method: 'POST',
        headers: {
          'x-store': 'yak/platform',
          'x-yak-kind': 'directory',
          'x-yak-kernel': '1',
        },
        body: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          effect: {
            handler,
            kind: 'created',
            comp: 'ref',
            state: 'pending',
            at: new Date().toISOString(),
          },
        }]),
      }),
    )
    assertEquals(answer.status, 200)
    await answer.body?.cancel()
  }
  let store = p.register('yak/platform', ctx, () => open('one'))
  await write(store, 'git_pack')
  let ringing = alarm(store)
  try {
    await until(() => packing)
    await write(store, 'purge_pages')
    await until(() => ctx.storage.getAlarm())
    ringing = Promise.all([ringing, alarm(store)]).then(() => {})
    await until(() => purged)
  } finally {
    held.resolve()
    await ringing
  }
  await p.settled()
})

test('a slow platform job holds up no effect, and fires once while it runs', async () => {
  let held = Promise.withResolvers<void>()
  let fired = 0, purged = false
  let directory = (await load('@yaks/directory', 'graph'))!
  let controlled: Load = async (plugin, facet) =>
    plugin == '@yaks/directory' && facet == 'graph'
      ? {
        ...directory,
        plugins: (host, options) => [...directory.plugins!(host, options), {
          name: 'slow job',
          rules: [{
            phase: 'effect',
            match: '.wake, *fired, .doc, doc.title=slow',
            run: async () => {
              fired++
              await held.promise
              return undefined
            },
          }],
        }],
      }
      : facet != 'effects'
      ? await load(plugin, facet)
      : plugin == '@yaks/directory'
      ? { effects: () => ({ purge_pages: () => void (purged = true) }) }
      : {}
  await using p = platform('slow-job-alarm')
  let ctx = state()
  let store = p.register(
    'yak/platform',
    ctx,
    () => new Store(ctx, {}, [], undefined, controlled),
  )
  let write = async (row: Record<string, unknown>) => {
    let answer = await store.fetch(
      new Request('http://store/apply', {
        method: 'POST',
        headers: {
          'x-store': 'yak/platform',
          'x-yak-kind': 'directory',
          'x-yak-kernel': '1',
        },
        body: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          ...row,
        }]),
      }),
    )
    assertEquals(answer.status, 200, await answer.text())
  }
  await write({
    doc: { title: 'slow' },
    wake: { at: new Date(Date.now() - 1000).toISOString() },
  })
  let ringing = alarm(store)
  try {
    await until(() => fired)
    await write({
      effect: {
        handler: 'purge_pages',
        kind: 'created',
        comp: 'ref',
        state: 'pending',
        at: new Date().toISOString(),
      },
    })
    ringing = Promise.all([ringing, alarm(store)]).then(() => {})
    await until(() => purged)
    assertEquals(fired, 1)
  } finally {
    held.resolve()
    await ringing
  }
  await p.settled()
  assertEquals(fired, 1)
})
