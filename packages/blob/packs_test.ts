import { equal, test, throws } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { restoreTrash } from '@yaks/graph/trash'
import { storage } from '@yaks/sqlite'
import { KEPT, retainedBodies, rewriteRetained } from '@yaks/sqlite/trash'
import { pack } from './pack.ts'
import { keptInPacks, packedText, packSchema, recordPack } from './packs.ts'
import { blobs } from './plugin.ts'
import { blobRead, blobSchema, sqliteBlobs } from './sqlite.ts'
import { address } from './store.ts'
import { blog, fixture, mem } from './testing.ts'

let long = 'What a tool answered, long ago.\n'.repeat(4)
let sha = address(long)
let files = new Map([['p1', pack([[sha, long], ['other', 'x']])]])
let { driver } = fixture()
for (let s of packSchema()) driver.query(s)
recordPack(driver, 'p1', [sha])
recordPack(driver, 'gone', [address('lost')])
recordPack(driver, 'p1', [address('not in it')])
let kept = packedText(driver, (object) => files.get(object))

test('a packed text reads back by its address', () => equal(kept(sha), long))

test('an address nothing packed answers nothing', () =>
  equal(kept(address('never written')), undefined))

test('a missing pack or text fails the read rather than reading as empty', async () => {
  await throws(() => kept(address('lost')), /missing/)
  await throws(() => kept(address('not in it')), /holds no/)
})

let db = mem()
let store = storage(db, blog, {
  derived: keptInPacks(
    blog,
    blobRead(blog),
    packedText(db, (object) => files.get(object)),
  ),
})
for (let s of [...store.ddl(), ...blobSchema(), ...packSchema()]) db.query(s)
let g = graph({
  storage: store,
  vocab: blog,
  plugins: [blobs(blog, sqliteBlobs(store.statements))],
})
await g.apply([{ entity: { eid: 'old' }, post: { title: 'Kept', body: long } }])
await g.apply([{ entity: { eid: 'old' }, $delete: true }])
let [saved] = retainedBodies(db, 0, 1)
files.set('p2', pack([[address(saved.body), saved.body], [sha, long]]))
recordPack(db, 'p2', [address(saved.body), sha])
rewriteRetained(db, saved, JSON.stringify({ [KEPT]: address(saved.body) }))
db.query({ t: 'delete', from: 'blob_text' })

test('a deleted row whose saved copy and text were packed restores whole', async () => {
  let [entry] = store.trash(['old'])
  await restoreTrash(g, entry)
  equal((await g.get(['old']))[0].post, { title: 'Kept', body: long })
})
