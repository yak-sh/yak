import { faults } from '@yaks/api'
import { keyed } from '@yaks/sqlite/beside'
import { writeLog } from '@yaks/sqlite/writes'
import { keep } from '@yaks/api/log'
import { driver } from '@yaks/durable-object'
import { type Bundle, mint } from '@yaks/graph'
import { STALLED } from '@yaks/durable-object/resets'
import { resolvers } from '@yaks/fp'
import { clock, equal, ok, test } from '@yaks/testing'
import { ACROSS, BRANCH, STORE_STALL, WAKE, WHOLE } from '@yaks/store/door'
import { within } from '@yaks/workerd/defects'
import { EPOCH } from '@yaks/directory/directory-copy'
import { bells } from './config.ts'
import { Store } from './graph.ts'
import { KV, slotsOf } from '@yaks/store/store-schema'
import { requires } from '@yaks/sqlite'
import { state } from './testing.ts'
import { rows as directoryRows } from './directory-rows-probe.ts'
import { outbox } from '@yaks/directory/erasure-outbox'
import { erasedUpload } from '@yaks/blob/upload-erase'
import { memoryBucket } from '@yaks/blob/memory'
import { namespace } from '../../packages/workerd/testing.ts'
import { KIND } from '@yaks/durable-object/kind'

let name = 'ada/cookbook'
let listing = '/query?listing=1&q=.recipe%26%3Fdoc'
let manifest = {
  $defs: { recipe: { component: true, properties: {} } },
}
let testVersion = (id: string) => ({ CF_VERSION_METADATA: { id } })

let cookbook = async (access = 'public') => {
  let ctx = state(name)
  let app = mint(), person = mint()
  let row = { entity: { eid: mint() }, recipe: {}, doc: { title: 'Cake' } }
  let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
  let vouch = {
    'x-store': name,
    'x-yak-app': app,
    'x-yak-access': access,
    'x-yak-policy': '2',
    'x-yak-release': '1',
  }
  let request = (path: string, headers = {}, body?: unknown) =>
    new Request('http://store' + path, {
      headers: { ...vouch, ...headers },
      ...(body == null ? {} : { method: 'POST', body: JSON.stringify(body) }),
    })
  let version = testVersion('listing')
  let full = new Store(ctx, version)
  equal((await full.fetch(request('/vocab', owner, manifest))).status, 200)
  equal((await full.fetch(request('/apply', owner, [row]))).status, 200)
  let expected = await (await full.fetch(request(listing, owner))).text()
  await ctx.settled()
  // Its workers hear each ring and take nothing: what a store owes is not what
  // these tests read.
  let bell = {
    fetch: () => Promise.resolve(new Response(null, { status: 202 })),
  }
  let heard = Object.fromEntries(
    Object.values(bells).map((name) => [name, bell]),
  )
  let open = (bindings = version) => new Store(ctx, { ...heard, ...bindings })
  let wake = () =>
    new Request('http://store' + WAKE, {
      headers: { 'x-store': name, 'x-yak-kernel': '1' },
    })
  return { ctx, open, wake, request, app, row, expected, owner, person }
}

let read = async (answer: Response) =>
  [
    answer.status,
    answer.headers.has('x-yak-wake'),
    await answer.text(),
  ] as const

test('a page wake and its listing use the fitted reader together', async () => {
  let { ctx, open, wake, request, expected, owner } = await cookbook()
  using _db = ctx.storage
  let store = open()
  let [woken, listed] = await Promise.all([
    store.fetch(wake()),
    store.fetch(request(listing, { ...owner, [ACROSS]: '1' })),
  ])
  equal(await read(woken), [204, false, ''])
  equal(await read(listed), [200, false, expected])
  let write = await store.fetch(request('/apply', owner, [{
    entity: { eid: mint() },
    recipe: {},
    doc: { title: 'Toast' },
  }]))
  equal([write.status, write.headers.has('x-yak-wake')], [200, true])
  await ctx.settled()
})

