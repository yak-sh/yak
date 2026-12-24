import { graph } from '@yaks/graph'
import { purgeEntities, restoreTrash } from '@yaks/graph/trash'
import { equal, test, throws } from '@yaks/testing'
import { col, type Driver, eq, scan, val } from '@yaks/sql'
import {
  blobKeywords,
  blobs,
  blobSchema,
  memoryBlobs,
  sqliteBlobs,
} from '@yaks/blob'
import { blobRead } from '@yaks/blob/sqlite'
import {
  keptInPacks,
  packedAmong,
  packedText,
  packSchema,
  recordPack,
  repack,
  storePack,
  unpacking,
} from '@yaks/blob/packs'
import { address, type Blobs } from '@yaks/blob/store'
import { blog, mem } from '../blob/testing.ts'
import { ddl } from '@yaks/journal'
import { history } from '@yaks/journal/graph'
import { loadVocab } from '@yaks/vocab'
import { archivable, archive, type Archiving } from './archive.ts'
import { storage } from './mod.ts'
import { writtenDdl } from './written.ts'

let gone = 'What a tool answered, long ago. '.repeat(5)
let shared = 'What a live row still says too. '.repeat(5)

// Two deleted rows, one sharing its text with a row that lives.
let make = async (store: Blobs = memoryBlobs()) => {
  let driver = mem()
  let derived = keptInPacks(
    blog,
    blobRead(blog),
    packedText(driver, store.now!),
  )
  let db = storage(driver, blog, { derived })
  for (
    let s of [
      ...db.ddl(),
      ...blobSchema(),
      ...packSchema(),
      ...writtenDdl(['post']),
    ]
  ) driver.query(s)
  let g = graph({
    storage: db,
    vocab: blog,
    plugins: [blobs(blog, sqliteBlobs(db.statements))],
  })
  await g.apply([
    { entity: { eid: 'a' }, post: { title: 'A', body: gone } },
    { entity: { eid: 'b' }, post: { title: 'B', body: shared } },
    { entity: { eid: 'live' }, post: { title: 'L', body: shared } },
  ])
  await g.apply(['a', 'b'].map((eid) => ({ entity: { eid }, $delete: true })))
  let o: Archiving = {
    driver,
    vocab: blog,
    derived,
    store,
    holders: [{ comp: 'post', prop: 'body' }],
    goes: () => true,
  }
  return { driver, db, g, o }
}
let texts = (d: Driver) =>
  scan(d, 'blob_text', undefined, ['sha']).map((r) => String(r.sha)).sort()
let bodies = (d: Driver) =>
  scan(d, '_yaks_trash', undefined, ['body']).map((r) => String(r.body))

let one = await make()
let did = await archive(one.o)
let stubs = bodies(one.driver)
test('archived deletions leave stubs, and only texts no live row names go', () => {
  equal(did, { read: 2, packed: 2, freed: 1 })
  equal(texts(one.driver), [address(shared)])
  equal(stubs.every((b) => '$kept' in JSON.parse(b)), true)
})

test('a second pass finds nothing to do', async () => {
  equal(await archive(one.o), undefined)
  equal(bodies(one.driver), stubs)
})

let back = await make()
await archive(back.o)
test('an archived deletion restores whole', async () => {
  let [entry] = back.db.trash(['a'])
  await restoreTrash(back.g, entry)
  equal((await back.g.get(['a', 'b'])).map((b) => b.post ?? null), [
    { title: 'A', body: gone },
    { title: 'B', body: shared },
  ])
})

let bad = memoryBlobs()
let lost = await make({ ...bad, now: () => undefined })
let before = [bodies(lost.driver), texts(lost.driver)]
test('a pack that does not read back changes nothing', async () => {
  await throws(() => archive(lost.o), /does not read back/)
  equal([bodies(lost.driver), texts(lost.driver)], before)
})

let race = await make()
// Another writer names the text again once the scan for live rows has run.
let query = race.driver.query, scanned = false
race.driver.query = (s) => {
  let rows = query(s)
  if (!scanned && s.t == 'select' && s.distinct && s.from) {
    scanned = true
    race.g.apply([{ entity: { eid: 'late' }, post: { body: gone } }])
  }
  return rows
}
test('a text named again while live rows are looked for stays', async () => {
  await archive(race.o)
  equal(scanned, true)
  equal((await race.g.get(['late']))[0].post, { body: gone })
})

let bytes = memoryBlobs(), removed: string[] = []
let erased = await make({
  ...bytes,
  remove: (sha) => {
    removed.push(sha)
    return bytes.remove!(sha)
  },
})
await erased.g.apply([{ entity: { eid: 'c' }, post: { body: gone } }])
await erased.g.apply([{ entity: { eid: 'c' }, $delete: true }])
await archive(erased.o)
let kepts = bodies(erased.driver).map((b) => JSON.parse(b).$kept as string)
let packs = () =>
  scan(erased.driver, 'blob_pack', undefined, ['object', 'stale'])
let [{ object: first }] = packs()
test('a confirmed purge erases a packed row, and its text with the last row naming it', async () => {
  await purgeEntities(erased.g, ['a'])
  equal(packedAmong(erased.driver, [address(gone)]).size, 1)
  equal(packedAmong(erased.driver, kepts).size, 2)
  await purgeEntities(erased.g, ['c'])
  equal(packedAmong(erased.driver, [address(gone)]).size, 0)
  equal(await repack(erased.driver, erased.o.store), true)
  equal(await repack(erased.driver, erased.o.store), false)
  equal(removed, [first])
  let [{ object }] = packs()
  await throws(
    () => unpacking(bytes.now!)(String(object), address(gone)),
    /holds no/,
  )
  let [entry] = erased.db.trash(['b'])
  equal(entry.bundles[0].post, { title: 'B', body: shared })
})

let old = mem(), files = memoryBlobs()
let words = keptInPacks(blog, blobRead(blog), packedText(old, files.now!))
let past = storage(old, blog, {
  derived: words,
  history: history({ versions: true }),
})
past.install()
for (let s of [...blobSchema(), ...packSchema(), ...ddl(blog)]) old.query(s)
let then = graph({
  storage: past,
  vocab: blog,
  plugins: [blobs(blog, sqliteBlobs(past.statements))],
})
await then.apply([{ entity: { eid: 'd' }, post: { body: gone } }])
await then.apply([{ entity: { eid: 'd' }, post: { body: shared } }])
recordPack(old, await storePack(files, new Map([[address(gone), gone]])), [
  address(gone),
])
old.query({
  t: 'delete',
  from: 'blob_text',
  where: eq(col('sha'), val(address(gone))),
})
test('an earlier version whose text was packed reads whole', () => {
  equal(
    past.statements.versions!.of({ eids: ['d'], comps: ['post'] })
      .map((v) => v.value.body),
    [gone, shared],
  )
})

let marked = loadVocab([{
  $defs: {
    bulk: { component: true, archive: true, properties: {} },
    note: { component: true, properties: {} },
  },
}], [blobKeywords])
test('only a row that wore a component declaring `archive` goes', () => {
  let goes = archivable(marked)
  equal(goes({ entity: { eid: 'x' }, bulk: {}, note: {} }), true)
  equal(goes({ entity: { eid: 'y' }, note: {} }), false)
})
