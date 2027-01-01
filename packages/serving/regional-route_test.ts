import { clock, test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  RegionalAuthority,
  type RegionalDoor,
  type RegionalJournal,
  regionalLook,
} from './regional-route.ts'
import { REGIONAL_LEASE_MS } from '@yaks/durable-object/regional-serving-copy'

test('an empty regional copy may be filled but an unreachable copy is left alone', async () => {
  let time = clock()
  assertEquals(await regionalLook(() => Promise.resolve(null), time), {
    reachable: true,
    answer: null,
  })
  let waiting = regionalLook(() => new Promise(() => {}), time)
  await time.advance(50)
  assertEquals(await waiting, { reachable: false, answer: null })
})

test('the authority drains outstanding grants after restart before committing a privacy change', async () => {
  let time = clock()
  let journal: RegionalJournal | undefined
  let revision = 1
  let down = false
  let door: RegionalDoor = {
    regionalRead: () => Promise.resolve(null),
    regionalPublish: (lease) => {
      assertEquals(journal?.until.oc, lease.until)
      return Promise.resolve(true)
    },
    regionalInvalidate: () =>
      down
        ? Promise.reject(new Error('region unavailable'))
        : Promise.resolve(),
  }
  let make = () =>
    new RegionalAuthority({
      read: () => journal,
      write: (next) => journal = next,
      committed: () => revision,
      door: () => door,
      clock: time,
    })
  assertEquals(await make().publish('oc', 1, 'page', 'public'), true)
  let until = journal!.until.oc
  let restarted = make()
  down = true
  let release = restarted.hold()
  let changed = restarted.fence().then(() => {
    revision = 2
    release()
  })
  assertEquals(await restarted.publish('oc', 1, 'page', 'public'), false)
  await time.advance(REGIONAL_LEASE_MS - 1)
  assertEquals([revision, journal?.until.oc], [1, until])
  await time.advance(1)
  await changed
  assertEquals(journal, { epoch: 1, until: {} })
  assertEquals(await restarted.publish('oc', 1, 'page', 'old'), false)
})

test('writes that fence at once share one round of invalidations', async () => {
  let journal: RegionalJournal | undefined
  let sent: number[] = []
  let door: RegionalDoor = {
    regionalRead: () => Promise.resolve(null),
    regionalPublish: () => Promise.resolve(true),
    regionalInvalidate: (epoch) => (sent.push(epoch), Promise.resolve()),
  }
  let authority = new RegionalAuthority({
    read: () => journal,
    write: (next) => journal = next,
    committed: () => 1,
    door: () => door,
  })
  await authority.publish('oc', 1, 'page', 'public')
  let holds = [authority.hold(), authority.hold()]
  await Promise.all([authority.fence(), authority.fence()])
  holds.forEach((release) => release())
  assertEquals([sent, journal], [[1], { epoch: 1, until: {} }])
})

test('an unconfirmed regional invalidation reports how much lease time the call had', async () => {
  let time = clock(1000)
  let journal: RegionalJournal | undefined
  let failures: unknown[] = []
  let authority = new RegionalAuthority({
    read: () => journal,
    write: (next) => journal = next,
    committed: () => 1,
    door: () => ({
      regionalRead: () => Promise.resolve(null),
      regionalPublish: () => Promise.resolve(true),
      regionalInvalidate: () => new Promise<void>(() => {}),
    }),
    clock: time,
    failed: (error, region, timeout) =>
      failures.push([(error as Error).message, region, timeout]),
  })
  await authority.publish('apac', 1, 'page', 'public')
  let until = journal!.until.apac!
  await time.advance(REGIONAL_LEASE_MS - 10)
  let release = authority.hold()
  let fence = authority.fence()
  await time.advance(9)
  assertEquals(failures, [])
  assertEquals(journal, { epoch: 1, until: { apac: until } })
  await time.advance(1)
  await fence
  release()
  assertEquals(failures, [[
    'Regional route lease expired before invalidation was confirmed',
    'apac',
    { epoch: 1, calledAt: until - 10, until },
  ]])
  assertEquals(journal, { epoch: 1, until: {} })
})
