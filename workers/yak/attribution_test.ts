import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  type Bundle,
  type Comp,
  graph,
  type ReadOpts,
  type Storage,
  type Taken,
} from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { attributed, registrationDoc } from '@yaks/identity/attribution'
import { effects as attributionEffects } from './facets/attribution-effects.ts'
import { effectDoc, effects } from '@yaks/effects'
import { link } from '@yaks/edge'
import type { Namespace } from '@yaks/durable-object/door'
import { platformVocab } from './vocab.ts'
import type { Stored } from './facets/store.ts'
import { EPOCH } from '@yaks/directory/directory-copy'

let browser = '00000000-0000-4000-8000-000000000001'
let signedBrowser = '00000000-0000-4000-8000-000000000002'
let editorBrowser = '00000000-0000-4000-8000-000000000003'
let another = '00000000-0000-4000-8000-000000000004'

// Each boot gets a new registry over the same durable rows. The namespace
// answers locally; neither the app nor directory is a live store.
let registered = loadVocab([
  spineDoc,
  provenanceDoc,
  docDoc,
  effectDoc,
  registrationDoc,
])
let registrations = () => {
  let vocab = registered
  let storage = ram(vocab)
  let receipts: Bundle[][] = []
  let STORE: Namespace = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (req) => {
        assertEquals(new URL(req.url).pathname, '/apply')
        let rows = await req.json() as Bundle[]
        receipts.push(rows)
        return Response.json(rows)
      },
    }),
  }
  return { vocab, storage, receipts, STORE }
}

let boot = (
  vocab: ReturnType<typeof loadVocab>,
  storage: Storage,
  STORE: Namespace,
  meta = false,
) => {
  let errors: unknown[] = []
  let selections = 0
  let owed = 0
  let fx = effects(vocab, {
    write: (rows) => g.apply(rows, { trusted: true }),
    report: (error) => void errors.push(error),
  })
  let g = graph({ vocab, storage, plugins: [fx] })
  fx.handle(attributionEffects({}, {
    store: { graph: g, env: { STORE }, app: 'app', meta } as Stored,
  }))

  let access = {
    ...g,
    apply: (...args: Parameters<typeof g.apply>) => {
      owed +=
        args[0].filter((r) => (r.effect as Comp)?.state == 'pending').length
      return g.apply(...args)
    },
    rows: ((q: Taken, opts?: ReadOpts) => {
      selections++
      return g.rows(q, opts)
    }) as typeof g.rows,
  }
  return {
    g,
    fx,
    errors,
    drain: async () => {
      await fx.work(access)
      await fx.idle()
      assertEquals(errors, [])
    },
    measured: () => ({ selections, owed }),
  }
}

test('settled guest history owes zero registration work on repeated idle boots', async () => {
  let { vocab, storage, receipts, STORE } = registrations()
  let original = boot(vocab, storage, STORE)
  await original.g.apply(Array.from({ length: 107 }, (_, i) => ({
    entity: { eid: `guest-${i}` },
    doc: { title: `Guest ${i}` },
    $actor: { via: browser },
  })))
  await original.drain()
  assertEquals(original.errors, [])
  assertEquals(receipts.length, 107)
  await original.fx.stop()
  receipts.length = 0
  let measured = []
  for (let i = 0; i < 3; i++) {
    receipts.length = 0
    let idle = boot(vocab, storage, STORE)
    await idle.drain()
    await idle.fx.stop()
    measured.push({ ...idle.measured(), registrations: receipts.length })
  }
  assertEquals(
    measured,
    Array.from({ length: 3 }, () => ({
      selections: 0,
      owed: 0,
      registrations: 0,
    })),
  )
})

test('original guest writes owe durable registration, recovered once after restart', async () => {
  let { vocab, storage, receipts, STORE } = registrations()
  let writer = boot(vocab, storage, STORE)
  await writer.g.apply([{
    entity: { eid: 'signed-in' },
    doc: { title: 'Signed in' },
    $actor: {
      by: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
      via: signedBrowser,
    },
  }])
  assertEquals((await writer.g.read('.effect')).length, 0)
  await writer.g.apply([{
    entity: { eid: 'guest' },
    doc: { title: 'Guest' },
    $actor: { via: browser },
  }], { now: '2026-10-04T00:00:00.000Z' })
  await writer.g.apply([{
    entity: { eid: 'guest' },
    doc: { title: 'Edited' },
    $actor: { via: editorBrowser },
  }], { now: '2026-10-04T00:00:01.000Z' })
  // Waiting guest work belongs to its own target. Another author's edit
  // must not acquire a registration run because this guest still needs one.
  await writer.g.apply([{
    entity: { eid: 'signed-in' },
    doc: { title: 'Edited signed in' },
    $actor: {
      by: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
      via: signedBrowser,
    },
  }])
  let pending = await writer.g.read('.effect.state=pending')
  assertEquals(pending.length, 2)
  assertEquals(receipts.length, 0)
  await writer.fx.stop()
  let recovery = boot(vocab, storage, STORE)
  await recovery.drain()
  // Both runs read the current stamps; each registers each distinct guest
  // browser. No additional run is invented at boot.
  assertEquals(receipts.map((r) => r[0].entity.eid).sort(), [
    browser,
    browser,
    editorBrowser,
    editorBrowser,
  ])
  assertEquals((await recovery.g.read('.effect.state=pending')).length, 0)
  assertEquals((await recovery.g.read('.effect')).length, 0)
  await recovery.g.apply([{
    entity: { eid: 'guest' },
    doc: { title: 'Edited again' },
    $actor: { via: editorBrowser },
  }], { now: '2026-10-04T00:00:02.000Z' })
  await recovery.fx.idle()
  assertEquals(receipts.length, 6)
  assertEquals((await recovery.g.read('.effect')).length, 0)
  await recovery.fx.stop()
  let idle = boot(vocab, storage, STORE)
  await idle.drain()
  await idle.fx.stop()
  assertEquals(receipts.length, 6)
})

