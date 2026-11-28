import { equal, test } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { confirmTags, fillPortrait, rankPeople, type TagStore } from './tags.ts'

test('confirmed faces are submitted in one batch and wait for recorded results', async () => {
  let writes: Bundle[][] = []
  let changed!: (rows: Bundle[]) => void
  let store: TagStore = {
    watch: () => ({
      value: [],
      subscribe: (fn) => {
        changed = fn
        return () => {}
      },
    }),
    query: () => Promise.resolve([]),
    apply: (rows) => {
      writes.push(rows)
      changed(
        rows.map((row) => ({
          entity: { eid: mint() },
          result: { call: row.entity.eid },
        })),
      )
    },
  }
  let person = mint()
  let tags = [mint(), mint()].map((face) => ({ face, person }))
  await confirmTags(store, tags)
  equal(writes.length, 1)
  equal(writes[0].map((row) => (row.call as { args: unknown }).args), tags)
})

test('portrait filling uses the best confirmed crop and preserves another writer’s portrait', async () => {
  let person = mint()
  let fills: Bundle[] = []
  let current: string | undefined
  let best = 'a'.repeat(64)
  let store: TagStore = {
    watch: () => {
      throw new Error('unused')
    },
    query: (line) =>
      Promise.resolve(
        line.includes('.identified')
          ? [{ entity: { eid: mint() }, portrait: { artifact: best } }]
          : [{ entity: { eid: person }, individual: { photo: current } }],
      ),
    apply: (rows) => {
      fills.push(...rows)
      current = best
    },
  }
  let where = { component: 'individual', property: 'photo' }
  await fillPortrait(store, person, where)
  await fillPortrait(store, person, where)
  equal(fills, [{
    entity: { eid: person },
    individual: { photo: best },
    $was: { individual: { photo: null } },
  }])
})

test('person suggestions rank first and duplicate matches keep one person', () => {
  let [a, b, c] = [mint(), mint(), mint()]
  let rows = [a, b, c].map((eid) => ({ entity: { eid } }))
  let suggestions = [c, c, b].map((person) => ({
    face: mint(),
    person,
    score: 1,
  }))
  equal(rankPeople(rows, suggestions).map((r) => r.entity.eid), [c, b, a])
})
