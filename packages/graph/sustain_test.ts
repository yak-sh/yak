// A `sustains` reference keeps its target alive: the last one gone deletes the
// target, and one written to a deleted target brings it back.
import { equal, ok } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { graph } from './graph.ts'
import { mint } from './mint.ts'
import { graphTests } from './testing.ts'
import type { Bundle, Options } from './mod.ts'

let text = { type: 'string' } as const
let vocab = loadVocab([{
  $defs: {
    created: {
      component: true,
      properties: { at: { type: 'string', stamped: true } },
    },
    home: {
      component: true,
      properties: {
        street: text,
        // A home sustains the town it stands in.
        town: { ...text, ref: 'entity', death: 'detach', sustains: true },
      },
    },
    town: { component: true, properties: { name: text } },
    person: {
      component: true,
      properties: {
        name: text,
        home: { ...text, ref: 'entity', death: 'detach', sustains: true },
      },
    },
    note: {
      component: true,
      properties: {
        about: { ...text, ref: 'entity', death: 'cascade' },
        by: { ...text, ref: 'entity', death: 'cascade' },
      },
    },
  },
}])

// Only an eid can name a deleted entity, so each has a real one.
let id = Object.fromEntries(
  ['town', 'elm', 'oak', 'n1', 'n2', 'ann', 'bo', 'cy', 'dee', 'cat', 'new']
    .map((name) => [name, mint()]),
)
let lives = (eid: string, home: string | null): Bundle => ({
  entity: { eid },
  person: { home },
})

await graphTests(async ({ test, store }) => {
  let seeded = async (over: Partial<Options> = {}) => {
    let g = graph({ vocab, storage: await store(vocab), ...over })
    await g.apply([
      { entity: { eid: id.town }, town: { name: 'Elmton' } },
      { entity: { eid: id.elm }, home: { street: '12 Elm St', town: id.town } },
      { entity: { eid: id.oak }, home: { street: '9 Oak St' } },
      { entity: { eid: id.n1 }, note: { about: id.elm } },
      lives(id.ann, id.elm),
      lives(id.bo, id.oak),
    ])
    return g
  }
  let there = async (g: Awaited<ReturnType<typeof seeded>>, eid: string) => {
    let [b] = await g.get([eid])
    return !!b && !b.tombstone
  }

  let moved = await seeded()
  test('a move that empties a home deletes it, and what it alone sustained', async () => {
    let out = await moved.apply([lives(id.ann, id.oak)])
    for (let eid of [id.elm, id.town, id.n1]) {
      ok(out.find((b) => b.entity.eid == eid)?.tombstone)
      equal(await there(moved, eid), false)
    }
    equal(await there(moved, id.oak), true)
  })

  let left = await seeded()
  test('deleting the last resident deletes the home', async () => {
    await left.apply([{ entity: { eid: id.ann }, $delete: true }])
    equal(await there(left, id.elm), false)
  })

  let cleared = await seeded()
  test('clearing the reference and removing its component both let go', async () => {
    await cleared.apply([lives(id.ann, null)])
    equal(await there(cleared, id.elm), false)
    await cleared.apply([{ entity: { eid: id.bo }, person: null }])
    equal(await there(cleared, id.oak), false)
  })

  let shared = await seeded()
  await shared.apply([lives(id.cy, id.elm)])
  test('a home somebody still lives in stays', async () => {
    await shared.apply([lives(id.ann, null)])
    equal(await there(shared, id.elm), true)
    await shared.apply([lives(id.dee, id.elm), lives(id.cy, null)])
    equal(await there(shared, id.elm), true)
  })

  let swapped = await seeded()
  test('two homes trading residents in one batch both stay', async () => {
    let out = await swapped.apply([lives(id.ann, id.oak), lives(id.bo, id.elm)])
    equal(out.filter((b) => b.tombstone), [])
    equal(await there(swapped, id.elm), true)
    equal(await there(swapped, id.oak), true)
  })

  let fresh = await seeded()
  test('a home nobody has lived in yet is left alone', async () => {
    await fresh.apply([{ entity: { eid: id.new }, home: { street: '1' } }])
    await fresh.apply([{ entity: { eid: id.new }, home: { street: '2' } }])
    equal(await there(fresh, id.new), true)
  })

  let back = await seeded()
  let [before] = await back.get([id.elm])
  await back.apply([lives(id.ann, id.oak)])
  test('a resident linked to a deleted home brings it back as it was', async () => {
    let out = await back.apply([lives(id.cy, id.elm)])
    equal(
      out.find((b) => b.entity.eid == id.elm)?.home,
      { street: '12 Elm St', town: id.town },
    )
    let [elm, town, n1, cy] = await back.get([id.elm, id.town, id.n1, id.cy])
    equal(elm.home, before.home)
    equal(elm.created, before.created)
    equal(elm.entity.num, before.entity.num)
    equal(town.town, { name: 'Elmton' })
    equal(n1.note, { about: id.elm })
    equal(cy.person, { home: id.elm })
  })

  let half = await seeded()
  await half.apply([
    { entity: { eid: id.cat }, person: { name: 'Cat' } },
    { entity: { eid: id.n2 }, note: { about: id.elm, by: id.cat } },
  ])
  await half.apply([lives(id.ann, id.oak), {
    entity: { eid: id.cat },
    $delete: true,
  }])
  // A clear in the same millisecond as the deletion can sort before it.
  let base = await store(vocab)
  let tied = await seeded({
    storage: {
      ...base,
      trash: async (eids, page) =>
        [
          {
            id: 'clear',
            at: '9999-01-01T00:00:00.000Z',
            bundles: [{
              entity: { eid: id.elm },
              $partial: true,
              home: { street: 'Part' },
            }],
          },
          ...await base.trash!(eids, page),
        ].slice(0, page?.limit ?? 20),
    },
  })
  await tied.apply([lives(id.ann, id.oak)])
  test('a deleted home comes back from its deletion, never a partial copy', async () => {
    await tied.apply([lives(id.ann, id.elm)])
    let [home] = await tied.get([id.elm])
    equal(home.home, { street: '12 Elm St', town: id.town })
  })

  test('what else it was about being gone, a note stays gone', async () => {
    await half.apply([lives(id.ann, id.elm)])
    equal(await there(half, id.n1), true)
    equal(await there(half, id.n2), false)
  })

  let both = await seeded()
  test('a home the batch itself deletes stays deleted', async () => {
    await both.apply([lives(id.cy, id.elm), {
      entity: { eid: id.elm },
      $delete: true,
    }])
    equal(await there(both, id.elm), false)
  })

  let checked = await seeded()
  test('a check says what would go and deletes nothing', async () => {
    let out = await checked.apply([lives(id.ann, id.oak)], { check: true })
    ok(out.find((b) => b.entity.eid == id.elm)?.tombstone)
    equal(await there(checked, id.elm), true)
  })

  let part = await seeded({ partial: true })
  test('a graph holding part of its server leaves it to the server', async () => {
    await part.apply([lives(id.ann, id.oak)])
    equal(await there(part, id.elm), true)
  })
})