test('a whole wake starts the full Store before its caller writes', async () => {
  let { ctx, open, request, owner } = await cookbook()
  using _db = ctx.storage
  let store = open()
  let woken = await store.fetch(
    new Request('http://store' + WAKE, {
      headers: { 'x-store': name, 'x-yak-kernel': '1', [WHOLE]: '1' },
    }),
  )
  equal(await read(woken), [204, false, ''])
  await ctx.settled()
  let write = await store.fetch(request('/apply', owner, [{
    entity: { eid: mint() },
    recipe: {},
    doc: { title: 'Toast' },
  }]))
  equal([write.status, write.headers.has('x-yak-wake')], [200, false])
  await ctx.settled()
})

test('a waking store says the words it borrows while its bucket reads hang', async () => {
  let { ctx, open, request, owner } = await cookbook()
  using _db = ctx.storage
  let uses = { photo: 'album' }
  equal((await open().fetch(request('/uses', owner, uses))).status, 200)
  await ctx.settled()
  let asked = 0
  let hung = open({
    ...testVersion('listing'),
    BLOBS: { get: () => (asked++, new Promise(() => {})) },
  } as unknown as ReturnType<typeof testVersion>)
  let answer = await hung.fetch(request('/uses'))
  equal([answer.status, await answer.json(), asked], [200, uses, 0])

  // Another release is selected by the full start, never read around it.
  let staged = { photo: 'gallery' }
  let next = { ...owner, 'x-yak-release': '2' }
  let full = open()
  equal(
    (await full.fetch(
      request('/uses', { ...next, 'x-yak-base-release': '1' }, staged),
    )).status,
    200,
  )
  await ctx.settled()
  equal(await (await open().fetch(request('/uses'))).json(), uses)
  equal(await (await open().fetch(request('/uses', next))).json(), staged)
  await ctx.settled()
})

test('a store that borrows words starts whole only for a read that names one', async () => {
  let { ctx, open, wake, request, expected, owner } = await cookbook()
  using _db = ctx.storage
  let across = { ...owner, [ACROSS]: '1' }
  equal(
    (await open().fetch(request('/uses', owner, { photo: 'album' }))).status,
    200,
  )
  await ctx.settled()
  let store = open({
    ...testVersion('listing'),
    STORE: namespace(() => Response.json([], { headers: { [EPOCH]: '1' } })),
  } as unknown as ReturnType<typeof testVersion>)
  equal(await read(await store.fetch(wake())), [204, false, ''])
  equal(
    await read(await store.fetch(request(listing, across))),
    [200, false, expected],
  )
  let borrowed = await store.fetch(
    request('/query?listing=1&q=.photo', across),
  )
  equal(borrowed.headers.has('x-yak-wake'), true)
  await borrowed.body?.cancel()
  await ctx.settled()
})

// The tracker's queue as a Store's invocation has it, and what it was sent.
let tracker = (taken: () => Promise<void> = () => Promise.resolve()) => {
  let rows: Bundle[] = []
  let ERRORS = {
    send: (batch: Bundle[]) => {
      rows.push(...batch)
      return taken()
    },
  }
  return {
    ERRORS,
    run: <T>(work: () => T) => within({ ERRORS }, { request: 'Store' }, work),
    filed: () =>
      rows.filter((row) => row.error).map((row) => {
        let { fault, tags } = row.error as {
          fault: string
          tags: Record<string, string>
        }
        return { fault, store: tags.store, call: tags.call, key: tags.key }
      }),
  }
}

let said = (answer: Promise<Response>) =>
  answer.then(
    async (r) => [r.status, (await r.json()).message],
    (e) => [500, e.message],
  )

test('a start whose bucket reads hang is reported and restarts the store, never serving past a rewind', async () => {
  let { ctx, open, request, expected, owner } = await cookbook()
  using _db = ctx.storage
  let time = clock(Date.now()), errors = tracker()
  let hung = open({
    ...testVersion('listing'),
    CLOCK: time,
    ERRORS: errors.ERRORS,
    BLOBS: { get: () => new Promise(() => {}) },
  } as unknown as ReturnType<typeof testVersion>)
  let answer = said(errors.run(() => hung.fetch(request('/vocab', owner))))
  await time.advance(4_000)
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await time.advance(2_000)
  equal(await answer, [500, STALLED])
  equal(ctx.pitr.aborts, 1)
  equal(errors.filed(), [{
    fault: STORE_STALL,
    store: name,
    call: 'BLOBS.get',
    key: `.store-rewinds/${name}`,
  }])
  let next = await open().fetch(request(listing, owner))
  equal([next.status, await next.text()], [200, expected])
  await ctx.settled()
})

