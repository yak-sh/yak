// What an aimed write reads (write-space.ts).
import { equal, test } from '@yaks/testing'
import { inWriteSpace } from './write-space.ts'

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
