// A saved row names the closed version holding its value, and never loses it.
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { restoreTrash } from '@yaks/graph/trash'
import { as, col, fn, type History, NOW, scan, select, table } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { mem } from './testing.ts'
import { storage } from './mod.ts'

let vocab = loadVocab([{
  $defs: {
    page: {
      component: true,
      properties: {
        title: { type: 'string' },
        bytes: { type: 'string', contentEncoding: 'base64' },
        about: { type: 'object' },
        parent: { type: 'string', ref: 'page', death: 'detach' },
      },
    },
    lease: {
      component: true,
      journal: false,
      properties: { holder: { type: 'string' } },
    },
    choice: {
      component: true,
      journal: false,
      trash: true,
      properties: { said: { type: 'string' } },
    },
  },
}])
let history: History = {
  clock: {
    t: 'insert',
    into: 'clock',
    cols: ['at'],
    rows: [[NOW]],
    returning: [col('id')],
  },
  tip: select({ cols: [as(fn('max', col('id')), 'id')], from: table('clock') }),
}
let long = 'A title long enough to be worth naming its version. '.repeat(3)
let value = {
  title: long,
  bytes: new Uint8Array([0, 255, 3]),
  about: { b: 1, a: [2, null] },
  parent: 'top',
}
let make = async () => {
  let d = mem()
  d.query({
    t: 'create table',
    name: 'clock',
    cols: [{ name: 'id', type: 'integer', pk: true }, {
      name: 'at',
      type: 'text',
    }],
  })
  let s = storage(d, vocab, { history })
  s.install()
  let g = graph({ storage: s, vocab })
  await g.apply([
    { entity: { eid: 'top' }, page: { title: 'Top' } },
    {
      entity: { eid: 'a' },
      page: value,
      lease: { holder: 'worker' },
      choice: { said: 'mine' },
    },
  ])
  let bodies = () =>
    scan(d, '_yaks_trash', undefined, ['body']).map((r) => String(r.body))
  return { d, s, g, bodies }
}
let page = async (g: { get: (e: string[]) => unknown }) =>
  (await g.get(['a']) as Bundle[])[0].page

for (
  let [name, write] of [
    ['a cleared property', { entity: { eid: 'a' }, page: { title: null } }],
    ['a removed component', { entity: { eid: 'a' }, page: null }],
    ['a deleted entity', { entity: { eid: 'a' }, $delete: true }],
  ] as [string, Bundle][]
) {
  let { s, g, bodies } = await make()
  await g.apply([write])
  let raw = bodies()
  let [entry] = s.trash(['a'])
  await restoreTrash(g, entry)
  let back = await page(g)
  s.purgeHistory(['a'])
  let [after] = s.trash(['a'])
  test(`${name} is saved as its closed version, and restores exactly`, () => {
    ok(raw.length == 1 && raw[0].includes('"$versions"'))
    ok(!raw[0].includes(long))
    equal(entry.bundles[0].page, value)
    equal(back, value)
  })
  test(`${name} survives a purge of its versions`, () => {
    equal(after.bundles[0].page, value)
  })
}

let two = await make()
await two.g.apply([{ entity: { eid: 'a' }, page: null }])
let [purged] = two.s.trash(['a'])
two.s.purgeTrash(purged.id)
test('purging trash leaves the version', () => {
  equal(two.s.trash(['a']), [])
  ok(
    two.s.statements.versions!.of({ eids: ['a'], comps: ['page'] })
      .some((v) => v.value.title == long),
  )
})

let once = await make()
await once.s.tx((tx) => {
  tx.patch([{ entity: { eid: 'a' }, page: { title: `${long}Again` } }])
  tx.patch([{ entity: { eid: 'a' }, page: null }])
})
let [kept] = once.s.trash(['a'])
test('a value no version holds stays in the saved row', () => {
  equal(kept.bundles[0].page, { ...value, title: `${long}Again` })
})

let book = await make()
await book.g.apply([{ entity: { eid: 'a' }, lease: { holder: null } }])
await book.g.apply([{ entity: { eid: 'a' }, lease: null }])
let none = book.bodies()
await book.g.apply([{ entity: { eid: 'a' }, choice: null }])
let [chosen] = book.s.trash(['a'])
test('clearing bookkeeping keeps no copy, unless its vocabulary says so', () => {
  equal(none, [])
  equal(chosen.bundles[0].choice, { said: 'mine' })
})