test('a store whose first settlement stalls recovers its lost alarm once a later one succeeds', async () => {
  let { ctx, open, request, owner } = await cookbook()
  using _db = ctx.storage
  let time = clock(Date.now()), errors = tracker(), hangs = true
  let at = new Date(time.now() + 60_000).toISOString()
  let planned = await open().fetch(
    request('/apply', { ...owner, 'x-yak-kernel': '1' }, [
      { entity: { eid: mint() }, wake: { at } },
    ]),
  )
  equal(planned.status, 200, await planned.text())
  await ctx.settled()
  await ctx.storage.deleteAlarm()
  let store = open({
    ...testVersion('listing'),
    CLOCK: time,
    ERRORS: errors.ERRORS,
    BLOBS: {
      get: () => hangs ? new Promise(() => {}) : Promise.resolve(null),
    },
  } as unknown as ReturnType<typeof testVersion>)
  let answer = said(errors.run(() => store.fetch(request('/vocab', owner))))
  await time.advance(6_000)
  equal(await answer, [500, STALLED])
  await ctx.settled()
  equal(await ctx.storage.getAlarm(), null)
  hangs = false
  equal((await store.fetch(request('/vocab', owner))).status, 200)
  await ctx.settled()
  ok(await ctx.storage.getAlarm() != null, 'the lost alarm is set again')
})

// A started store erasing a photo, whose bucket never answers `hangs`.
let erasing = async (
  errors: ReturnType<typeof tracker>,
  hangs: 'list' | 'delete' = 'list',
) => {
  let { ctx, open, request, app, expected, owner } = await cookbook()
  let time = clock(Date.now())
  let space = mint(), photo = 'a'.repeat(64)
  let rows = [
    { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: app },
      app: { space, slug: 'cookbook', store: name, access: 'public' },
    },
  ]
  let calls: unknown[] = [], asked = resolvers<void>()
  let hang = (key: unknown) => {
    calls.push(key)
    asked.resolve()
    return new Promise(() => {})
  }
  let store = open({
    ...testVersion('listing'),
    CLOCK: time,
    ERRORS: errors.ERRORS,
    STORE: namespace(() => Response.json(rows, { headers: { [EPOCH]: '1' } })),
    BLOBS: {
      get: () => Promise.resolve(null),
      put: () => Promise.resolve(null),
      head: () => Promise.resolve(null),
      list: ({ prefix }: { prefix: string }) =>
        hangs == 'list'
          ? hang(prefix)
          : Promise.resolve({ objects: [], truncated: false }),
      delete: (keys: string[]) => hang(keys),
    },
  } as unknown as ReturnType<typeof testVersion>)
  let kernel = { 'x-yak-kernel': '1' }
  let kept = await store.fetch(
    request('/apply', kernel, [{ entity: { eid: photo }, blob: { bytes: 4 } }]),
  )
  equal(kept.status, 200, await kept.text())
  let answer = said(
    errors.run(() =>
      store.fetch(request('/trash/erase', kernel, { eids: [photo] }))
    ),
  )
  await Promise.race([asked.promise, answer])
  let next = async (trashed?: string) => {
    let fresh = open()
    let r = await fresh.fetch(request(listing, owner))
    equal([r.status, await r.text()], [200, expected])
    if (trashed) {
      let held = await fresh.fetch(request(`/trash?eid=${trashed}`, kernel))
      ok((await held.text()).includes(trashed), 'the trash names the upload')
    }
    await ctx.settled()
  }
  return { ctx, time, calls, photo, answer, next }
}

