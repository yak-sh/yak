/// <reference lib="deno.ns" />
// The store over the object's own SQLite: the schema installs, a batch lands,
// and the two things the runtime is strict about — what may be bound, and who
// owns a transaction — hold. The stand-in refuses anything workerd would, so
// each of these fails loudly rather than only in production.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { type Bundle, graph, match, reads } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import { blobKeywords, blobRead, blobSchema } from '@yaks/blob'
import { by, call, col, insert, scan, select, val } from '@yaks/sql'
import { SMALL } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { durable, shop, store } from './testing.ts'
import { driver } from './sql.ts'
import { storage } from './store.ts'

let comp = (b: Bundle, name: string) => b[name] as Record<string, unknown>

test('an object binds without looking for a host database file', () => {
  using db = durable()
  let s = storage(db, shop)
  assertEquals(s.file, undefined)
  s.install()
  assertEquals(s.read('.doc'), [])
})

// The object's transaction commits when its body returns, so a write whose
// body went async did what followed its first await outside it. That is told
// once where it happens, a nested unit's included, and the write goes on.
test('a write that went async inside its transaction is told, once', async () => {
  using db = durable()
  let told: string[] = []
  let s = storage(db, shop, { report: (e) => void told.push(e.name) })
  s.install()
  let doc = (eid: string) => [{ entity: { eid }, doc: { title: eid } }]
  await s.tx((tx) => tx.patch(doc('sync')))
  assertEquals(told, [])
  await s.tx(async (tx) => {
    tx.patch(doc('before'))
    await Promise.resolve()
  })
  await s.tx((tx) => s.tx(async () => await tx.patch(doc('nested'))))
  assertEquals({ told, docs: s.read('.doc').length }, {
    told: ['Halfway', 'Halfway'],
    docs: 3,
  })
})

test('install is idempotent, and a bundle survives the round trip', async () => {
  using db = durable()
  // The runtime supplies size without a SQL scan. Drive that boundary to
  // exercise growth without making a large fixture for a policy test.
  let bytes = 1024
  Object.defineProperty(db.sql, 'databaseSize', { get: () => bytes })
  let d = driver(db), s = storage(db, shop, { number: true })
  s.install()
  await s.tx((tx) =>
    tx.patch([{
      entity: { eid: 'p1' },
      doc: { title: 'Kettle' },
      product: { price: 40, available: true, status: 'live' },
    }])
  )
  let [p] = s.read('.kind=product') as Bundle[]
  assertEquals(p.entity.eid, 'p1')
  assertEquals(comp(p, 'doc').title, 'Kettle')
  // A boolean would bind as the text 'true'; it lands as the 1 the column holds
  // and reads back as the boolean written.
  assertEquals(comp(p, 'product').available, true)
  // Installation owes missing sizes, keeps modest growth, and owes outgrown
  // sizes again; analysis works off what it owes. Rebinding and ordinary reads
  // leave the statistics alone.
  let installed = (s: ReturnType<typeof storage>) => {
    s.install()
    assertEquals(s.analyze(), 0)
  }
  let add = (from: number, to: number) => {
    d.query(
      insert(
        'entity',
        ...Array.from({ length: to - from + 1 }, (_, n) => {
          // Past the ids the store's own descriptors took.
          let id = from + n + 10
          return { id, eid: `e${id}` }
        }),
      ),
    )
  }
  let size = () =>
    Number(
      String(
        scan(d, 'sqlite_stat1', by({ tbl: 'entity' }), ['stat'])[0]
          ?.stat,
      ).split(' ')[0],
    )
  // The product, the descriptors of the archetype it is in, and rows enough
  // for `entity` to be analyzed at all (@yaks/sqlite `SMALL`).
  add(1, SMALL - 3)
  installed(s)
  let own = size()
  assertEquals(own, SMALL)
  add(SMALL - 2, SMALL - 2)
  bytes *= 2
  installed(storage(db, shop))
  assertEquals(size(), own)
  add(SMALL - 1, SMALL + 28)
  bytes *= 16
  s.read('.entity.eid=e1')
  assertEquals(size(), own)
  installed(storage(db, shop))
  assertEquals(size(), own + 31)
})

