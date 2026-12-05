import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { by, col, fn, insert, lit, scan } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { mem, seedIdentities, shop, spy, unit } from './testing.ts'
import { backfill, get, storage } from './mod.ts'
import { get as census } from './fixtures/census.ts'
import { POPULATION } from './population.ts'

let vocab = loadVocab([...shop.docs, archetypeDoc, {
  $defs: {
    marker: {
      component: true,
      type: 'object',
    },
    sample: {
      component: true,
      type: 'object',
      properties: { present: { type: 'string' } },
    },
  },
}])

test('archetype gather golden: nulls, tags, refs, derived, stubs, graves, order and duplicates', () => {
  let driver = mem()
  let s = storage(driver, vocab)
  s.install()
  let g = graph({ storage: s, vocab, plugins: [archetypes()] })
  seedIdentities(g, 'stub')
  g.apply([
    { entity: { eid: 'a' }, doc: {}, marker: {}, sample: { present: 'real' } },
    { entity: { eid: 'b' }, product: { maker: 'a', price: 4 } },
    { entity: { eid: 'c' }, product: { maker: 'stub' } },
    { entity: { eid: 'd' }, product: { maker: 'a', price: 1 } },
    { entity: { eid: 'e' }, product: { price: 2 } },
    { entity: { eid: 'dead' }, doc: { title: 'gone' } },
  ])
  g.apply([{ entity: { eid: 'dead' }, $delete: true }])
  let ids = ['b', 'a', 'missing', 'stub', 'c', 'd', 'e', 'a', 'dead']
  let opts = {
    derived: {
      'doc.title': {
        tag: 'text' as const,
        expr: () => fn('coalesce', col('title', 'doc'), lit('derived')),
      },
    },
  }
  assertEquals(get(driver, vocab, ids), census(driver, vocab, ids))
  assertEquals(get(driver, vocab, ids, opts), census(driver, vocab, ids, opts))
  assertEquals(get(driver, vocab, []), [])
  assertEquals(get(driver, vocab, ['a'])[0].doc, {})
  assertEquals(get(driver, vocab, ['a'])[0].marker, {})
  assertEquals(get(driver, vocab, ['a'])[0].sample, { present: 'real' })
  assert(get(driver, vocab, ['stub'])[0].entity.archetype)
})

test('archetype gather golden: wide sparse sets, chunks and a smaller reader vocabulary', () => {
  let driver = mem()
  let wide = loadVocab([...vocab.docs, {
    $defs: Object.fromEntries(Array.from({ length: 405 }, (_, i) => [
      `facet${i}`,
      {
        component: true,
        type: 'object',
        properties: { value: { type: 'string' } },
      },
    ])),
  }])
  let s = storage(driver, wide)
  s.install()
  s.raise(['facet404', 'doc'])
  let ids = Array.from({ length: 4101 }, (_, i) => `owner-${i + 1}`)
  driver.query(
    insert('entity', ...ids.map((eid, i) => ({ eid, num: 101 + i }))),
  )
  let idOf = (eid: string) =>
    Number(scan(driver, 'entity', by({ eid }), ['id'])[0].id)
  driver.query(
    insert('facet404', { entity: idOf('owner-4101'), value: 'last chunk' }),
  )
  driver.query(insert('doc', { entity: idOf('owner-1'), title: 'first' }))
  // Physical table sets, not the smaller reader's vocabulary, determine shape.
  backfill(driver)
  ids.push('missing', ids[0])
  assertEquals(get(driver, wide, ids), census(driver, wide, ids))
  assertEquals(get(driver, vocab, ids), census(driver, vocab, ids))
  let g = graph({ storage: s, vocab: wide, plugins: [archetypes()] })
  g.apply([{ entity: { eid: ids[0] }, facet0: {} }])
  assertEquals(get(driver, wide, ids), census(driver, wide, ids))
  g.apply([{ entity: { eid: ids[0] }, facet0: null }])
  assertEquals(get(driver, wide, ids), census(driver, wide, ids))
})

