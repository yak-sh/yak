import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { ddl, journal, log } from '@yaks/journal'
import { history } from '@yaks/journal/graph'
import { purgeEntities, restoreTrash } from '@yaks/graph/trash'
import { type Driver, scan } from '@yaks/sql'
import { equal, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { blobKeywords } from './keywords.ts'
import { address } from './store.ts'
import { blog, fixture, mem } from './testing.ts'
import { blobRead, blobSchema, sqliteBlobs } from './sqlite.ts'
import { blobs } from './plugin.ts'

let alone = fixture()
await alone.g.apply([{
  entity: { eid: 'alone' },
  post: { body: 'The only copy.' },
}])
await alone.g.apply([{ entity: { eid: 'alone' }, post: null }], {
  trusted: true,
  expiring: true,
})

test('expiration retains body bytes until an explicit graph history purge', async () => {
  equal(await alone.blobs.has(address('The only copy.')), true)
  await purgeEntities(alone.g, ['alone'])
  equal(await alone.blobs.has(address('The only copy.')), false)
})

let shared = fixture()
await shared.g.apply(['first', 'second'].map((eid) => ({
  entity: { eid },
  post: { body: 'Shared precious text.' },
})))
await shared.g.apply(['first', 'second'].map((eid) => ({
  entity: { eid },
  $delete: true,
})))

test('purging one trashed owner preserves shared bytes and the other owner can restore', async () => {
  await purgeEntities(shared.g, ['first'])
  equal(await shared.blobs.has(address('Shared precious text.')), true)
  let [entry] = await shared.db.trash!(['second'])
  await restoreTrash(shared.g, entry)
  equal((await shared.g.get(['second']))[0].post, {
    body: 'Shared precious text.',
  })
})

let live = fixture()
await live.g.apply(['gone', 'held'].map((eid) => ({
  entity: { eid },
  post: { body: 'Still live.' },
})))
await live.g.apply([{ entity: { eid: 'gone' }, $delete: true }])

test('purging a trashed owner keeps a live owner’s pooled body readable', async () => {
  await purgeEntities(live.g, ['gone'])
  equal((await live.g.get(['held']))[0].post, { body: 'Still live.' })
})

let historic = (() => {
  let driver = mem()
  let derived = blobRead(blog)
  let db = storage(driver, blog, {
    derived,
    history: history({ versions: true }),
  })
  db.install()
  for (let stmt of [...blobSchema(), ...ddl(blog)]) driver.query(stmt)
  let bytes = sqliteBlobs(db.statements)
  let records = log({ rows: (s) => driver.query(s), vocab: blog, derived })
  let g = graph({
    storage: db,
    vocab: blog,
    plugins: [
      blobs(blog, bytes),
      journal(records, blog, { record: { changes: true, values: false } }),
    ],
  })
  return { db, bytes, g }
})()
await historic.g.apply(['erased', 'remembered'].map((eid) => ({
  entity: { eid },
  post: { body: 'An earlier edition.' },
})))
await historic.g.apply([{
  entity: { eid: 'remembered' },
  post: { body: 'The current edition.' },
}, { entity: { eid: 'erased' }, $delete: true }])
await historic.db.purgeTrash!(['remembered'])

test('purging one owner keeps shared historical bytes until the last owner’s history is purged', async () => {
  await purgeEntities(historic.g, ['erased'])
  equal(await historic.bytes.has(address('An earlier edition.')), true)
  await purgeEntities(historic.g, ['remembered'])
  equal(await historic.bytes.has(address('An earlier edition.')), false)
  equal((await historic.g.get(['remembered']))[0].post, {
    body: 'The current edition.',
  })
})

let long = 'A chapter long enough to be worth its address. '.repeat(4)
let short = 'A short line.'
let bodies = (driver: Driver): string[] =>
  scan(driver, '_yaks_trash', undefined, ['body']).map((r) => String(r.body))

let saved = fixture()
await saved.g.apply([
  { entity: { eid: 'long' }, post: { title: 'Kept', body: long } },
  { entity: { eid: 'short' }, post: { body: short } },
])
await saved.g.apply(['long', 'short'].map((eid) => ({
  entity: { eid },
  $delete: true,
})))
test('a saved deletion keeps a long body’s address and restores its text', async () => {
  let kept = bodies(saved.driver)
  equal(kept.some((b) => b.includes(long)), false)
  equal(kept.some((b) => b.includes(address(long))), true)
  let entries = await saved.db.trash!(['long'])
  equal(
    entries[0].bundles.map((b) => b.post),
    [{ title: 'Kept', body: long }, { body: short }],
  )
  equal(entries[0].bundles.some((b) => '$text' in b), false)
  await restoreTrash(saved.g, entries)
  equal((await saved.g.get(['long']))[0].post, { title: 'Kept', body: long })
})

let sole = fixture()
await sole.g.apply(['one', 'two'].map((eid) => ({
  entity: { eid },
  post: { body: long },
})))
await sole.g.apply(['one', 'two'].map((eid) => ({
  entity: { eid },
  $delete: true,
})))
test('an address in trash holds its text until the last deletion naming it is purged', async () => {
  await purgeEntities(sole.g, ['one'])
  equal(await sole.blobs.has(address(long)), true)
  equal((await sole.db.trash!(['two']))[0].bundles[0].post, { body: long })
  await purgeEntities(sole.g, ['two'])
  equal(await sole.blobs.has(address(long)), false)
})

let rewritten = fixture()
await rewritten.g.apply([{ entity: { eid: 'p' }, post: { body: long } }])
await rewritten.g.apply([{ entity: { eid: 'p' }, post: { body: null } }])
test('clearing a body saves the address it held', async () => {
  equal(bodies(rewritten.driver)[0].includes(address(long)), true)
  equal((await rewritten.db.trash!(['p']))[0].bundles[0].post, { body: long })
})

let both = fixture()
await both.g.apply([{
  entity: { eid: 'p' },
  post: { title: 'Kept', body: long },
}])
await both.db.tx((tx) => {
  tx.patch([{ entity: { eid: 'p' }, post: { body: null } }])
  tx.remove([{ eid: 'p' }])
})
test('a body cleared before its entity is deleted in one transaction is saved whole', async () => {
  let entries = await both.db.trash!(['p'])
  equal(entries.length, 1)
  equal(entries[0].bundles, [{
    entity: entries[0].bundles[0].entity,
    post: { title: 'Kept', body: long },
  }])
})

let lost = fixture()
await lost.g.apply([{ entity: { eid: 'p' }, post: { body: long } }])
await lost.g.apply([{ entity: { eid: 'p' }, $delete: true }])
lost.driver.query({ t: 'delete', from: 'blob_text' })
test('trash naming a text the store lost fails to read', async () => {
  await throws(
    async () => await lost.db.trash!(['p']),
    /not in this store/,
  )
})

let retired = loadVocab(
  {
    $defs: {
      page: {
        component: true,
        type: 'object',
        properties: { text: { type: 'string', store: 'blob' } },
      },
    },
  },
  [blobKeywords],
)
let older = fixture()
await older.g.apply([{ entity: { eid: 'p' }, post: { body: long } }])
await older.g.apply([{ entity: { eid: 'p' }, $delete: true }])
let newer = storage(older.driver, retired, { derived: blobRead(retired) })
test('a saved text outlives the property that held it', async () => {
  equal((await newer.trash!(['p']))[0].bundles[0].post, { body: long })
})
