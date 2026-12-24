import { faults } from '@yaks/api'
import { keyed } from '@yaks/sqlite/beside'
import { writeLog } from '@yaks/sqlite/writes'
import { keep } from '@yaks/api/log'
import { driver } from '@yaks/durable-object'
import { type Bundle, mint } from '@yaks/graph'
import type { Load } from '@yaks/host'
import { memoryMultipart, objectBlobs, PIECE } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import { STALLED } from '@yaks/durable-object/resets'
import { resolvers } from '@yaks/fp'
import { clock, equal, ok, test } from '@yaks/testing'
import { ACROSS, BRANCH, STORE_STALL, WAKE, WHOLE } from '@yaks/platform/door'
import { within } from '@yaks/workerd/defects'
import { EPOCH } from '@yaks/directory/directory-copy'
import { Store, type Stored } from './graph.ts'
import { lending, RELEASE } from './inference.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { load } from './load.ts'
import { KV, slotsOf } from './store-schema.ts'
import { requires } from '@yaks/sqlite'
import { state } from './testing.ts'
import { namespace } from '../../packages/workerd/testing.ts'
import { KIND } from '@yaks/durable-object/kind'

let name = 'ada/cookbook'
let film = new Uint8Array(PIECE + 1)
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
  let open = (bindings = version) => new Store(ctx, bindings)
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

// A started store reading a new upload for its metadata, whose bytes come one
// chunk at a time, as `feed` sends them.
let scanning = async (errors: ReturnType<typeof tracker>) => {
  let { ctx, open, request, app, expected, owner } = await cookbook()
  let time = clock(Date.now()), photo = 'b'.repeat(64), space = mint()
  let rows = [
    { entity: { eid: space }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: app },
      app: { space, slug: 'cookbook', store: name, access: 'public' },
    },
  ]
  let feed = resolvers<ReadableStreamDefaultController<Uint8Array>>()
  let held = { size: 1_000, etag: 'one' }
  let store = open({
    ...testVersion('listing'),
    CLOCK: time,
    ERRORS: errors.ERRORS,
    STORE: namespace(() => Response.json(rows, { headers: { [EPOCH]: '1' } })),
    BLOBS: {
      put: () => Promise.resolve(null),
      head: (key: string) => Promise.resolve(key.endsWith(photo) ? held : null),
      get: (key: string) =>
        Promise.resolve(
          key.endsWith(photo)
            ? { ...held, body: new ReadableStream({ start: feed.resolve }) }
            : null,
        ),
    },
  } as unknown as ReturnType<typeof testVersion>)
  let kept = await store.fetch(
    request('/apply', { 'x-yak-kernel': '1' }, [
      { entity: { eid: photo }, blob: { bytes: held.size } },
    ]),
  )
  equal(kept.status, 200, await kept.text())
  await ctx.settled()
  // The scan is an effect, which a store runs from its alarm.
  await ctx.storage.deleteAlarm()
  let rung = errors.run(() => store.alarm())
  let next = async () => {
    let r = await open().fetch(request(listing, owner))
    equal([r.status, await r.text()], [200, expected])
  }
  return { ctx, time, photo, rung, feed: await feed.promise, next }
}

test('an upload whose bytes stop arriving is reported once and restarts the store', async () => {
  let errors = tracker()
  let { ctx, time, photo, rung, feed, next } = await scanning(errors)
  using _db = ctx.storage
  feed.enqueue(new Uint8Array(100))
  await time.advance(9_000)
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await time.advance(1_000)
  await rung
  await ctx.settled()
  equal(ctx.pitr.aborts, 1)
  let [stall, ...more] = errors.filed()
  equal([stall.fault, stall.store, stall.call], [
    STORE_STALL,
    name,
    'BLOBS.get body',
  ])
  ok(stall.key.endsWith(photo), stall.key)
  equal(more, [])
  await next()
})

test('an upload that keeps arriving, however slowly, restarts nothing', async () => {
  let errors = tracker()
  let { ctx, time, rung, feed, next } = await scanning(errors)
  using _db = ctx.storage
  for (let n = 0; n < 10; n++) {
    await time.advance(9_000)
    feed.enqueue(new Uint8Array(100))
  }
  await rung
  await ctx.settled()
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await next()
})