test('a bucket read that hangs after the start is reported once and restarts the store', async () => {
  let errors = tracker()
  let { ctx, time, calls, answer, next } = await erasing(errors)
  using _db = ctx.storage
  await time.advance(9_000)
  equal([calls.length, ctx.pitr.aborts, errors.filed()], [1, 0, []])
  await time.advance(1_000)
  equal(await answer, [500, STALLED])
  equal(ctx.pitr.aborts, 1)
  let [stall, ...more] = errors.filed()
  equal([stall.fault, stall.store, stall.call], [
    STORE_STALL,
    name,
    'BLOBS.list',
  ])
  ok(stall.key.includes(String(calls[0])), stall.key)
  equal(more, [])
  await next()
})

test('a bucket delete that hangs is reported once and restarts the store, its upload still named in the trash', async () => {
  let errors = tracker()
  let { ctx, time, calls, photo, answer, next } = await erasing(
    errors,
    'delete',
  )
  using _db = ctx.storage
  await time.advance(9_000)
  equal([calls.length, ctx.pitr.aborts, errors.filed()], [1, 0, []])
  await time.advance(1_000)
  equal(await answer, [500, STALLED])
  equal(ctx.pitr.aborts, 1)
  equal(errors.filed().map(({ fault, store, call }) => [fault, store, call]), [
    [STORE_STALL, name, 'BLOBS.delete'],
  ])
  await next(photo)
})

test('a bucket put that hangs is reported once and restarts the store, which puts it again', async () => {
  let { ctx, open, request, owner } = await cookbook()
  using _db = ctx.storage
  let time = clock(Date.now()), errors = tracker()
  let asked = resolvers<string>()
  let bound = (put: (key: string) => Promise<unknown>) =>
    ({
      ...testVersion('listing'),
      CLOCK: time,
      ERRORS: errors.ERRORS,
      STORE: namespace(() => Response.json([], { headers: { [EPOCH]: '1' } })),
      BLOBS: { get: () => Promise.resolve(null), put },
    }) as unknown as ReturnType<typeof testVersion>
  let store = open(bound((key) => {
    asked.resolve(key)
    return new Promise(() => {})
  }))
  let toast = [{
    entity: { eid: mint() },
    recipe: {},
    doc: { title: 'Toast' },
  }]
  equal((await store.fetch(request('/apply', owner, toast))).status, 200)
  await ctx.settled()

  // What the restarted object finds: the storage as it stood at the abort,
  // with the alarm that was firing spent.
  let left: ReturnType<typeof ctx.storage.checkpoint> | undefined
  ctx.abort = () => {
    ctx.pitr.aborts++
    left ??= ctx.storage.checkpoint()
  }
  await ctx.storage.deleteAlarm()
  let rung = errors.run(() => store.alarm())
  let key = await asked.promise
  await time.advance(29_000)
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await time.advance(2_000)
  await rung
  equal(ctx.pitr.aborts, 1)
  equal(errors.filed(), [
    { fault: STORE_STALL, store: name, call: 'BLOBS.put', key },
  ])

  // A full start owes the put again, as the fitted reader below does.
  let whole = state(name, left)
  using _whole = whole.storage
  let started = new Store(whole, bound(() => Promise.resolve()))
  equal((await started.fetch(request('/vocab', owner))).status, 200)
  await whole.settled()
  // Its own instant: a start can arm a later alarm for other work.
  let plan = slotsOf(() => driver(whole.storage)).read('eids-remake')
  equal(await whole.storage.getAlarm(), JSON.parse(plan!).at)

  let after = state(name, left)
  using _after = after.storage
  let kept: string[] = []
  let fresh = new Store(
    after,
    bound((key) => Promise.resolve(void kept.push(key))),
  )
  let answer = await fresh.fetch(request('/query?q=.recipe%26%3Fdoc', owner))
  let rows = await answer.json() as { doc: { title: string } }[]
  equal(rows.map((r) => r.doc.title).sort(), ['Cake', 'Toast'])
  await after.settled()
  ok(await after.storage.getAlarm() != null, 'the put is still owed')
  await fresh.alarm()
  equal(kept, [key])
  await after.settled()
})

