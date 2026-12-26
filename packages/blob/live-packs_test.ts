import { equal, test, throws } from '@yaks/testing'
import { type Comp, graph } from '@yaks/graph'
import { col, eq, select, table, val } from '@yaks/sql'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { packedScalar, packSchema, recordPack } from './packs.ts'
import { pack } from './pack.ts'
import { blobs } from './plugin.ts'
import { blobRead, blobSchema, sqliteBlobs } from './sqlite.ts'
import { address, decode } from './store.ts'
import { blog } from './testing.ts'

let driver = open(':memory:')
let body = 'A preserved answer 🦬\n\0with an exact ending.'
let object = 'pack'
let files = new Map([[
  object,
  pack([[address(body), body], [address(''), '']]),
]])
packedScalar(driver, (key) => files.get(key))
let db = storage(driver, blog, { derived: blobRead(blog, {}, true) })
let bytes = sqliteBlobs(db.statements, {}, undefined, {
  read: true,
  write: true,
})
let g = graph({ storage: db, vocab: blog, plugins: [blobs(blog, bytes)] })
for (let s of [...db.ddl(), ...blobSchema()]) driver.query(s)
await g.apply([
  { entity: { eid: 'packed' }, post: { body, title: 'Packed' } },
  { entity: { eid: 'empty' }, post: { body: '', title: 'Empty' } },
  { entity: { eid: 'lost' }, post: { body: 'lost', title: 'Lost' } },
])
let get = (eid: string) => (db.get([eid], ['post'])[0]?.post as Comp)?.body
let stored = driver.query(select({ cols: [col('body')], from: table('post') }))
let before = get('packed')
for (let s of packSchema()) driver.query(s)
recordPack(driver, object, [address(body), address('')])
recordPack(driver, 'missing', [address('lost')])
let gone = (text: string) =>
  driver.query({
    t: 'delete',
    from: 'blob_text',
    where: eq(col('sha'), val(address(text))),
  })
for (let text of [body, '', 'lost']) gone(text)

test('packed text is read by the same graph address and by property filters', () => {
  equal(before, body)
  equal(get('packed'), body)
  equal(
    driver.query(select({ cols: [col('body')], from: table('post') })),
    stored,
  )
  equal(
    db.read('.post.body~="preserved answer" .fields=post.body', {
      visibility: { entity: '.post.title=Packed' },
    }).map((row) => (row.post as Comp)?.body),
    [body],
  )
  equal(
    db.read('.post.body~="preserved answer" .fields=post.body', {
      visibility: { entity: '.post.title=Empty' },
    }),
    [],
  )
})

test('the SQLite byte store finds packed values, including genuinely empty text', async () => {
  equal(decode((await bytes.get(address(body)))!), body)
  equal(await bytes.has(address('')), true)
  equal(get('empty'), '')
  equal(await bytes.get(address('not named')), undefined)
})

test('a reference to a missing pack fails the live read', async () => {
  await throws(() => get('lost'), /the pack missing is missing/)
  equal(get('packed'), body)
})

test('dropping packed bytes leaves the address that a live row still names', async () => {
  let held = [{ comp: 'post', prop: 'body' }]
  await bytes.drop!([address(body), address('')], held)
  equal(get('packed'), body)
  equal(get('empty'), '')
  await g.apply([{ entity: { eid: 'empty' }, post: { body: 'replacement' } }])
  await bytes.drop!([address(body), address('')], held)
  equal(await bytes.get(address('')), undefined)
  equal(get('packed'), body)
})
