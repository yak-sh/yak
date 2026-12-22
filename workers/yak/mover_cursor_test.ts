// A walk whose cursor's identity was erased resumes where it stood: the graph
// refuses a page past an identity it no longer holds.
import { col, eq, select, sub, table, val } from '@yaks/sql'
import { equal, test } from '@yaks/testing'
import '../../packages/sqlite/sqlitepath.ts'
import { Database } from '../../packages/sqlite/legacy.ts'
import { driver } from '../../packages/sqlite/ffi/driver.ts'
import { storage } from '@yaks/sqlite'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { line } from '@yaks/query'
import type { Stamp } from '@yaks/platform/mover'
import { type Moving, type Rule, step } from './mover.ts'

let vocab = loadVocab([{
  $defs: {
    was: { component: true, properties: { word: { type: 'string' } } },
    tombstone: { component: true },
  },
}])

let named = (eid: string) => eq(col('eid'), val(eid))
let idOf = (eid: string) =>
  select({ cols: [col('id')], from: table('entity'), where: named(eid) })

// Seven rows the rule visits and leaves as they are, three a batch.
let walk = async () => {
  let db = new Database(':memory:')
  let g = graph({ vocab, storage: storage(driver(db), vocab) })
  await g.apply(
    Array.from({ length: 7 }, (_, i) => ({
      entity: { eid: `w${i}` },
      was: { word: `w${i}` },
    })),
  )
  let seen: string[] = []
  let rule: Rule = {
    mark: 'yak/store/cursor/1',
    find: line`.was`,
    move: (row) => (seen.push(row.entity.eid), []),
  }
  let m: Moving = {
    read: (q, o) => g.read(q, { storageOrder: o?.stored, graves: o?.graves }),
    rows: (q) => g.rows(q),
    apply: (patch) => g.apply(patch),
    tx: (body) => body(),
    speaks: (comp) => !!vocab.comp(comp),
  }
  let stamp: Stamp | null = null
  let next = () => stamp = step(m, rule, stamp, 3, '2026-12-05T00:00:00Z')
  // Deleted, then its identity row erased. Trash holds a deleted identity
  // against an orphan repair's `$prune` until a person purges it, so the file
  // is written to directly.
  let erase = async (...eids: string[]) => {
    await g.apply(eids.map((eid) => ({ entity: { eid }, $delete: true })))
    for (let eid of eids) {
      for (let held of ['tombstone', '_yaks_trash']) {
        driver(db).query({
          t: 'delete',
          from: held,
          where: eq(col('entity'), sub(idOf(eid))),
        })
      }
      driver(db).query({ t: 'delete', from: 'entity', where: named(eid) })
    }
  }
  return { seen, next, erase, stamp: () => stamp }
}

test("a walk resumes past its cursor's page once the cursor is erased", async () => {
  let w = await walk()
  w.next()
  await w.erase('w2')
  w.next()
  equal(w.seen, ['w0', 'w1', 'w2', 'w3', 'w4', 'w5'])
  equal(w.stamp()?.done, undefined)
})

test('a walk whose whole page was erased starts over and finishes', async () => {
  let w = await walk()
  w.next()
  await w.erase('w0', 'w1', 'w2')
  w.next()
  w.next()
  equal(w.seen, ['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6'])
  equal(!!w.stamp()?.done, true)
})
