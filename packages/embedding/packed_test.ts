// A store that packs its text (@yaks/blob `packed`) embeds what the packs hold,
// and answers the same once its float rows are codes.
import { equal, test, until } from '@yaks/testing'
import { recordPack, storePack } from '@yaks/blob/packs'
import { address } from '@yaks/blob'
import { compose } from '@yaks/cli/host'
import { artifactsAt } from '@yaks/file/blobs'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { col, eq, scan, tally, val } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { unit } from '@yaks/sqlite/unit'
import { heal } from './coded.ts'
import { TABLE } from './ddl.ts'
import { pack, vectorIn } from './vector.ts'

let bodies = [
  'A burglar leaves home and meets a dragon.',
  'A burglar meets a dragon and leaves home.',
  'A cook writes what the nights are like.',
]
let shelf = bodies.map((body, i) => ({
  entity: { eid: mint() },
  doc: { title: `Book ${i}`, body },
}))

// The shelf's vectors, made after its text was packed or while it is live.
let shelved = async (packed: boolean) => {
  let dir = Deno.makeTempDirSync({ prefix: 'embedding-packed-' })
  let path = `${dir}/graph.db`, db = open(path, { scratch: true })
  let yak = await compose(
    {
      db: path,
      numbers: false,
      plugins: [
        { use: '@yaks/blob', with: { packed: true } },
        '@yaks/doc',
        {
          use: '@yaks/embedding',
          with: {
            embedder: { provider: 'hash' },
            text: ['doc.title', 'doc.body'],
            after: 0,
          },
        },
      ],
    },
    ['graph', '@yaks/embedding'],
    undefined,
    { db, process: false },
  )
  await yak.graph.apply(shelf)
  if (packed) {
    let texts = new Map(bodies.map((b) => [address(b), b]))
    let object = await storePack(artifactsAt(path), texts)
    unit(db, () => {
      recordPack(db, object, [...texts.keys()])
      for (let sha of texts.keys()) {
        db.query({
          t: 'delete',
          from: 'blob_text',
          where: eq(col('sha'), val(sha)),
        })
      }
    })
  }
  void yak.duties()
  let sql = yak.storage.statements
  await until(() => tally(sql, TABLE) == bodies.length)
  let made = scan(sql, TABLE).map(({ hash, vec }) => ({ hash, vec }))
  let near = async () =>
    (await yak.graph.read(line`.near=${shelf[0].entity.eid}&.order=similar`))
      .map((b) => b.entity.eid)
  return {
    sql,
    made,
    near,
    close: async () => {
      await yak.close()
      db.close()
      Deno.removeSync(dir, { recursive: true })
    },
  }
}

test('packed text makes the vectors live text makes, and coding its float rows keeps the answers', async () => {
  let live = await shelved(false), kept = await shelved(true)
  try {
    equal(kept.made, live.made)
    let { sql, near } = kept
    let answer = await near()
    equal(answer, [shelf[1].entity.eid, shelf[2].entity.eid])
    // The rows as an older sweep stored them.
    for (let r of scan(sql, TABLE)) {
      let floats = Float32Array.from(vectorIn(r.vec as Uint8Array))
      sql.query({
        t: 'update',
        table: TABLE,
        set: { vec: val(pack(floats)) },
        where: eq(col('owner'), val(Number(r.owner))),
      })
    }
    equal(await near(), answer)
    equal(await heal(sql), 3)
    equal(
      scan(sql, TABLE).every((r) =>
        vectorIn(r.vec as Uint8Array) instanceof Int8Array
      ),
      true,
    )
    equal(await near(), answer)
  } finally {
    await live.close()
    await kept.close()
  }
})
