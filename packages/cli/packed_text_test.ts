import { equal, test, throws } from '@yaks/testing'
import { type Comp, mint } from '@yaks/graph'
import { artifactsAt } from '@yaks/file/blobs'
import { recordPack, storePack } from '@yaks/blob/packs'
import { address } from '@yaks/blob'
import { as, col, eq, fn, lit, op, select, table, val } from '@yaks/sql'
import { CUT, indexed, pieces } from '@yaks/fts'
import { blobRead } from '@yaks/blob/sqlite'
import { open } from '@yaks/sqlite/db'
import { unit } from '@yaks/sqlite/unit'
import { compose } from './host.ts'

let dir = Deno.makeTempDirSync()
let path = `${dir}/graph.db`
let db = open(path, { scratch: true })
let options = { db, process: false }
let config = { db: path, duties: false, plugins: ['@yaks/blob', '@yaks/doc'] }
let enabled = {
  ...config,
  plugins: [{ use: '@yaks/blob', with: { packed: true } }, '@yaks/doc'],
}
let eid = mint()
let body = 'magpie keeps its words\n' + 'x'.repeat(CUT) + ' coppertail'
let sha = address(body)
let doc = '', bodyColumn = ''
let hits = (index: string, needle: string) =>
  db.query(select({
    cols: [col('rowid')],
    from: table(doc + index),
    where: op('match', col(doc + index), val(needle)),
  })).length
let source = (name: string, bodyName: string) =>
  db.query(select({
    cols: [as(fn('instr', col(bodyName), lit('magpie')), 'at')],
    from: table(doc + name),
  }))[0]?.at

test('the local reader ships before the FTS cutover; packed updates and deletes keep standing indexes consistent', async () => {
  try {
    let initial = await compose(config, ['graph'], undefined, options)
    try {
      doc = initial.vocab.stored('doc')
      bodyColumn = initial.vocab.stored('doc', 'body')
      await initial.graph.apply([{
        entity: { eid },
        doc: { title: 'Known', body },
      }])
      while (pieces(db, indexed(initial.vocab), blobRead(initial.vocab))) {
        /* fill the tail */
      }
      equal(hits('_fts', 'magpie'), 1)
      equal(hits('_trigram', 'mag'), 1)
      equal(hits('_trigram_tail', 'cop'), 1)
    } finally {
      await initial.close()
    }
    let writer = await compose(enabled, ['graph'], undefined, options)
    try {
      // MATCH directly: the same terms still stand before any refill runs.
      equal(hits('_fts', 'magpie'), 1)
      equal(hits('_trigram', 'mag'), 1)
      equal(hits('_trigram_tail', 'cop'), 1)
      let object = await storePack(artifactsAt(path), new Map([[sha, body]]))
      unit(db, () => {
        recordPack(db, object, [sha])
        db.query({
          t: 'delete',
          from: 'blob_text',
          where: eq(col('sha'), val(sha)),
        })
      })
      equal(source('_value', bodyColumn), 1)
      equal(source('_text', bodyColumn), 1)
      let reader = await compose(enabled, ['graph'], undefined, {
        process: false,
        readOnly: true,
      })
      try {
        let [row] = await reader.graph.read(
          '.doc.body~=coppertail .fields=doc.body',
        )
        equal(row?.entity.eid, eid)
        equal((row.doc as Comp).body, body)
      } finally {
        await reader.close()
      }
      await writer.graph.apply([{
        entity: { eid },
        doc: { body: 'a cardinal flies' },
      }])
      equal(hits('_fts', 'magpie'), 0)
      equal(hits('_trigram', 'mag'), 0)
      equal(hits('_trigram_tail', 'cop'), 0)
      await writer.graph.apply([{ entity: { eid }, doc: { body } }])
      equal(hits('_fts', 'magpie'), 1)
      await writer.graph.apply([{ entity: { eid }, $delete: true }])
      equal(hits('_fts', 'magpie'), 0)
      equal(hits('_trigram', 'mag'), 0)
      await throws(
        () => compose(config, ['graph'], undefined, options),
        /requires @yaks\/blob#packed,/,
      )
      let check = open(path, { readOnly: true })
      try {
        equal(check.query({ t: 'pragma', name: 'quick_check' }), [{
          quick_check: 'ok',
        }])
      } finally {
        check.close()
      }
    } finally {
      await writer.close()
    }
  } finally {
    db.close()
    Deno.removeSync(dir, { recursive: true })
  }
})
