// A person's seats in one space, or of one role, are read in proportion to
// those seats, never to every seat they hold, and every seat in proportion
// to those, never to the directory: a person's seats were 1,309 rows read
// for each sidebar and Friends line their page asked, and a burst of their
// sockets held the directory (bug 73244693).
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, type Row } from './directory.ts'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let ME = id(9, 0)

// `n` spaces, each owned by its own person, `seated` of them with a seat of
// ME's, and ME owning the first.
let directory = async (n: number, seated: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let dir = directoryRows({
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: () => Promise.resolve([]),
  })
  await g.apply(
    Array.from({ length: n }, (_, i) => [
      { entity: { eid: id(0, i) }, space: { slug: `s${i}`, store: `s${i}` } },
      {
        entity: { eid: id(1, i) },
        member: { space: id(0, i), person: id(2, i), role: 'owner' },
      },
      ...i < seated
        ? [{
          entity: { eid: id(3, i) },
          member: {
            space: id(0, i),
            person: ME,
            role: i == 0 ? 'owner' : 'editor',
          },
        }]
        : [],
    ]).flat(),
    { trusted: true },
  )
  driver.query({ t: 'analyze' })
  // The client keeps what it read, so each read is measured the first time.
  let cost = async <T>(read: () => Promise<T>) => {
    let before = steps()
    let got = await read()
    return { got, steps: steps() - before }
  }
  return { dir, cost }
}

let seen = (seats: { space: { slug: string }; role: string }[]) =>
  seats.map((s) => `${s.space.slug}:${s.role}`).sort()

test("a person's seat in one space is read by key", async () => {
  let few = await directory(50, 5), many = await directory(800, 400)
  let a = await few.cost(() => few.dir.seatedIn(ME, [id(0, 3)]))
  let b = await many.cost(() => many.dir.seatedIn(ME, [id(0, 3)]))
  ok(b.steps < a.steps * 2, `${a.steps} -> ${b.steps} steps`)
  for (let { dir } of [few, many]) {
    equal(
      seen(await dir.seatedIn(ME, [id(0, 3), id(0, 0)])),
      ['s0:owner', 's3:editor'],
    )
    equal(await dir.seatedIn(ME, [id(0, 450)]), [])
    equal(await dir.seatedIn(ME, [id(0, 3)], 'owner'), [])
  }
})

test("a person's seats of one role are read from those seats", async () => {
  let few = await directory(50, 5), many = await directory(800, 400)
  let a = await few.cost(() => few.dir.seated(ME, 'owner'))
  let b = await many.cost(() => many.dir.seated(ME, 'owner'))
  let all = await many.cost(() => many.dir.seated(ME))
  equal([seen(a.got), seen(b.got)], [['s0:owner'], ['s0:owner']])
  equal(all.got.length, 400)
  ok(b.steps * 5 < all.steps, `${b.steps} of ${all.steps} steps`)
})

test('every seat of a person is read in proportion to those seats', async () => {
  let small = await directory(50, 14), big = await directory(1600, 14)
  let a = await small.cost(() => small.dir.seated(ME))
  let b = await big.cost(() => big.dir.seated(ME))
  equal([a.got.length, b.got.length], [14, 14])
  ok(b.steps < a.steps * 1.5, `${a.steps} -> ${b.steps} steps`)
})