test('a stalled store restarts though the report of it hangs too', async () => {
  let errors = tracker(() => new Promise(() => {}))
  let { ctx, time, answer, next } = await erasing(errors)
  using _db = ctx.storage
  await time.advance(10_000)
  equal([errors.filed().length, ctx.pitr.aborts], [1, 0])
  await time.advance(1_000)
  equal(await answer, [500, STALLED])
  equal(ctx.pitr.aborts, 1)
  await next()
})

test('a fitted private listing checks fresh standing and keeps its policy floor', async () => {
  let { ctx, open, request, expected, owner, person } = await cookbook(
    'private',
  )
  using _db = ctx.storage
  let store = open()
  let [status, started, body] = await read(await store.fetch(request(listing)))
  equal([status, started], [401, false], body)
  equal(
    await read(
      await store.fetch(request(listing, {
        ...owner,
        'x-yak-policy': '3',
      })),
    ),
    [200, false, expected],
  )
  // The mirrored owner grant is still in the file. The new vouch withdrew it.
  equal(
    (await read(
      await store.fetch(request(listing, {
        'x-yak-person': person,
        'x-yak-policy': '4',
      })),
    )).slice(0, 2),
    [403, false],
  )
  await ctx.settled()
  equal((await open().fetch(request(listing, owner))).status, 503)
  await ctx.settled()
})

test("a fitted listing explains an unknown query word in the app's vocabulary", async () => {
  let { ctx, open, request } = await cookbook()
  using _db = ctx.storage
  let [status, started, body] = await read(
    await open().fetch(
      request('/query?listing=1&q=.unplanted'),
    ),
  )
  equal([status, started], [400, false], body)
  let { message } = JSON.parse(body)
  ok(message.includes('no component called unplanted'), message)
  ok(message.includes('.recipe'), message)
  await ctx.settled()
})

test('a deploy that leaves the schema standing lists without the full Store', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let [status, started, body] = await read(
    await open(testVersion('next')).fetch(request(listing)),
  )
  equal([status, started, body], [200, false, expected])
  await ctx.settled()
})

test('a store that keeps versions lists without the full Store after a deploy', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let kernel = { 'x-yak-kernel': '1' }
  let full = open()
  let made = await full.fetch(request('/branches', kernel, {}))
  let { branch } = await made.json() as { branch: { id: number } }
  equal(
    (await full.fetch(
      new Request(`http://store/branches/${branch.id}`, {
        method: 'DELETE',
        headers: { 'x-store': name, ...kernel },
      }),
    )).status,
    204,
  )
  await ctx.settled()
  equal(
    await read(await open(testVersion('next')).fetch(request(listing))),
    [200, false, expected],
  )
  await ctx.settled()
})

test('a store whose draft said words of its own lists without the full Store after a deploy', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let kernel = { 'x-yak-kernel': '1' }
  let full = open()
  let made = await full.fetch(request('/branches', kernel, {}))
  let { branch } = await made.json() as { branch: { id: number } }
  let words = {
    $defs: {
      ...manifest.$defs,
      note: { component: true, properties: { text: { type: 'string' } } },
    },
  }
  let said = await full.fetch(
    request('/vocab', { ...kernel, [BRANCH]: String(branch.id) }, words),
  )
  equal(said.status, 200, await said.text())
  await ctx.settled()
  equal(
    await read(await open(testVersion('next')).fetch(request(listing))),
    [200, false, expected],
  )
  await ctx.settled()
})

let slotted = () => {
  let kept = state(name)
  let slots = slotsOf(() => driver(kept.storage))
  keyed(driver(kept.storage), KV).raise()
  return Object.assign(slots, {
    [Symbol.dispose]: () => kept.storage[Symbol.dispose](),
  })
}

test('branches holding the same words keep them once, in the order first said', () => {
  using slots = slotted()
  for (let [id, words] of [[1, 'b'], [2, 'a'], [3, 'b']] as const) {
    slots.say(id, words)
  }
  equal(slots.branches(), ['b', 'a'])
  equal([1, 2, 3, 4].map(slots.said), ['b', 'a', 'b', null])
  slots.say(1, 'c')
  equal(slots.branches(), ['b', 'a', 'c'])
  slots.say(3, 'c')
  equal(slots.branches(), ['a', 'c'])
})

