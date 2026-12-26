import {
  catalogue,
  col,
  eq,
  insert,
  lit,
  queryPhysical,
  select,
  table,
} from '@yaks/sql'
import { equal, ok, test, throws } from '@yaks/testing'
import {
  backupState,
  BOOKMARK_HEADER,
  objectBackup,
  restoreObject,
} from './backup.ts'
import { type Line, restored, snapshotLines } from './snapshot.ts'
import { driver } from './sql.ts'
import { durable } from './testing.ts'

let seeded = () => {
  let s = durable(), d = driver(s)
  d.query({
    t: 'create table',
    name: 'note',
    cols: [
      { name: 'id', type: 'integer', pk: true },
      { name: 'body', type: 'text' },
    ],
  })
  d.query({
    t: 'create table',
    name: 'server_meta',
    cols: [{ name: 'k', type: 'text', pk: true }, { name: 'v' }],
  })
  for (let id = 1; id <= 80; id++) {
    d.query(insert('note', { id, body: 'before'.repeat(20) }))
  }
  return { s, d }
}
let change = (d: ReturnType<typeof driver>, id: number) =>
  d.query({
    t: 'update',
    table: 'note',
    set: { body: lit('after') },
    where: eq(col('id'), lit(id)),
  })

test('a cold bookmark reads no SQL or KV; the paged copy keeps the cut while writes continue', async () => {
  let { s } = seeded()
  await s.put('release', { version: 'old' })
  await s.setAlarm(1000)
  using cold = s.checkpoint()()
  s[Symbol.dispose]()
  let d = driver(cold), mark = 'before', bills: unknown[] = []
  let taking = { ...cold, getCurrentBookmark: () => Promise.resolve(mark) }
  let check = await objectBackup(taking, { op: 'bookmark', bookmarks: true }, {
    bill: ({ rowsRead, rowsWritten, kvRead, requests }) =>
      bills.push([rowsRead, rowsWritten, kvRead, requests]),
  })
  equal(check.headers.get(BOOKMARK_HEADER), 'before')
  equal(bills, [[0, 0, 0, 1]])
  let response = await objectBackup(taking, { op: 'copy', bookmarks: true }, {
    bounds: { whole: 0, page: 2048 },
  })
  equal(response.status, 200)
  let changed = 0
  let body = response.body!.pipeThrough(
    new TransformStream({
      async transform(chunk, to) {
        change(d, ++changed)
        mark = 'after'
        await cold.put('release', { version: 'new' })
        await cold.setAlarm(2000)
        to.enqueue(chunk)
      },
    }),
  )
  using recovered = durable()
  let rows: Line[] = []
  let checked = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, to) {
        rows.push(JSON.parse(new TextDecoder().decode(chunk)))
        to.enqueue(chunk)
      },
    }),
  )
  let result = await restored(driver(recovered), checked)
  equal(backupState(result.beside), {
    kv: new Map([['release', { version: 'old' }]]),
    alarm: 1000,
  })
  ok(changed > 4)
  let last = rows.at(-1)
  equal(last && 'end' in last ? last.revision : undefined, undefined)
  equal(
    driver(recovered).query(
      select({ cols: [col('body')], from: table('note') }),
    )[0].body,
    'before'.repeat(20),
  )
  equal(
    catalogue(d).some(({ name }) => name.startsWith('_yaks_snapshot')),
    false,
  )
})

test('a quiet paged copy nominates the post-cleanup bookmark, not the cut bookmark', async () => {
  let { s } = seeded()
  using _close = s
  let taking = {
    ...s,
    getCurrentBookmark: () =>
      Promise.resolve(
        queryPhysical(
            driver(s),
            select({
              cols: [col('name')],
              from: table('sqlite_schema'),
              where: eq(col('name'), lit('_yaks_snapshot')),
            }),
          ).length
          ? 'installed'
          : 'clean',
      ),
  }
  let response = await objectBackup(taking, { op: 'copy', bookmarks: true }, {
    bounds: { whole: 0 },
  })
  let last
  for await (let line of snapshotLines(response.body!)) last = line
  equal(last && 'end' in last ? last.revision : undefined, 'clean')
})

test('a full or abandoned object never sends a complete copy', async () => {
  let { s, d } = seeded()
  using _close = s
  let full = await objectBackup(s, { op: 'copy' }, {
    bounds: { whole: 0, limit: 1 },
  })
  equal(full.status, 409)
  ok(JSON.stringify(await full.json()).includes('too little room'))
  let busy = await objectBackup(s, { op: 'copy' }, {
    bounds: { whole: 0, rows: 1 },
  })
  change(d, 1)
  change(d, 2)
  await throws(() => busy.text(), 'abandoned')
  equal(
    catalogue(d).some(({ name }) => name.startsWith('_yaks_snapshot')),
    false,
  )
})

test('an object restores rows and KV without arming its alarm or replacing a live target', async () => {
  let { s } = seeded()
  using target = durable()
  try {
    await s.put('release', 'kept')
    await s.setAlarm(4321)
    let take = () => objectBackup(s, { op: 'copy' })
    let { alarm } = await restoreObject(target, (await take()).body!)
    equal(alarm, 4321)
    equal(await target.getAlarm(), null)
    equal(target.kv.get('release'), 'kept')
    equal(
      driver(target).query(
        select({ cols: [col('id')], from: table('note'), limit: lit(1) }),
      ),
      [{ id: 1 }],
    )
    let again = await take()
    await throws(() => restoreObject(target, again.body!), 'not empty')
    await again.body!.cancel()
  } finally {
    s[Symbol.dispose]()
  }
})