test('classified gathers select only present tables and only their owners', () => {
  let asked: { sql: string; params: unknown[] }[] = []
  let driver = spy(
    mem(),
    (sql, params) => void (unit(sql) || asked.push({ sql, params })),
  )
  let s = storage(driver, vocab)
  s.install()
  s.raise()
  let g = graph({ storage: s, vocab, plugins: [archetypes()] })
  g.apply([
    { entity: { eid: 'a' }, doc: {} },
    { entity: { eid: 'b' }, doc: {}, marker: {} },
    { entity: { eid: 'c' }, marker: {} },
  ])
  asked = []
  get(driver, vocab, ['a', 'b', 'c'])
  // spine + created + doc + marker; no census, and no descriptor this
  // connection wrote
  assertEquals(asked.length, 4)
  assert(!asked.some((s) => /union all|from "product"/.test(s.sql)))
  // What the graph wrote is held; a store bound afresh reads it.
  asked = []
  s.tx((tx) => tx.get(['a']))
  assertEquals(asked.length, 0)
  let cold = storage(driver, vocab)
  cold.install()
  asked = []
  cold.tx((tx) => tx.get(['a'], ['marker']))
  assertEquals(asked.length, 1) // known missing; no projection probe
  asked = []
  cold.tx((tx) => tx.get(['a']))
  assertEquals(asked.length, 1, JSON.stringify(asked)) // fresh spine, descriptor and facets together
  asked = []
  s.rows('.doc.title=hello')
  assertEquals(asked.length, 1) // value-only queries do not load the catalog
  asked = []
  s.rows('.doc .marker')
  // Mandatory presence drives its component, without catalog discovery: the
  // census looks whether the file counts populations, to drive the rarest,
  // and, as this one does not, looks at 64 rows of each.
  assertEquals(asked.map((q) => q.sql.split(' ')[0]), [
    'pragma',
    'select',
    'select',
    'select',
  ])
  assert(asked[0].sql.includes(POPULATION), asked[0].sql)
  assert(asked[1].sql.endsWith('from "doc" limit 1 offset 64'), asked[1].sql)
  assert(asked[2].sql.endsWith('from "marker" limit 1 offset 64'), asked[2].sql)
  assert(asked[3].sql.includes('from "doc"'), asked[3].sql)
  assert(asked[3].sql.includes('"marker"'), asked[3].sql)
  asked = []
  s.rows('.doc .marker')
  assertEquals(asked.length, 1) // asked again, the answer is kept
  asked = []
  s.rows('.doc .marker')
  assertEquals(asked.length, 0) // the answer is held
  s.rows('.marker .doc')
  assertEquals(asked.length, 1) // no catalog SQL until the connection mutates
  assert(!asked.some((q) => q.sql.startsWith('select "entity", "tables" from')))
})

test('a whole read names the archetype of a descriptor minted after a rollback', () => {
  let driver = mem(), s = storage(driver, vocab)
  s.install()
  let g = graph({ storage: s, vocab, plugins: [archetypes()] })
  g.apply([{ entity: { eid: 'a' }, doc: {} }])
  assertEquals(get(driver, vocab, ['a']), census(driver, vocab, ['a']))
  // A descriptor read inside a transaction that rolls back, whose id the next
  // descriptor minted takes.
  try {
    s.tx(() => {
      g.apply([{ entity: { eid: 'b' }, marker: {} }])
      assertEquals(get(driver, vocab, ['b']), census(driver, vocab, ['b']))
      throw new Error('undone')
    })
  } catch (e) {
    if (!(e instanceof Error) || e.message != 'undone') throw e
  }
  g.apply([{ entity: { eid: 'c' }, sample: { present: 'later' } }])
  let ids = ['a', 'b', 'c']
  assertEquals(get(driver, vocab, ids), census(driver, vocab, ids))
})