test('words an earlier release kept under each branch are kept once, in its order', () => {
  using slots = slotted()
  let whole = [[1, 'b'], [2, 'a'], [3, 'b'], [10, 'c'], [11, 'a']] as const
  for (let [id, words] of whole) slots.write(`branch:${id}`, words)
  slots.gather()
  slots.gather()
  equal(slots.branches(), ['b', 'c', 'a'])
  equal(whole.map(([id]) => slots.said(id)), whole.map(([, words]) => words))
  slots.write('branch:2', 'd')
  slots.gather()
  equal([slots.said(2), slots.said(11)], ['d', 'a'])
})

test('releases saying the same text keep it once, until none says it', () => {
  using kept = state(name).storage
  let kv = keyed(driver(kept), KV)
  kv.raise()
  let slots = () => slotsOf(() => driver(kept))
  let reads = () => ['vocab:1', 'vocab:2', 'tools:1'].map(slots().read)
  slots().writeAll([['vocab:1', 'a'], ['vocab:2', 'a'], ['tools:1', 'b']])
  equal(reads(), ['a', 'a', 'b'])
  equal(kv.values('text:'), ['a', 'b'])
  slots().write('vocab:1', 'c')
  equal(kv.values('text:'), ['a', 'b', 'c'])
  slots().write('vocab:2', 'c')
  equal([reads(), kv.values('text:')], [['c', 'c', 'b'], ['b', 'c']])
  slots().del('tools:1')
  equal(reads(), ['c', 'c', null])
})

test('texts kept whole are shared a page at a time, and read as they did', () => {
  using kept = state(name).storage
  let kv = keyed(driver(kept), KV)
  kv.raise()
  let whole: [string, string][] = [
    ['tools:1', 'x'],
    ['tools:2', 'x'],
    ['vocab:1', 'a'],
    ['vocab:2', 'newer'],
  ]
  // `vocab:2` was named, then written whole by a release rolled back to.
  kv.setAll([...whole, ['text:o', 'old'], ['text-of:vocab:2', 'text:o']])
  let reads = () => whole.map(([k]) => slotsOf(() => driver(kept)).read(k))
  let slots = slotsOf(() => driver(kept))
  let said = whole.map(([, text]) => text)
  equal([slots.share(3), slots.unshared(), reads()], [3, true, said])
  equal([slots.share(3), slots.unshared(), reads()], [1, false, said])
  equal(kv.values('text:').sort(), ['a', 'newer', 'x'])
})

test('a release reads the text its name points at, and a whole value over it', () => {
  using kept = state(name).storage
  let kv = keyed(driver(kept), KV)
  kv.raise()
  kv.setAll([['text:a', 'one'], ['text-of:vocab:1', 'text:a']])
  let read = (key: string) => slotsOf(() => driver(kept)).read(key)
  equal(['vocab:1', 'vocab:2', 'vocab'].map(read), ['one', null, null])
  kv.set('vocab:1', 'newer')
  equal(read('vocab:1'), 'newer')
})

test('a listing after a deploy keeps that the schema stood, until it moves', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let slots = () => slotsOf(() => driver(ctx.storage))
  let next = testVersion('next')
  equal(await read(await open(next).fetch(request(listing))), [
    200,
    false,
    expected,
  ])
  await ctx.settled()
  ok(slots().read('unmoved')?.startsWith('next '))
  equal(await read(await open(next).fetch(request(listing))), [
    200,
    false,
    expected,
  ])
  await ctx.settled()
  slots().write('schema', 'an older stamp')
  let [status, started] = await read(await open(next).fetch(request(listing)))
  equal([status, started], [200, true])
  await ctx.settled()
})

