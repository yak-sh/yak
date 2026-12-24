import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { durable } from '../durable-object/testing.ts'
import { ACTIVITY_AGE } from './connected-activity.ts'
import { connectedOutbox } from './connected-outbox.ts'
import { type Delivery, sendWork } from './connected-work.ts'

let fixture = () => {
  let storage = durable()
  let at = Date.parse('2026-12-24T07:12:17Z')
  let status = 400
  let sent: unknown[] = []
  let alarms: number[] = []
  let faults: string[] = []
  let delivery: Delivery = {
    space: mint(),
    tunnel: mint(),
    service: mint(),
    work: {
      id: mint(),
      conversation: mint(),
      target: mint(),
      app: 'personal/recipes',
      agent: 'Claude',
      summary: 'Read a recipe',
      started: new Date(at).toISOString(),
      finished: new Date(at + 1).toISOString(),
    },
  }
  let fetch: typeof globalThis.fetch = (_, init) => {
    sent.push(JSON.parse(String(init?.body)))
    return Promise.resolve(new Response(null, { status }))
  }
  let open = () =>
    connectedOutbox(storage, {
      arm: (next) =>
        Promise.resolve(void alarms.push(next)),
    }, ({ work }, signal) =>
      sendWork(fetch, work, signal), () =>
      faults.push('failed'), () =>
      at)
  return {
    open,
    delivery,
    sent,
    alarms,
    faults,
    time: (ms: number) => at += ms,
    status: (s: number) => status = s,
  }
}

let retry = fixture()
test('a refused completion survives a Wire restart and retries the original observation', async () => {
  let { delivery, open, sent, alarms, faults, time, status } = retry
  await open().offer(delivery)
  equal(alarms, [Date.parse(delivery.work.started)])
  equal(faults, ['failed'])
  let reopened = open()
  equal(await reopened.work(), Date.parse(delivery.work.started) + 5_000)
  equal(sent, [delivery.work])
  status(204)
  time(5_000)
  equal(await reopened.work(), null)
  equal(await open().work(), null)
  equal(sent, [delivery.work, delivery.work])
})

let expiry = fixture()
test('a completion that expired or was erased is never sent from persisted state', async () => {
  let { open, delivery, sent, time, status } = expiry
  status(503)
  await open().offer(delivery)
  time(ACTIVITY_AGE)
  equal(await open().work(), null)
  await open().offer(delivery)
  equal(sent, [delivery.work])
  time(-ACTIVITY_AGE + 1)
  await open().offer(delivery)
  await open().erase()
  time(10_000)
  await open().offer({ ...delivery, work: { ...delivery.work, id: mint() } })
  equal(await open().work(), null)
  equal(sent, [delivery.work, delivery.work])
})

let closed = fixture()
test('an explicit authorization denial ends delivery without sending again', async () => {
  let { open, delivery, sent, time, status } = closed
  status(403)
  await open().offer(delivery)
  time(60_000)
  equal(await open().work(), null)
  equal(sent, [delivery.work])
})
