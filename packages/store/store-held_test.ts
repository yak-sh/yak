import { type Resolvers, resolvers } from '@yaks/fp'
import { clock, equal, test } from '@yaks/testing'
import { confirmations } from './store-held.ts'

let confirming = () => {
  let time = clock(), asked: Resolvers<void>[] = []
  let confirms = confirmations({
    now: time.now,
    doing: () => undefined,
    sync: () => {
      let one = resolvers<void>()
      asked.push(one)
      return one.promise
    },
  })
  return { time, asked, confirms, from: time.now() }
}

test('a confirmation nobody came back for is closed by a later one', async () => {
  let { time, asked, confirms, from } = confirming()
  // Its request was canceled: this one never lands.
  void confirms.durable()
  await time.advance(100)
  let later = confirms.durable()
  await time.advance(100)
  equal(confirms.syncing(), true)
  asked[1].resolve()
  await later
  await time.advance(1000)
  equal(confirms.syncing(), false)
  equal(confirms.unsynced(), 1000)
  equal(confirms.syncedIn(from, time.now()), 200)
})

test('an earlier confirmation landing leaves a later one open', async () => {
  let { time, asked, confirms, from } = confirming()
  let first = confirms.durable()
  await time.advance(100)
  let second = confirms.durable()
  asked[0].resolve()
  await first
  equal(confirms.syncing(), true)
  await time.advance(100)
  asked[1].resolve()
  await second
  await time.advance(100)
  equal(confirms.syncing(), false)
  equal(confirms.syncedIn(from, time.now()), 200)
})