// A Store owing one effect, `work`, run from its alarm over `buckets`, and the
// fresh Store that starts on what its restart leaves and makes the work again.
// The alarm starts the effect without waiting for it, so `rung` can resolve
// before a stall restarts the store: `restarted` resolves as it does.
let owing = async (work: (at: Stored) => Promise<unknown>, buckets: object) => {
  let { ctx, request, expected, owner } = await cookbook()
  let time = clock(Date.now()), errors = tracker()
  let working: Load = async (plugin, facet) =>
    plugin == '@yaks/directory' && facet == 'effects'
      ? {
        effects: (_host: unknown, options: unknown) => ({
          delete_upload: () => work((options as { store: Stored }).store),
        }),
      }
      : await load(plugin, facet)
  let start = (on: typeof ctx, buckets: object) =>
    new Store(
      on,
      {
        ...testVersion('listing'),
        CLOCK: time,
        ERRORS: errors.ERRORS,
        STORE: namespace(() =>
          Response.json([], { headers: { [EPOCH]: '1' } })
        ),
        ...buckets,
      } as unknown as ReturnType<typeof testVersion>,
      undefined,
      undefined,
      working,
    )
  let store = start(ctx, buckets)
  let owed = await store.fetch(
    request('/apply', { 'x-yak-kernel': '1' }, [{
      entity: { eid: mint() },
      effect: {
        handler: 'delete_upload',
        kind: 'removed',
        comp: 'blob',
        state: 'pending',
        at: new Date(time.now()).toISOString(),
      },
    }]),
  )
  equal(owed.status, 200, await owed.text())
  await ctx.settled()
  let left: ReturnType<typeof ctx.storage.checkpoint> | undefined
  let restarted = resolvers<void>()
  ctx.abort = () => {
    ctx.pitr.aborts++
    left ??= ctx.storage.checkpoint()
    restarted.resolve()
  }
  await ctx.storage.deleteAlarm()
  let rung = errors.run(() => store.alarm())
  let next = async (buckets: object) => {
    let after = state(name, left)
    using _after = after.storage
    let fresh = start(after, buckets)
    let answer = await fresh.fetch(request(listing, owner))
    equal([answer.status, await answer.text()], [200, expected])
    await after.settled()
    // One alarm finds the run its restart cut, the next makes it again.
    for (let _ of [1, 2]) {
      await time.advance(10 * 60_000)
      await fresh.alarm()
      await after.settled()
    }
    equal([after.pitr.aborts, errors.filed().length], [0, 1])
  }
  return { ctx, time, errors, rung, restarted: restarted.promise, next }
}

// An effect that keeps a file too large for one put, its bucket never
// answering `hangs`: how long it is waited on, and what a fresh Store does.
for (
  let [hangs, wait] of [
    ['createMultipartUpload', 30_000],
    // A part is 8 MiB, at 1 MB a second past the 30 s.
    ['uploadPart', 38_389],
    ['complete', 30_000],
  ] as const
) {
  test(`a large upload whose ${hangs} hangs is reported once and restarts the store, which makes it again`, async () => {
    let asked = resolvers<void>(), key = 'staging/film'
    let { bucket, held } = memoryBucket(),
      multipart = memoryMultipart(bucket.put)
    let hang = () => {
      asked.resolve()
      return new Promise<never>(() => {})
    }
    let stuck: Partial<typeof multipart> = hangs == 'createMultipartUpload'
      ? { [hangs]: hang }
      : {
        resumeMultipartUpload: (key, id) => {
          let up = multipart.resumeMultipartUpload(key, id)
          return {
            ...up,
            // Its last part, a byte, lands: only the full one hangs.
            ...hangs == 'complete' ? { complete: hang } : {
              uploadPart: (n, bytes) =>
                n == 1 ? hang() : up.uploadPart(n, bytes),
            },
          }
        },
      }
    let { ctx, time, errors, rung, restarted, next } = await owing(
      (at) =>
        r2RawObjects(at.env.BLOBS!)
          .put(key, { stream: new Blob([film]).stream() }),
      { BLOBS: { ...bucket, ...multipart, ...stuck } },
    )
    using _db = ctx.storage
    await asked.promise
    await time.advance(wait - 1_000)
    equal([ctx.pitr.aborts, errors.filed()], [0, []])
    await time.advance(1_000)
    await rung
    await restarted
    equal(ctx.pitr.aborts, 1)
    let call = hangs == 'createMultipartUpload'
      ? hangs
      : `resumeMultipartUpload ${hangs}`
    equal(errors.filed(), [
      { fault: STORE_STALL, store: name, call: `BLOBS.${call}`, key },
    ])
    equal(held.has(key), false)
    await next({ BLOBS: { ...bucket, ...multipart } })
    equal(held.get(key)?.length, film.length)
  })
}