test('a hosted blob-backed binding projects text at every collection level', async () => {
  let vocab = loadVocab({
    $defs: {
      doc: {
        component: true,
        properties: { body: { type: 'string', store: 'blob' } },
      },
    },
  }, [blobKeywords])
  let held = durable()
  let sql = driver(held)
  for (let stmt of blobSchema()) sql.query(stmt)
  let s = storage(held, vocab, { derived: blobRead(vocab) })
  s.install()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'd' }, doc: { body: 'address' } }])
  )
  sql.query(insert('blob_text', { sha: 'address', value: 'hosted prose' }))
  let flat = match('$d .doc, doc.body=$description')
  let nested = match('[$d .doc, doc.body=$description]')
  let found = await s.tx((tx) =>
    tx.bindings([flat, nested], [], reads(flat, vocab))
  )
  assertEquals(s.read('.doc')[0].doc, { body: 'hosted prose' })
  assertEquals(found[0][0].vars, { d: 'd', description: 'hosted prose' })
  assertEquals(found[1][0].collections?.[0].members[0].vars, {
    d: 'd',
    description: 'hosted prose',
  })
})

test('a keyed read returns blob-backed prose too large to pack as JSON', async () => {
  let vocab = loadVocab({
    $defs: {
      doc: {
        component: true,
        properties: { body: { type: 'string', store: 'blob' } },
      },
    },
  }, [blobKeywords])
  using held = durable(undefined, { length: 16_384 })
  let sql = driver(held)
  for (let stmt of blobSchema()) sql.query(stmt)
  let s = storage(held, vocab, { derived: blobRead(vocab) })
  s.install()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'd' }, doc: { body: 'address' } }])
  )
  // The text fits the engine's limit; json_array doubles each quote past it.
  let body = '"'.repeat(12_000)
  sql.query(insert('blob_text', { sha: 'address', value: body }))
  // A named read packs at once, and comes first: a whole read would leave the
  // entity in the store's memory, which answers without the statement.
  assertEquals(s.get(['d'], ['doc'])[0].doc, { body })
})

// workerd writes a `not materialized` overlay out where it is named, so the
// spine a reference variable reads its eid through becomes a subquery there.
test('a rule binds a reference variable over a batch that mints an entity', async () => {
  let s = store()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'p1' }, product: { price: 9 } }])
  )
  let m = match('$r .review.product=$p')
  let found = await s.tx((tx) =>
    tx.bindings(
      [m],
      [{ entity: { eid: 'r1' }, review: { stars: 5, product: 'p1' } }],
      reads(m, shop),
    )
  )
  assertEquals(found[0].map((b) => b.vars), [{ r: 'r1', p: 'p1' }])
})

test('bytes go in as an ArrayBuffer and come back as bytes', async () => {
  let s = store()
  await s.tx((tx) =>
    tx.patch([{
      entity: { eid: 'd1' },
      doc: { body: new Uint8Array([1, 2, 3]) },
    }])
  )
  let [d] = await s.tx((tx) => tx.get(['d1']))
  assertEquals(comp(d, 'doc').body, new Uint8Array([1, 2, 3]))
})

test("the transaction is the runtime's, and it rolls back", async () => {
  let s = store()
  await assertRejects(async () => (await s.tx((tx) => {
    tx.patch([{ entity: { eid: 'p1' }, doc: { title: 'Kettle' } }])
    throw new Error('no')
  })))
  assertEquals(s.read('.kind=doc'), [])
})

test('a value the engine will not take never reaches it', async () => {
  // The stand-in throws on anything but an ArrayBuffer, string, number or
  // null — so this passing is the proof the driver converts.
  let s = storage(durable(), shop)
  s.install()
  await s.tx((tx) =>
    tx.patch([{
      entity: { eid: 'p1' },
      product: { price: 1, available: false },
    }])
  )
  assert(s.read('.product.available=0').length == 1)
})

test('reads inherit an enclosing transaction while nested writes keep rollback', async () => {
  using db = durable()
  let transactions = 0
  let transact = db.transactionSync.bind(db)
  db.transactionSync = (body) => {
    transactions++
    return transact(body)
  }
  let s = storage(db, shop)
  s.install()
  transactions = 0
  await s.tx((tx) => {
    tx.patch([{ entity: { eid: 'p1' }, doc: { title: 'kept' } }])
    assertEquals(comp((s.get(['p1']) as Bundle[])[0], 'doc').title, 'kept')
    assertEquals((s.read('.doc.title=kept') as Bundle[])[0].entity.eid, 'p1')
    assertThrows(() =>
      s.tx((nested) => {
        nested.patch([{ entity: { eid: 'p1' }, doc: { title: 'rolled back' } }])
        throw new Error('cancel inner write')
      })
    )
    assertEquals(comp((s.get(['p1']) as Bundle[])[0], 'doc').title, 'kept')
  })
  assertEquals(transactions, 2)
  transactions = 0
  assertEquals(comp((s.get(['p1']) as Bundle[])[0], 'doc').title, 'kept')
  assertEquals(transactions, 0)
})