test('a listing under a newer policy writes its floor once the answer has left', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let floor = () => slotsOf(() => driver(ctx.storage)).read('policy')
  let store = open(testVersion('next'))
  let answer = await store.fetch(request(listing, { 'x-yak-policy': '5' }))
  equal(floor(), '2')
  equal(await read(answer), [200, false, expected])
  await ctx.settled()
  equal(floor(), '5')
  equal(
    (await store.fetch(request(listing, { 'x-yak-policy': '4' }))).status,
    503,
  )
  await ctx.settled()
})

test('a moved schema stamp fits on the full Store', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  slotsOf(() => driver(ctx.storage)).write('schema', 'an older stamp')
  let [status, started, body] = await read(
    await open(testVersion('next')).fetch(request(listing)),
  )
  equal([status, started, body], [200, true, expected])
  await ctx.settled()
})

test('a deploy whose code lacks a plugin the data requires uses the full Store', async () => {
  let { ctx, open, request } = await cookbook()
  using _db = ctx.storage
  requires(driver(ctx.storage), ['@yaks/retired'])
  let [status, started] = await read(
    await open(testVersion('next')).fetch(request(listing)),
  )
  equal([status === 200, started], [false, true])
  await ctx.settled()
})

test('a branch, named read and new access use the full Store', async () => {
  let { ctx, open, request, expected } = await cookbook()
  using _db = ctx.storage
  let results = [
    await read(
      await open(testVersion('next')).fetch(
        request(listing, { [BRANCH]: '1' }),
      ),
    ),
    await read(
      await open(testVersion('next')).fetch(request(listing + '&names=1')),
    ),
    await read(
      await open(testVersion('next')).fetch(request(listing, {
        'x-yak-access': 'private',
        'x-yak-policy': '3',
      })),
    ),
  ]
  equal(results.map(([status, started]) => [status, started]), [
    [400, false],
    [200, true],
    [401, true],
  ])
  equal(JSON.parse(results[0][2]).message, 'no branch 1')
  equal(results[1][2], expected)
  await ctx.settled()
})

test('a page wake recovers waiting and set-aside writes before a listing', async () => {
  let { ctx, open, wake, request, owner } = await cookbook()
  using _db = ctx.storage
  let sql = driver(ctx.storage)
  let queue = (title: string) => {
    let rows = [{ entity: { eid: mint() }, recipe: {}, doc: { title } }]
    return keep(
      writeLog(sql),
      request('/apply', owner, rows),
      JSON.stringify(rows),
    )
  }
  queue('Waiting')
  writeLog(sql).aside(queue('Set aside'), 'the previous incarnation failed')
  let store = open()
  equal(await read(await store.fetch(wake())), [204, false, ''])
  let answer = await store.fetch(request(listing))
  let rows = await answer.json() as { doc: { title: string } }[]
  equal(rows.map((b) => b.doc.title).sort(), ['Cake', 'Set aside', 'Waiting'])
  await ctx.settled()
})

test('a fitted reader restores an earlier wake alongside an existing alarm', async () => {
  let { ctx, open, owner, request, row, wake } = await cookbook()
  using _db = ctx.storage
  let at = Date.now() + 60_000
  let written = await open().fetch(request('/apply', owner, [{
    entity: { eid: mint() },
    wake: { at: new Date(at).toISOString(), target: row.entity.eid },
  }]))
  equal(written.status, 200)
  await ctx.settled()
  await ctx.storage.setAlarm(at + 60_000)

  equal((await read(await open().fetch(wake()))).slice(0, 2), [204, false])
  await ctx.settled()
  equal(await ctx.storage.getAlarm(), at)
})

test('a fitted listing resolves model names like the full Store', async () => {
  let { ctx, open, owner, request } = await cookbook()
  using _db = ctx.storage
  let full = open()
  equal(
    (await full.fetch(request('/apply', owner, [{
      entity: { eid: '$model' },
      model: { name: 'test-model' },
      doc: { title: 'Test model' },
    }]))).status,
    200,
  )
  let query = request('/query?listing=1&q=.entity.eid=test-model%26%3Fdoc')
  let expected = await (await full.fetch(query)).text()
  equal(JSON.parse(expected)[0].doc.title, 'Test model')
  equal(await read(await open().fetch(query)), [200, false, expected])
  await ctx.settled()
})

