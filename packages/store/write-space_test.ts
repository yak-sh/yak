// What an aimed write reads (write-space.ts).
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { aimedAt, exactIds, inWriteSpace } from './write-space.ts'

let at = (space: string, app: string) => ({
  space: { eid: space },
  app: { eid: app },
})

test('an aimed write reads every app of its own space and no other', () => {
  let home = at('jeff', 'reading-list'), lending = at('jeff', 'lending')
  let theirs = at('mom', 'reading-list')
  equal(inWriteSpace([home, theirs, lending], lending), {
    scope: [home, lending],
    one: lending,
  })
  equal(inWriteSpace([home], lending).scope, [home, lending])
})

test('an app is named on a line by its address, or by its slug alone', () => {
  let app = (space: string, app: string) => ({
    space: { slug: space },
    app: { slug: app },
  })
  let mine = app('jeff', 'notes'), theirs = app('mom', 'notes')
  equal(aimedAt([mine, theirs], 'mom/notes'), [theirs])
  equal(aimedAt([mine, theirs], 'notes'), [mine, theirs])
  equal(aimedAt([mine], 'mom/notes'), [])
})

test('only a line of minted eids is left to the aimed store to resolve', () => {
  let a = mint(), b = mint()
  equal(
    [
      `.entity.eid=${a},${b}`,
      '.entity.eid=recipe:soup',
      `.entity.eid=${a}&.doc`,
    ]
      .map(exactIds),
    [true, false, false],
  )
})
