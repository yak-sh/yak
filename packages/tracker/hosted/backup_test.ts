// The monitor expects a receipt of every night, whether or not the copy ever
// ran, and hears a night that went badly at once.
import type { Bundle, Comp } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { type Receipt, receiptOf, receipts } from '../backup.ts'
import { bound } from '../remote.ts'
import { durable } from '../../durable-object/testing.ts'
import { type Backup, monitor, PROBES, received } from './monitor.ts'
import { platform } from './core.ts'
import { Tracker } from './object.ts'

let at = (time: string) => Date.parse(time)
let healthy = ((url: string) =>
  Promise.resolve(
    new Response(null, { status: PROBES.find((p) => p.url == url)!.status }),
  )) as typeof fetch

// A tracker that remembers what it filed, once an eid, over storage that
// outlives each pass as a Durable Object's does.
let watch = (epoch?: string) => {
  let filed = new Map<string, string>(), kept = new Map<string, unknown>()
  let backup: Backup = {
    epoch,
    storage: {
      get: <T>(key: string) => Promise.resolve(kept.get(key) as T | undefined),
      put: (key, value) =>
        Promise.resolve(void kept.set(key, structuredClone(value))),
    },
  }
  let tracker = {
    ingest: (rows: Bundle[]) => {
      let [row] = rows
      filed.set(
        row.entity.eid,
        `${(row.error as Comp).fault}: ${(row.exception as Comp).value}`,
      )
      return Promise.resolve()
    },
  }
  // What has been filed since it was last asked.
  let told = () => {
    let said = [...filed.values()]
    filed.clear()
    return said
  }
  return {
    told,
    pass: async (time: string) => {
      await monitor(
        tracker,
        undefined,
        healthy,
        at(time),
        undefined,
        backup,
      )
      return told()
    },
    post: (receipt: Receipt) =>
      received(tracker, backup, receipt, at('2027-01-05T03:00:00Z')),
  }
}

let complete = (night: string, expiresAt: string): Receipt => ({
  night,
  status: 'complete',
  expiresAt,
})
let missing = (night: string) =>
  `tracker|backup|missing: No backup receipt for the night of ${night}`

test('a copy that never started is reported once its night is overdue', async () => {
  let w = watch('2027-01-05')
  equal(await w.pass('2027-01-06T23:59:00Z'), [])
  equal(await w.pass('2027-01-07T00:00:00Z'), [missing('2027-01-05')])
  equal(await w.pass('2027-01-07T00:01:00Z'), [])
})

test('the nights passed while the tracker was down are each looked at', async () => {
  let w = watch('2027-01-05')
  await w.pass('2027-01-07T00:00:00Z')
  await w.post(complete('2027-01-07', '2027-01-30T00:00:00.000Z'))
  equal(await w.pass('2027-01-11T12:00:00Z'), [
    missing('2027-01-06'),
    missing('2027-01-08'),
    missing('2027-01-09'),
  ])
})

test('a night that failed or left things out is reported as it is posted', async () => {
  let w = watch('2027-01-05')
  let failed: Receipt = {
    night: '2027-01-05',
    status: 'failed',
    reason: 'the directory could not be copied',
  }
  await w.post(failed)
  await w.post(failed)
  await w.post({
    night: '2027-01-05',
    status: 'incomplete',
    expiresAt: '2027-01-09T00:00:00.000Z',
    missing: 2,
  })
  equal(w.told(), [
    'tracker|backup|failed: Backup of the night of 2027-01-05 failed: ' +
    'the directory could not be copied',
    'tracker|backup|incomplete: Backup of the night of 2027-01-05 ' +
    'incomplete, 2 missing',
  ])
  await w.post(complete('2027-01-05', '2027-01-09T00:00:00.000Z'))
  equal(w.told(), [])
})

