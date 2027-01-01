// A path through a reverse hop beside an absence starts at the children its
// equality names, not at every owner of the absence's shape: a person's live
// apps are read from their seats however many apps other people have (bug
// 9e9b3e3e).
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { type Bundle, graph, mint } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let ref = { type: 'string', ref: 'entity' }
let text = { type: 'string' }
let vocab = loadVocab([archetypeDoc, {
  $defs: {
    entity: { component: true, properties: { num: { type: 'number' } } },
    person: { component: true, type: 'object' },
    trashed: { component: true, type: 'object' },
    space: { component: true, properties: { slug: text } },
    app: { component: true, properties: { space: ref, slug: text } },
    member: {
      component: true,
      properties: { space: ref, person: ref, role: text },
    },
  },
}])

// One person's space with a live app and a trashed one, among `others` each
// with a space and a live app of their own.
let directory = async (others: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, { number: true, counts: 'eager' })
  store.install()
  let g = graph({ vocab, storage: store, plugins: [archetypes()] })
  let home = (slug: string) => {
    let [person, space, seat, app] = Array.from({ length: 4 }, mint)
    let rows: Bundle[] = [
      { entity: { eid: person }, person: {} },
      { entity: { eid: space }, space: { slug } },
      { entity: { eid: seat }, member: { space, person, role: 'owner' } },
      { entity: { eid: app }, app: { space, slug } },
    ]
    return { person, space, seat, app, rows }
  }
  let mine = home('mine')
  await g.apply([
    ...mine.rows,
    { entity: { eid: mint() }, app: { space: mine.space }, trashed: {} },
    ...Array.from({ length: others }, (_, i) => home(`s${i}`).rows).flat(),
  ], { trusted: true })
  let read = (q: string) => {
    store.rows(q)
    let before = steps()
    let eids = store.rows(q).map((r) => r.eid).sort()
    return { eids, steps: steps() - before }
  }
  return { ...mine, read }
}

let few = await directory(20), many = await directory(500)
let seats = (d: typeof few) =>
  `.app.space.members_space.member.person=${d.person}`
let cases: [string, (d: typeof few) => string, (d: typeof few) => string[]][] =
  [
    ['present', (d) => `.app&${seats(d)}&!trashed`, (d) => [d.app]],
    [
      'addressed',
      (d) => `.app&(${seats(d)})&.app.slug&!trashed`,
      (d) => [d.app],
    ],
    [
      'beside its seats',
      (d) =>
        `(.member.person=${d.person})|(.app&(${seats(d)})&.app.slug&!trashed)`,
      (d) => [d.seat, d.app],
    ],
    [
      'by role',
      (d) =>
        `.app&.app.space.members_space.member.role=owner&${seats(d)}&!trashed`,
      (d) => [d.app],
    ],
  ]

for (let [name, q, want] of cases) {
  test(`live apps in a person's spaces cost their seats as apps grow: ${name}`, () => {
    let a = few.read(q(few)), b = many.read(q(many))
    equal(a.eids, want(few).sort())
    equal(b.eids, want(many).sort())
    ok(b.steps < a.steps + 100, `${a.steps} -> ${b.steps} steps`)
  })
}