test('directory attribution recovery still fills unfinished signed-in receipts', async () => {
  let app = held()
  await app.apply([{
    entity: { eid: 'guest' },
    doc: { title: 'Kept' },
    $actor: { via: browser },
  }])
  let calls = 0
  let STORE: Namespace = {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (req) => {
        let url = new URL(req.url)
        if (url.pathname == '/query') {
          return Response.json(
            await writer.g.read(whole(url.searchParams.get('q')!)),
            {
              headers: { [EPOCH]: '7' },
            },
          )
        }
        assertEquals(url.pathname, '/attribute')
        assertEquals(req.headers.get('x-yak-policy'), '7')
        calls++
        let { via, by } = await req.json()
        return Response.json(await attributed(app, via, by))
      },
    }),
  }
  let vocab = platformVocab()
  let storage = ram(vocab)
  let writer = boot(vocab, storage, STORE, true)
  await writer.g.apply([
    { entity: { eid: 'space' }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: 'app' },
      app: { slug: 'guest', space: 'space', access: 'open', version: 1 },
    },
    {
      entity: { eid: browser },
      browser: { by: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa' },
    },
    link(browser, 'worked', 'app'),
  ], { trusted: true, stamp: false })
  await writer.fx.stop()
  let recovery = boot(vocab, storage, STORE, true)
  await recovery.drain()
  assertEquals(calls, 1)
  let [row] = await app.get(['guest'])
  assertEquals(
    (row.created as Comp).by,
    'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  )
  let [receipt] = await recovery.g.read('.worked ?completed')
  assertEquals(!!receipt.completed, true)
  await recovery.fx.stop()
  let idle = boot(vocab, storage, STORE, true)
  await idle.drain()
  await idle.fx.stop()
  assertEquals(calls, 1)
})

let heldVocab = loadVocab([spineDoc, provenanceDoc, docDoc])
let held = () => graph({ vocab: heldVocab, storage: ram(heldVocab) })

let bounded = held()
let boundedAt = '2026-10-03T00:00:00.000Z'
await bounded.apply(
  ['a', 'b', 'c'].map((eid) => ({
    entity: { eid },
    doc: { title: eid },
    $actor: { via: browser },
  })),
  { now: boundedAt },
)

test('attribution is bounded, repeatable, and leaves timestamps intact', async () => {
  let g = bounded, now = boundedAt
  assertEquals(
    await attributed(g, browser, 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', 2),
    {
      filled: 2,
      more: true,
    },
  )
  assertEquals(
    await attributed(g, browser, 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', 2),
    {
      filled: 1,
      more: false,
    },
  )
  assertEquals(await attributed(g, browser, 'other', 2), {
    filled: 0,
    more: false,
  })
  for (let row of await g.read('.doc ?created ?updated')) {
    assertEquals(row.created, {
      at: now,
      via: browser,
      by: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    })
    assertEquals(row.updated, undefined)
  }
})

test('a byline that moved after selection cannot be assigned to the wrong browser', async () => {
  let g = held()
  g.apply([{
    entity: { eid: 'a' },
    doc: { title: 'First' },
    $actor: { via: browser },
  }])
  g.apply([{
    entity: { eid: 'a' },
    doc: { title: 'Second' },
    $actor: { via: browser },
  }])
  let changed = {
    ...g,
    read: (async (q: Taken, opts?: ReadOpts) => {
      let rows = await g.read(q, opts)
      g.apply([{
        entity: { eid: 'a' },
        doc: { title: 'Third' },
        $actor: { via: another },
      }])
      return rows
    }) as typeof g.read,
  }
  assertEquals(
    await attributed(changed, browser, 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'),
    { filled: 1, more: false },
  )
  let [row] = await g.get(['a'])
  assertEquals(
    (row.created as Comp)?.by,
    'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
  )
  assertEquals((row.updated as Comp)?.via, another)
  assertEquals((row.updated as Comp)?.by, undefined)
})

test('passes that select the same rows fill each once and none fails', async () => {
  let g = held()
  await g.apply(['a', 'b', 'c', 'd', 'e'].map((eid) => ({
    entity: { eid },
    doc: { title: eid },
    $actor: { via: browser },
  })))
  // Every pass's first read is answered before any of them writes.
  let passes = 9, waiting = 0
  let all = Promise.withResolvers<void>()
  let overlapping = {
    ...g,
    read: (async (q: Taken, opts?: ReadOpts) => {
      let rows = await g.read(q, opts)
      if (++waiting == passes) all.resolve()
      await all.promise
      return rows
    }) as typeof g.read,
  }
  let results = await Promise.all(
    Array.from({ length: passes }, () =>
      attributed(
        overlapping,
        browser,
        'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
        2,
      )),
  )
  assertEquals(results.reduce((n, r) => n + r.filled, 0), 5)
  for (let row of await g.read('.doc ?created')) {
    assertEquals(
      (row.created as Comp).by,
      'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    )
  }
})