test('the newest root is reported daily as its expiry nears', async () => {
  let w = watch('2027-01-05')
  await w.post(complete('2027-01-05', '2027-01-09T00:00:00.000Z'))
  // A later attempt that did worse takes no root away.
  await w.post({ night: '2027-01-05', status: 'failed' })
  w.told()
  equal(await w.pass('2027-01-06T23:00:00Z'), [])
  let near = 'tracker|backup|expiry: The newest restorable backup expires ' +
    'at 2027-01-09T00:00:00.000Z'
  equal((await w.pass('2027-01-07T01:00:00Z')).at(-1), near)
  equal(await w.pass('2027-01-07T02:00:00Z'), [])
  equal((await w.pass('2027-01-08T01:00:00Z')).at(-1), near)
})

test('nothing is reported until the epoch is set, nor of nights before it', async () => {
  let off = watch()
  await off.post({ night: '2027-01-05', status: 'failed' })
  equal(off.told(), [])
  equal(await off.pass('2027-02-01T00:00:00Z'), [])
  let later = watch('2027-01-06')
  await later.post({ night: '2027-01-05', status: 'failed' })
  equal(later.told(), [])
  equal(await later.pass('2027-01-07T00:00:00Z'), [])
})

test("each named copy's nights are expected from its first receipt, apart from the others", async () => {
  let w = watch('2027-01-05')
  await w.post({ copy: 'offsite', night: '2027-01-05', status: 'complete' })
  await w.post({ copy: 'graph', night: '2027-01-06', status: 'failed' })
  equal(w.told(), [])
  let lost = (copy: string, night: string) =>
    `tracker|backup|${copy}|missing: ` +
    `No ${copy} backup receipt for the night of ${night}`
  equal(await w.pass('2027-01-07T00:00:00Z'), [missing('2027-01-05')])
  await w.post(complete('2027-01-06', '2027-01-30T00:00:00.000Z'))
  equal(await w.pass('2027-01-08T00:00:00Z'), [lost('offsite', '2027-01-06')])
  equal(await w.pass('2027-01-08T00:01:00Z'), [])
  let off = watch()
  await off.post({ copy: 'offsite', night: '2027-01-05', status: 'complete' })
  equal(await off.pass('2027-01-08T00:00:00Z'), [lost('offsite', '2027-01-06')])
})

test('a receipt that says nothing usable is refused, naming why', () => {
  let now = at('2027-01-05T03:00:00Z')
  let said = (body: unknown) => receiptOf(body, now)
  equal(
    [
      said({ night: '2027-02-30', status: 'failed' }),
      said({ night: '2027-01-06', status: 'failed' }),
      said({ night: '2027-01-05', status: 'complete' }),
      said({ night: '2027-01-05', status: 'failed', store: 'x' }),
    ],
    [
      'night must be a UTC date, YYYY-MM-DD, that has begun',
      'night must be a UTC date, YYYY-MM-DD, that has begun',
      'a complete night says when its root expiresAt',
      'store is not a field here; it takes copy, night, status, expiresAt, ' +
      'missing, reason',
    ],
  )
})

// The client against the tracker's own door.
let secret = 'scratch'
let { sql, transactionSync, get, put, getAlarm, setAlarm } = durable()
let object = new Tracker({
  id: { name: platform },
  getWebSockets: () => [],
  acceptWebSocket: () => {},
  storage: { sql, transactionSync, get, put, getAlarm, setAlarm },
}, { TRACKER_SECRET: secret, BACKUP_EPOCH: '2026-01-05' })
let failure: Receipt = { night: '2026-01-05', status: 'failed' }
await object.open()

test('a posted failure is in the tracker before the client hears back', async () => {
  await receipts(bound(object, secret))(failure)
  await receipts(bound(object, secret))(failure)
  equal((await object.tracker!.graph.read('.error')).length, 1)
  await throws(
    () => receipts(bound(object, 'another secret'))(failure),
    'tracker refused the backup receipt (403)',
  )
})