// A bucket's put of a stream, taking a chunk each time `take` is called and
// answering at `answer`; its other puts land at once.
let taking = () => {
  let { bucket, held } = memoryBucket()
  let reader = resolvers<ReadableStreamDefaultReader<Uint8Array>>()
  let answered = resolvers<null>()
  let put = (key: string, value: Uint8Array | ReadableStream<Uint8Array>) => {
    if (!(value instanceof ReadableStream)) return bucket.put(key, value)
    reader.resolve(value.getReader())
    return answered.promise
  }
  return {
    bucket,
    held,
    stuck: { ...bucket, put },
    asked: reader.promise,
    take: async () => (await (await reader.promise).read()).done,
    answer: () => answered.resolve(null),
  }
}

let page = 'staging/page'
let paging = (at: Stored) =>
  r2RawObjects(at.env.BLOBS!).put(page, {
    stream: new ReadableStream({
      start: (controller) => {
        for (let n of [1, 2, 3]) controller.enqueue(new Uint8Array([n]))
        controller.close()
      },
    }),
    size: 3,
  })

for (let taken of [0, 1, 3]) {
  let when = taken == 3 ? 'never answers for' : `takes ${taken} chunks of`
  test(`a bucket that ${when} a streamed put is reported once and restarts the store, which puts it again`, async () => {
    let { bucket, held, stuck, asked, take } = taking()
    let { ctx, time, errors, rung, restarted, next } = await owing(paging, {
      BLOBS: stuck,
    })
    using _db = ctx.storage
    await asked
    // Each chunk taken in time gives the bucket its whole wait again.
    for (let n = 0; n < taken; n++) {
      await time.advance(29_000)
      equal(await take(), false)
    }
    if (taken == 3) equal(await take(), true)
    await time.advance(29_000)
    equal([ctx.pitr.aborts, errors.filed()], [0, []])
    await time.advance(1_000)
    await rung
    await restarted
    equal(ctx.pitr.aborts, 1)
    equal(errors.filed(), [
      { fault: STORE_STALL, store: name, call: 'BLOBS.put', key: page },
    ])
    await next({ BLOBS: bucket })
    equal(held.get(page), new Uint8Array([1, 2, 3]))
  })
}

test('a bucket slow to take a streamed put, but never past its bound, restarts nothing', async () => {
  let { stuck, take, asked, answer } = taking()
  let { ctx, time, errors, rung } = await owing(paging, { BLOBS: stuck })
  using _db = ctx.storage
  await asked
  for (let n = 0; n < 3; n++) {
    await time.advance(29_000)
    equal(await take(), false)
  }
  equal(await take(), true)
  await time.advance(29_000)
  answer()
  await rung
  await ctx.settled()
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
})

test('a source slow to bring a streamed put its chunks is no stall of the bucket', async () => {
  let feed!: ReadableStreamDefaultController<Uint8Array>
  let stream = new ReadableStream<Uint8Array>({
    start: (controller) => void (feed = controller),
  })
  let { stuck, take, asked, answer } = taking()
  let { ctx, time, errors, rung } = await owing(
    (at) => r2RawObjects(at.env.BLOBS!).put(page, { stream, size: 3 }),
    { BLOBS: stuck },
  )
  using _db = ctx.storage
  await asked
  for (let n = 0; n < 3; n++) {
    let taken = take()
    await time.advance(60_000)
    feed.enqueue(new Uint8Array([n]))
    equal(await taken, false)
  }
  let ended = take()
  await time.advance(60_000)
  feed.close()
  equal(await ended, true)
  answer()
  await rung
  await ctx.settled()
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
})

