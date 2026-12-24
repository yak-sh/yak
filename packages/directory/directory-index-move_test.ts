import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { directoryIndexMove } from './directory-index-move.ts'
import { workRow } from '@yaks/platform/meter-graph'

let day = '2026-12-06'
let space = mint()
let legacy = {
  entity: { eid: space },
  space: { slug: 'eves-legacy-work' },
  directory_order: { kind: 'space' },
  trend: { people: { eve: { [day]: 0.25 }, ann: { [day]: 1 } } },
}
let indexed = [workRow(space, 'eve', { [day]: 0.5 })]

test("a space's legacy attribution joins each person's indexed work", () => {
  equal(directoryIndexMove.move(legacy, () => indexed), [
    { entity: { eid: space }, trend: { people: null } },
    workRow(space, 'eve', { [day]: 0.75 }),
    workRow(space, 'ann', { [day]: 1 }),
  ])
})

test('a moved space moves no more', () => {
  let moved = { ...legacy, trend: {} }
  equal(directoryIndexMove.move(moved, () => indexed), [])
})
