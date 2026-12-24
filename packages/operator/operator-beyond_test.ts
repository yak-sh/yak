import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { PLATFORM_SPACE } from '@yaks/platform/names'
import type { Seat } from '@yaks/directory/directory'
import type { Reach } from '@yaks/platform/directory-types'
import { readingReach } from './operator-beyond.ts'

let home = { eid: 'home' } as Seat['space']
let away = { eid: 'away' } as Seat['space']
let yak = { eid: 'yak', store: PLATFORM_SPACE } as Seat['space']

test('Operator billing can read home standing before grants arrive, from the same seat read as tool reach', async () => {
  let grants = Promise.withResolvers<Reach[]>()
  let reads = 0
  let { standing, reach } = readingReach(
    {
      seated: () => {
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
      seated: () =>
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
      seated: () => Promise.resolve([]),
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

test('An owner of the platform space is its owner to its Operator, which is nobody’s PA, and no PA elsewhere reaches it', async () => {
  let dir = {
    seated: () =>
      Promise.resolve([
        { seat: 'platform', role: 'owner' as const, own: true, space: yak },
        { seat: 'own', role: 'owner' as const, own: true, space: home },
      ]),
    reaches: () => Promise.resolve([]),
  }
  assertEquals(await readingReach(dir, yak, 'person').reach, {
    role: 'owner',
    pa: false,
    beyond: [],
  })
  assertEquals(await readingReach(dir, home, 'person').reach, {
    role: 'owner',
    pa: true,
    beyond: [],
  })
})