// A finished call's receipt, read as the Store resumes the call.
let call = mint()
let resuming = async (at: Stored) => {
  let executor = await lending(
    {
      ...at,
      graph: { get: () => [{ inference: { executor: RELEASE } }] },
    } as unknown as Stored,
    'openrouter',
  )
  await executor!.resume!(call)
}
// A finished artifact, streamed into the app's files as its delivery does.
let film3 = new Uint8Array([1, 2, 3])
let copying = async (at: Stored) => {
  let source = await objectBlobs(at.env.MODEL_RECEIPTS!, 'artifacts/').open!(
    'film',
  )
  await r2RawObjects(at.env.BLOBS!).put(page, {
    stream: await source!.read(),
    size: source!.size,
  })
}

test('a model receipt whose read hangs is reported once and restarts the store, which reads it again', async () => {
  let asked = resolvers<string>(), { bucket } = memoryBucket()
  let { ctx, time, errors, rung, restarted, next } = await owing(resuming, {
    BLOBS: bucket,
    MODEL_RECEIPTS: {
      ...bucket,
      get: (key: string) => {
        asked.resolve(key)
        return new Promise(() => {})
      },
    },
  })
  using _db = ctx.storage
  let key = await asked.promise
  await time.advance(9_000)
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await time.advance(1_000)
  await rung
  await restarted
  equal(ctx.pitr.aborts, 1)
  equal(errors.filed(), [
    { fault: STORE_STALL, store: name, call: 'MODEL_RECEIPTS.get', key },
  ])
  let read: string[] = []
  await next({
    BLOBS: bucket,
    MODEL_RECEIPTS: {
      ...bucket,
      get: (key: string) => (read.push(key), Promise.resolve(null)),
    },
  })
  equal([...new Set(read)], [key])
})

// The receipts bucket holding one film, whose bytes come as `feed` sends them.
let filming = () => {
  let feed = resolvers<ReadableStreamDefaultController<Uint8Array>>()
  let { bucket, held } = memoryBucket(), files = memoryBucket()
  let object = { size: film3.length, etag: 'one' }
  return {
    feed: feed.promise,
    files,
    bucket,
    held,
    buckets: {
      BLOBS: files.bucket,
      MODEL_RECEIPTS: {
        ...bucket,
        head: () => Promise.resolve(object),
        get: () =>
          Promise.resolve({
            ...object,
            body: new ReadableStream({ start: feed.resolve }),
          }),
      },
    },
  }
}

test('a model artifact whose bytes stop arriving is reported once and restarts the store, which copies it again', async () => {
  let { feed, files, bucket, held, buckets } = filming()
  let { ctx, time, errors, rung, restarted, next } = await owing(
    copying,
    buckets,
  )
  using _db = ctx.storage
  let bytes = await feed
  bytes.enqueue(film3.subarray(0, 1))
  await time.advance(9_000)
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  await time.advance(1_000)
  await rung
  await restarted
  equal(ctx.pitr.aborts, 1)
  equal(errors.filed(), [{
    fault: STORE_STALL,
    store: name,
    call: 'MODEL_RECEIPTS.get body',
    key: 'artifacts/film',
  }])
  held.set('artifacts/film', film3)
  await next({ BLOBS: files.bucket, MODEL_RECEIPTS: bucket })
  equal(files.held.get(page), film3)
})

test('a model artifact slow to arrive is no stall of either bucket', async () => {
  let { feed, files, buckets } = filming()
  let { ctx, time, errors, rung } = await owing(copying, {
    ...buckets,
    MODEL_RECEIPTS: {
      ...buckets.MODEL_RECEIPTS,
      head: () => Promise.resolve({ size: 10, etag: 'one' }),
      get: () => buckets.MODEL_RECEIPTS.get().then((o) => ({ ...o, size: 10 })),
    },
  })
  using _db = ctx.storage
  let bytes = await feed
  // 90 s in all, past the 30 s the bucket taking them has for each.
  for (let n = 0; n < 10; n++) {
    await time.advance(9_000)
    bytes.enqueue(new Uint8Array([n]))
  }
  bytes.close()
  await rung
  await ctx.settled()
  equal([ctx.pitr.aborts, errors.filed()], [0, []])
  equal(files.held.get(page)?.length, 10)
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
  ok(message.includes('unknown prop: .unplanted'), message)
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

test('a store made before stores kept a kind takes the one its name gave it', async () => {
  let ctx = state('yak/git')
  await kindOf(ctx, 'yak/git')
  keyed(driver(ctx.storage), KV).del('kind')
  equal(await kindOf(ctx, 'yak/git', 'app'), 'git')
})
