// What a named entity costs a store in physical rows: every cell its write
// leaves in a table's or an index's leaf pages, as SQLite's page statistics
// count them. A Durable Object pays for each one against its write ceiling
// (@yaks/durable-object `WINDOWS`), so an app importing a person's archive of
// 15,000 named rows stalled at its hourly ceiling when a name cost a second
// entity beside the one it named (jeff/youtube-archive, 2026-12-05).
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { as, col, eq, fn, lit, select, table } from '@yaks/sql'
import { storage } from '@yaks/sqlite'
import { mem } from '@yaks/sqlite/testing'
import { aliasDoc } from './comp.ts'
import { aliases } from './plugin.ts'

let vocab = loadVocab([archetypeDoc, keyDoc, aliasDoc, {
  $defs: {
    video: {
      component: true,
      kind: true,
      properties: { title: { type: 'string' } },
    },
  },
}], [keyKeywords])

let cells = (d: ReturnType<typeof mem>) =>
  Number(
    d.query(select({
      cols: [as(fn('total', col('ncell')), 'n')],
      from: table('dbstat'),
      where: eq(col('pagetype'), lit('leaf')),
    }))[0].n,
  )

// The rows N entities add, each, once the store has written one of the kind.
let perEntity = async (named: boolean) => {
  let d = mem()
  let s = storage(d, vocab)
  s.install()
  let g = graph({
    storage: s,
    vocab,
    plugins: [archetypes(), keys(vocab), aliases()],
  })
  let row = (i: number) => ({
    entity: { eid: `$v${i}` },
    ...named ? { alias: { name: `takeout:video:${i}` } } : {},
    video: { title: `video ${i}` },
  })
  await g.apply([row(-1)])
  let before = cells(d), N = 100
  await g.apply(Array.from({ length: N }, (_, i) => row(i)))
  return (cells(d) - before) / N
}

let plain = await perEntity(false)
let named = await perEntity(true)

// One more for the name on the entity, and one for its entry in the partial
// index on alias.name (20e6754a6), which only named rows hold.
test('a named entity costs the rows of a plain one, and two more', () => {
  ok(plain <= 6, `a plain entity cost ${plain} rows`)
  equal(named - plain, 2)
})
