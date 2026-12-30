import { turns } from '@yaks/fp'
import { clock, equal, test } from '@yaks/testing'
import { type FenceActivity, fenceActivity, fenceWaits } from './fence.ts'

test("a fence wait measures each head and only the phases that overlap it, and a request's own", async () => {
  let time = clock()
  let take = turns<FenceActivity>(time)
  let first = fenceActivity('GET /person/ws', 'apply whereabouts', time.now)
  let one = take(first)
  await one.ready
  first.step('copy begin')
  await time.advance(100)

  let next = fenceActivity('alarm move', 'move app rows', time.now)
  let two = take(next)
  let waits = fenceWaits(time.now)
  let observer = waits.observe()
  let three = take(undefined, observer.behind)
  await time.advance(200)
  first.step('regional fence', 14)
  await time.advance(600)
  first.end()
  one.end()
  await time.advance(10)
  await two.ready
  next.step('copy begin')
  await time.advance(400)
  next.step('write', 15)
  await time.advance(20)
  next.end()
  two.end()
  await time.advance(10)
  await three.ready
  observer.end()
  let own = fenceActivity('POST /apply', 'apply app', time.now)
  waits.mine(own)
  own.step('copy begin')
  await time.advance(50)
  own.step('write', 16)
  own.end()
  three.end()

  equal(waits.total(), 1220)
  equal(waits.spent('copy begin'), 650)
  // The first left at 900, and each writer looks every 10 ms.
  equal(waits.free(), [{ from: 900, to: 910 }, { from: 1330, to: 1340 }])
  equal(waits.longest(), [
    {
      turn: first.turn,
      entry: first.entry,
      write: first.write,
      phase: 'regional fence',
      at: 300,
      revision: 14,
      ms: 600,
    },
    {
      turn: next.turn,
      entry: next.entry,
      write: next.write,
      phase: 'copy begin',
      at: 910,
      revision: undefined,
      ms: 400,
    },
    {
      turn: first.turn,
      entry: first.entry,
      write: first.write,
      phase: 'copy begin',
      at: 0,
      revision: undefined,
      ms: 200,
    },
    {
      turn: next.turn,
      entry: next.entry,
      write: next.write,
      phase: 'write',
      at: 1310,
      revision: 15,
      ms: 20,
    },
  ])
})

test('a fence wait names the abandoned holder after the queue passes it', async () => {
  let time = clock()
  let take = turns<FenceActivity>(time, 30, 50)
  let owner = fenceActivity('GET /person/ws', 'apply whereabouts', time.now)
  let first = take(owner)
  await first.ready
  owner.step('copy begin')
  let waits = fenceWaits(time.now)
  let observer = waits.observe()
  let waiter = take(undefined, observer.behind)
  await time.advance(50)
  await waiter.ready
  observer.end()
  waiter.end()
  equal(first.gone(), true)
  equal(waits.longest(), [{
    turn: owner.turn,
    entry: owner.entry,
    write: owner.write,
    phase: 'copy begin',
    at: 0,
    revision: undefined,
    ms: 50,
  }])
})