test("a caller's plain read, as a blob's redirect asks, uses the fitted reader", async () => {
  let { ctx, open, request, row, owner } = await cookbook()
  using _db = ctx.storage
  let query = request(
    `/query?names=0&q=${encodeURIComponent(`.entity.eid=${row.entity.eid}&*`)}`,
    owner,
  )
  let expected = await (await open().fetch(query.clone())).text()
  equal(JSON.parse(expected)[0].doc.title, 'Cake')
  await ctx.settled()
  equal(
    await read(await open(testVersion('next')).fetch(query)),
    [200, false, expected],
  )
  await ctx.settled()
})

test('a listing read keeps its reader when a write starts the full Store beside it', async () => {
  // The write's start clears the listing (`#open`) while the read yields;
  // each delay lands that start on a different turn of the read. The full
  // Store answers the read either way, so what broke shows as a fault.
  let told: unknown[] = []
  using _ = { [Symbol.dispose]: faults((e) => void told.push(e)) }
  for (let turns = 0; turns < 40; turns++) {
    let { ctx, open, request, owner } = await cookbook()
    using _db = ctx.storage
    let store = open()
    let listed = store.fetch(request(listing, owner))
    for (let i = 0; i < turns; i++) await Promise.resolve()
    let write = await store.fetch(request('/apply', owner, [{
      entity: { eid: mint() },
      recipe: {},
      doc: { title: 'Toast' },
    }]))
    equal(write.status, 200)
    let [status, , body] = await read(await listed)
    equal([turns, status], [turns, 200], body)
    await ctx.settled()
  }
  equal(told.map(String), [])
})

// What `/move` answers a store's kind is, asked of a new instance over `ctx`.
let kindOf = async (ctx: ReturnType<typeof state>, at: string, kind?: string) =>
  (await (await new Store(ctx).fetch(
    new Request('http://store/move', {
      method: 'POST',
      headers: {
        'x-store': at,
        'x-yak-kernel': '1',
        ...kind ? { [KIND]: kind } : {},
      },
    }),
  )).json()).kind

test('a store keeps the kind it was opened as, whatever its name', async () => {
  let ctx = state('ada/objects')
  equal(await kindOf(ctx, 'ada/objects', 'git'), 'git')
  equal(await kindOf(ctx, 'ada/objects', 'app'), 'git')
  equal(await kindOf(ctx, 'ada/objects'), 'git')
})

test("an app's erased upload is recorded in the directory by its app", async () => {
  let { ctx, open, request, app } = await cookbook()
  using _db = ctx.storage
  let dir = directoryRows()
  let space = mint(), photo = 'a'.repeat(64), note = mint()
  await dir.graph.apply([
    { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: app },
      app: { space, slug: 'cookbook', store: name, access: 'public' },
    },
  ], { trusted: true })
  let store = open({
    ...testVersion('listing'),
    BACKUP_ERASURES: '1',
    STORE: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: dir.fetch }),
    },
    BLOBS: memoryBucket().bucket,
  } as unknown as ReturnType<typeof testVersion>)
  let kernel = { 'x-yak-kernel': '1' }
  let kept = await store.fetch(request('/apply', kernel, [
    { entity: { eid: photo }, blob: { bytes: 4 } },
    { entity: { eid: note }, recipe: {} },
  ]))
  equal(kept.status, 200, await kept.text())
  let gone = await store.fetch(
    request('/trash/erase', kernel, { eids: [photo, note] }),
  )
  equal(gone.status, 200, await gone.text())
  let box = outbox({
    read: (q) => dir.graph.read(q),
    apply: (rows) => dir.graph.apply(rows, { trusted: true }),
  })
  let event = (await box.next())!
  equal(event.addresses, [
    { kind: 'upload', id: erasedUpload(app, photo) },
    { kind: 'row', id: erasedUpload(app, note) },
  ])
  await box.sent(event.id)
  equal((await box.cut('d')).through, 1)
  await ctx.settled()
})
