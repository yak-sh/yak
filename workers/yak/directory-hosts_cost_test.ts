// A space's domains are counted on every page of its dashboard, so reading them
// costs what the space holds, however many the platform does.
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, walkTo } from './directory.ts'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`

// `n` spaces of one app, each with a domain naming it, one naming no space
// that serves it, one naming no space that serves its app, and one in the
// trash. The first space's app is also served by a domain the second holds.
let platform = async (n: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let host = (kind: number, i: number, name: string, to: object) => ({
    entity: { eid: id(kind, i) },
    hostname: { name: `${name}${i}.example.com`, stage: 'active', ...to },
  })
  await g.apply(
    Array.from({ length: n }, (_, i) => [
      { entity: { eid: id(0, i) }, space: { slug: `s${i}`, store: `s${i}` } },
      {
        entity: { eid: id(1, i) },
        app: { space: id(0, i), slug: 'app', store: `s${i}/app` },
      },
      host(2, i, 'held', { space: id(0, i) }),
      host(3, i, 'front', { serves: id(0, i) }),
      host(4, i, 'app', { serves: id(1, i) }),
      {
        ...host(5, i, 'binned', { space: id(0, i), serves: id(1, i) }),
        trashed: { at: '2026-12-22T00:00:00Z' },
      },
    ]).flat().concat([
      host(6, 0, 'other', { space: id(0, 1), serves: id(1, 0) }),
    ]),
    { trusted: true },
  )
  driver.query({ t: 'analyze' })
  let dir = directoryRows({
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    apply: () => Promise.resolve([]),
  })
  return async (space: Parameters<typeof dir.hosts>[0]) => {
    let before = steps()
    let got = await dir.hosts(space)
    return {
      steps: steps() - before,
      names: got.map((h) => (h.trashed ? '-' : '') + h.name).sort(),
    }
  }
}

test("a space's domains cost the space, not the platform", async () => {
  let few = await platform(20), many = await platform(400)
  for (let space of [{ eid: id(0, 0) }, walkTo('s0', id(0, 0))]) {
    let a = await few(space), b = await many(space)
    let mine = [
      '-binned0.example.com',
      'app0.example.com',
      'front0.example.com',
      'held0.example.com',
    ]
    equal([a.names, b.names], [mine, mine])
    ok(b.steps < a.steps * 2, `${a.steps} -> ${b.steps} steps`)
  }
})
