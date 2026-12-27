import { type Comp, graph } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { scan } from '@yaks/sql'
import { blobKeywords, blobs, blobSchema, memoryBlobs } from '@yaks/blob'
import { blobRead, sqliteBlobs } from '@yaks/blob/sqlite'
import { packedScalar, packedText, packSchema } from '@yaks/blob/packs'
import { address, type Blobs } from '@yaks/blob/store'
import { ddl } from '@yaks/journal'
import { history } from '@yaks/journal/graph'
import { loadVocab } from '@yaks/vocab'
import { age, type Aging } from './archive-live.ts'
import { open } from './db.ts'
import { branchOf } from './branches.ts'
import { moded, storage } from './mod.ts'
import { writtenDdl } from './written.ts'

let vocab = loadVocab([{
  $defs: {
    entity: { component: true, type: 'object', properties: {} },
    created: {
      component: true,
      type: 'object',
      properties: { at: { type: 'string', format: 'date-time' } },
    },
    nothing: { component: true, type: 'object', properties: {} },
    answer: { component: true, type: 'object', properties: {} },
    said: {
      component: true,
      type: 'object',
      properties: { body: { type: 'string', store: 'blob' } },
    },
  },
}], [blobKeywords])

let old = 'What a tool answered long ago. '.repeat(5)
let shared = 'What a reply quotes as well. '.repeat(5)
let young = 'What a recent call answered too. '.repeat(5)
let now = Date.parse('2026-12-20T00:00:00.000Z')
let row = (eid: string, day: string, body: string, answer = true) => ({
  entity: { eid },
  created: { at: `2026-12-${day}T00:00:00.000Z` },
  said: { body },
  ...answer && { answer: {} },
})

let make = async (store: Blobs = memoryBlobs()) => {
  let driver = open(':memory:')
  packedScalar(driver, store.now!)
  let kept = packedText(driver, store.now!)
  let db = storage(driver, vocab, { derived: blobRead(vocab, {}, true), kept })
  for (
    let s of [
      ...db.ddl(),
      ...blobSchema(),
      ...packSchema(),
      ...writtenDdl(['said']),
    ]
  ) driver.query(s)
  let g = graph({
    storage: db,
    vocab,
    plugins: [
      blobs(
        vocab,
        sqliteBlobs(db.statements, {}, undefined, { read: true, write: true }),
      ),
    ],
  })
  await g.apply([
    row('a', '01', old),
    row('b', '01', shared),
    row('c', '02', young),
    row('d', '02', 'ok'),
    row('reply', '02', shared, false),
    row('recent', '18', young),
  ], { trusted: true })
  let o: Aging = {
    driver,
    db,
    store,
    kept,
    holders: [{ comp: 'said', prop: 'body' }],
    query: '.answer|.nothing',
    now: () => now,
    least: 10,
  }
  let live = () =>
    scan(driver, 'blob_text', undefined, ['sha']).map((r) => String(r.sha))
      .sort()
  let body = (eid: string) =>
    (db.get([eid], ['said'])[0]?.said as Comp | undefined)?.body
  return { driver, g, o, live, body }
}
let shas = (...of: string[]) => of.map(address).sort()
let drain = async (o: Aging) => {
  let freed = 0, did = await age(o)
  while (did) {
    freed += did.freed
    did = await age(o)
  }
  return freed
}

let one = await make()
let freed = await drain(one.o)
test('only text that nothing but old answers name leaves, and it reads the same', () => {
  equal(freed, 1)
  equal(one.live(), shas(shared, young, 'ok'))
  equal(['a', 'b', 'c', 'reply'].map(one.body), [old, shared, young, shared])
})

let later = await make()
await drain(later.o)
test('text a younger answer also named leaves once that one is old', async () => {
  equal(await age(later.o), undefined)
  equal(await drain({ ...later.o, now: () => now + 7 * 864e5 }), 1)
  equal(later.live(), shas(shared, 'ok'))
  equal(later.body('recent'), young)
})

let paged = await make()
test('pages that end among rows of one moment miss none', async () => {
  equal(await drain({ ...paged.o, rows: 1 }), 1)
  equal(paged.body('a'), old)
})

let files = memoryBlobs(), broken = true
let retried = await make({
  ...files,
  now: (sha) => broken ? undefined : files.now!(sha),
})
test('a pack that does not read back moves nothing, and the next try does', async () => {
  let before = retried.live()
  await throws(() => age(retried.o), /does not read back/)
  equal(retried.live(), before)
  broken = false
  equal(await drain(retried.o), 1)
  equal(retried.body('a'), old)
})

