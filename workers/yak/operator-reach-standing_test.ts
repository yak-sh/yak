import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import type { Seat } from './directory.ts'
import type { Reach } from '@yaks/platform/directory-types'
import { readingReach } from './operator-reach.ts'

let home = { eid: 'home' } as Seat['space']
let away = { eid: 'away' } as Seat['space']

test('Operator billing can read home standing before grants arrive, from the same seat read as tool reach', async () => {
  let grants = Promise.withResolvers<Reach[]>()
  let reads = 0
  let { standing, reach } = readingReach(
    {
      seats: () => {
        reads++
        return Promise.resolve([{
          seat: 'seat',
          role: 'viewer',
          own: false,
          space: home,
        }])
      },
      reaches: () => grants.promise,
    },
    home,
    'person',
  )
  // Grants do not turn a viewer into a writer or change who pays. Let the
  // grant resolve only after home standing is known.
  assertEquals(await standing, { role: 'viewer', pa: false })
  grants.resolve([{ eid: 'grant', role: 'editor', space: away }])
  assertEquals(await reach, { role: 'viewer', pa: false, beyond: [] })
  assertEquals(reads, 1)
})

test('Operator reach keeps the greater role for a personal Operator', async () => {
  let grant: Reach = { eid: 'grant', role: 'editor', space: away }
  let { standing, reach } = readingReach(
    {
      seats: () =>
        Promise.resolve([
          { seat: 'own', role: 'owner', own: true, space: home },
          { seat: 'elsewhere', role: 'viewer', own: false, space: away },
        ]),
      reaches: () => Promise.resolve([grant]),
    },
    home,
    'person',
  )
  assertEquals(await standing, { role: 'owner', pa: true })
  assertEquals(await reach, { role: 'owner', pa: true, beyond: [grant] })
})

test('A failed grants read does not change home standing or provide tool reach', async () => {
  let grants = Promise.withResolvers<Reach[]>()
  let { standing, reach } = readingReach(
    {
      seats: () => Promise.resolve([]),
      reaches: () => grants.promise,
    },
    home,
    'visitor',
  )
  let failed = assertRejects(() => reach, Error, 'grants unavailable')
  grants.reject(new Error('grants unavailable'))
  assertEquals(await standing, { role: null, pa: false })
  await failed
})