test('an entity is read whole where its file holds more tables than workerd lets one statement ask about', async () => {
  let wide = loadVocab({
    $defs: {
      entity: { component: true, type: 'object', wire: false },
      ...Object.fromEntries(Array.from({ length: 100 }, (_, i) => [
        `facet${i}`,
        {
          component: true,
          type: 'object',
          properties: { value: { type: 'string' } },
        },
      ])),
    },
  })
  let s = storage(durable(), wide, { number: false })
  s.install()
  // Every component's table is raised, as a busy store's are.
  let all = Object.fromEntries(
    Array.from({ length: 100 }, (_, i) => [`facet${i}`, { value: `${i}` }]),
  )
  await s.tx((tx) => tx.patch([{ entity: { eid: 'every' }, ...all }]))
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'few' }, facet0: { value: 'a' } }])
  )
  // The transaction knows what it wrote before its archetype is assigned.
  let few = {
    entity: { eid: 'few' },
    facet0: { value: 'a' },
    facet99: { value: 'z' },
  }
  await s.tx((tx) => {
    tx.patch([{ entity: { eid: 'few' }, facet99: { value: 'z' } }])
    assertEquals(tx.get(['few']), [few])
    assertEquals(tx.get(['every', 'few']).map((b) => Object.keys(b).length), [
      101,
      3,
    ])
  })
})

test('an empty identity lookup opens no transaction or SQL statement', () => {
  using db = durable()
  let transactions = 0, statements = 0
  let transact = db.transactionSync.bind(db), exec = db.sql.exec.bind(db.sql)
  db.transactionSync = (body) => {
    transactions++
    return transact(body)
  }
  db.sql.exec = (query, ...params) => {
    statements++
    return exec(query, ...params)
  }
  let s = storage(db, shop)
  s.install()
  transactions = statements = 0
  assertEquals(s.get([]), [])
  assertEquals([transactions, statements], [0, 0])
})

test("the graves a sweep may prune are found past Cloudflare's own tables", async () => {
  using db = durable()
  db.beneath({
    t: 'create table',
    name: '_cf_KV',
    cols: [{ name: 'key', type: 'text' }],
  })
  let s = storage(db, shop)
  s.install()
  await s.tx((tx) =>
    tx.patch([{ entity: { eid: 'p1' }, doc: { title: 'Kettle' } }])
  )
  await s.tx((tx) => tx.remove([{ eid: 'p1' }]))
  let later = new Date(Date.now() + 60_000).toISOString()
  assertEquals(s.buried(later, { limit: 9 }), { eids: [] })
  s.purgeTrash(['p1'])
  assertEquals(s.buried(later, { limit: 9 }), { eids: ['p1'] })
})

test('confirmed purge stays inside the object synchronous transaction and rolls back failures', () => {
  using db = durable()
  let told: string[] = []
  let s = storage(db, shop, { report: (e) => void told.push(e.name) })
  s.install()
  s.tx((tx) =>
    tx.patch([{
      entity: { eid: 'precious' },
      doc: { title: 'kept until purge' },
    }])
  )
  s.tx((tx) => tx.remove([{ eid: 'precious' }]))
  let g = graph({
    storage: s,
    vocab: shop,
    plugins: [{
      name: 'failed resource purge',
      purged: () => {
        throw new Error('retry resource purge')
      },
    }],
  })
  assertThrows(
    () => purgeEntities(g, ['precious']),
    Error,
    'retry resource purge',
  )
  assertEquals(s.trash(['precious']).length, 1)
  g.plugins.length = 0
  assertEquals(purgeEntities(g, ['precious']), undefined)
  assertEquals(s.trash(['precious']), [])
  assertEquals(told, [])
})

test('a Durable Object reopens UUID component properties through SQLite', async () => {
  let v = loadVocab({
    $defs: {
      note: {
        $id: `urn:uuid:${crypto.randomUUID()}`,
        component: true,
        properties: {
          title: { $id: `urn:uuid:${crypto.randomUUID()}`, type: 'string' },
        },
      },
    },
  })
  using db = durable()
  let before = storage(db, v)
  before.install()
  await before.tx((tx) =>
    tx.patch([{
      entity: { eid: 'a' },
      note: { title: 'Read me' },
    }])
  )
  let after = storage(db, v)
  assertEquals(after.read('.note.title="Read me"')[0]?.note, {
    title: 'Read me',
  })
  assertEquals(
    driver(db).query(select({
      cols: [col('name')],
      from: call('pragma_table_info', [val(v.stored('note'))]),
    })).map((r) => r.name),
    ['entity', v.stored('note', 'title')],
  )
})
