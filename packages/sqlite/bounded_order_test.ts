// A page in an indexed order whose own value is bounded at the end the walk
// runs toward walks the bound, however many owners there are: the
// directory's apps used in the last hour, `.app.version>0&…&.used.at>=T
// &.order=-used.at&.limit=24`, read and sorted every app for 24 of them
// (bug 73244693).
import { graph } from '@yaks/graph'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { col, eq, lit } from '@yaks/sql'
import { whole } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([archetypeDoc, {
  $defs: {
    space: { component: true },
    trashed: { component: true },
    app: {
      component: true,
      properties: {
        space: { type: 'string', ref: 'space', index: true },
        version: { type: 'number' },
      },
    },
    used: {
      component: true,
      properties: { at: { type: 'string', index: true } },
    },
  },
}])

let RECENT = 40
let q = (asc = false) =>
  whole(
    `.app.version>0&!trashed&.app.space.space&!app.space.trashed` +
      (asc
        ? `&.used.at<=2026-11-02&.order=used.at`
        : `&.used.at>=2026-12-05&.order=-used.at`) +
      `&.limit=24`,
  )

// `apps` apps in a tenth as many spaces, the first RECENT used today and the
// rest a month ago, in a store whose entity ids run into the millions, as
// the directory's do: so the census reads its owners as few.
let directory = async (apps: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, { counts: 'eager' })
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  let spaces = apps / 10
  await g.apply(
    Array.from({ length: spaces }, (_, i) => ({
      entity: { eid: `s${i}` },
      space: {},
    })),
  )
  await g.apply(
    Array.from({ length: apps }, (_, i) => ({
      entity: { eid: `a${i}` },
      app: { space: `s${i % spaces}`, version: 1 },
      used: {
        at: i < RECENT
          ? `2026-12-05T10:${String(i).padStart(2, '0')}`
          : `2026-11-01T${String(i % 24).padStart(2, '0')}`,
      },
    })),
  )
  await g.apply([{ entity: { eid: 'far' }, space: {} }])
  driver.query({
    t: 'update',
    table: 'entity',
    set: { id: lit(5_000_000) },
    where: eq(col('eid'), lit('far')),
  })
  let cost = async (asc?: boolean) => {
    await g.read(q(asc))
    let before = steps()
    let rows = await g.read(q(asc))
    return { eids: rows.map((r) => r.entity.eid), steps: steps() - before }
  }
  return { desc: await cost(), asc: await cost(true) }
}

let few = await directory(400), many = await directory(4000)
let newest = Array.from({ length: 24 }, (_, i) => `a${RECENT - 1 - i}`)

test('a page bounded at the end of its walk answers the newest in the bound', () => {
  equal([few.desc.eids, many.desc.eids], [newest, newest])
  equal(many.asc.eids.length, 24)
})

test('a page bounded at the end of its walk reads the bound, not every owner', () => {
  ok(
    many.desc.steps < few.desc.steps * 1.5,
    `${few.desc.steps} then ${many.desc.steps} steps`,
  )
})