let bytes = memoryBlobs()
let raced: Awaited<ReturnType<typeof make>>
raced = await make({
  ...bytes,
  put: async (sha, b) => {
    await bytes.put(sha, b)
    await raced.g.apply([row('late', '19', old, false)], { trusted: true })
  },
})
test('text a new row names while its pack is written stays', async () => {
  equal(await drain(raced.o), 0)
  equal(raced.live().includes(address(old)), true)
  equal(raced.body('late'), old)
})

// A graph that keeps versions, as the box's does: the log follows a
// component's own table, never its versions.
let versioned = async (store: Blobs = memoryBlobs()) => {
  let driver = open(':memory:')
  packedScalar(driver, store.now!)
  let kept = packedText(driver, store.now!)
  let opts = {
    derived: blobRead(vocab, {}, true),
    kept,
    history: history({ versions: true })!,
  }
  let db = storage(driver, vocab, opts)
  db.install()
  for (
    let s of [
      ...blobSchema(),
      ...packSchema(),
      ...ddl(vocab),
    ]
  ) driver.query(s)
  let over = (on: typeof db) =>
    graph({
      storage: on,
      vocab,
      plugins: [
        blobs(
          vocab,
          sqliteBlobs(on.statements, {}, undefined, {
            read: true,
            write: true,
          }),
        ),
      ],
    })
  let g = over(db)
  await g.apply([
    row('a', '01', old),
    row('b', '02', 'x'.repeat(50)),
    row('reply', '02', 'ok', false),
  ], {
    trusted: true,
  })
  // The first write made the table these triggers stand on.
  for (let s of writtenDdl(['said'])) driver.query(s)
  let { id } = await db.branches!.make()
  let side = over(moded(driver, vocab, opts, branchOf(driver, id)!))
  let o: Aging = {
    driver,
    db,
    store,
    kept,
    holders: [{ comp: 'said', prop: 'body' }],
    query: '.answer',
    now: () => now,
    least: 10,
  }
  let live = () =>
    scan(driver, 'blob_text', undefined, ['sha']).map((r) => String(r.sha))
  let body = (eid: string) =>
    (db.get([eid], ['said'])[0]?.said as Comp | undefined)?.body
  // What an entity said as of the newest transaction so far.
  let past = () => {
    let at = Math.max(
      ...scan(driver, 'journal_tx', undefined, ['id']).map((r) => Number(r.id)),
    )
    let then = moded(driver, vocab, opts, { at })
    return (eid: string) =>
      (then.get([eid], ['said'])[0]?.said as Comp | undefined)?.body
  }
  return { o, g, side, live, body, past }
}

let dated = await versioned()
test('a graph that keeps versions packs old text too', async () => {
  equal(await drain(dated.o), 2)
  equal(dated.live(), [address('ok')])
  equal(dated.body('a'), old)
})

let earlier = await versioned()
let then = earlier.past()
await drain(earlier.o)
await earlier.g.apply([{ entity: { eid: 'a' }, said: { body: 'Changed.' } }])
test('a past read answers text that has since been packed and replaced', () => {
  equal(earlier.live().includes(address(old)), false)
  equal([earlier.body('a'), then('a')], ['Changed.', old])
})

let cut = await make()
await cut.g.apply([row('f', '03', old + 'More.')], { trusted: true })
test('a step cut short between locks loses nothing, and the next finishes it', async () => {
  let query = cut.driver.query, deletes = 0
  cut.driver.query = (s) => {
    if (s.t == 'delete' && s.from == 'blob_text' && ++deletes == 2) {
      throw new Error('cut short')
    }
    return query(s)
  }
  let had = cut.live().length
  await throws(() => age({ ...cut.o, window: 1 }), /cut short/)
  cut.driver.query = query
  equal(cut.live().length, had - 1)
  equal(['a', 'f'].map(cut.body), [old, old + 'More.'])
  equal(await drain(cut.o), 1)
  equal(['a', 'f'].map(cut.body), [old, old + 'More.'])
})

let shelf = memoryBlobs(), wrote = false
let forked: Awaited<ReturnType<typeof versioned>>
forked = await versioned({
  ...shelf,
  put: async (sha, b) => {
    await shelf.put(sha, b)
    wrote = true
    // An entity main already has: only its version row tells of this.
    await forked.side.apply([{ entity: { eid: 'reply' }, said: { body: old } }])
  },
})
test('text a branch names while its pack is written stays', async () => {
  equal(await drain(forked.o), 1)
  equal([wrote, forked.live().sort()], [true, shas(old, 'ok')])
})
