// A tracker past the rows it may read or write stops until its window ends
// (@yaks/durable-object `bounded`). A report sent to it meanwhile comes back
// on the queue once the window ends and is taken then; a stop is told as no
// bug and spends no delivery; its alarm and doors wait the window out. Each
// object is a Tracker over in-memory storage whose rows a case spends on its
// own clock, reached by the Worker through stubs that hand its failures over
// as a Durable Object's RPC does (`crossed`).
import { equal, ok, test } from '@yaks/testing'
import {
  bounded,
  SCAN,
  type Window,
  WINDOWS,
} from '@yaks/durable-object/ceiling'
import type { Bundle } from '@yaks/graph'
import { capture } from '../report.ts'
import { type Clock, system } from '@yaks/fp'
import { crossed, durable } from '../../durable-object/testing.ts'
import { DRAIN, INTAKE, type State, Tracker } from './object.ts'
import { type Stub, worker } from './worker.ts'
import type { Message } from './queue.ts'
import { platform } from './core.ts'
import { sign } from './auth.ts'
import { canary as deployCanary } from './canary.ts'

let MINUTE = 60_000
let SECRET = 'scratch'
let HASH = 'c'.repeat(64)
let instant: Clock = {
  ...system,
  after: (_ms, go) => (queueMicrotask(go), () => {}),
}

// A failure as the object's stub hands it to the Worker.
let across = <T>(work: () => Promise<T>) =>
  work().catch((e) => {
    throw e instanceof Error ? crossed(e) : e
  })

// The platform tracker, stopping past a thousand rows written in a minute,
// the Worker in front of it, and what each put on the queue. A space's
// tracker named `down` fails every intake.
let held = async (
  windows: Window[] = [{ ms: MINUTE, read: 1e9, written: 1_000 }],
  now = 0,
) => {
  let at = { t: now }
  let queued: { body: Bundle[]; delaySeconds?: number }[] = []
  let ERRORS = {
    send: (body: Bundle[], options?: { delaySeconds?: number }) =>
      Promise.resolve(void queued.push({ body, ...options })),
  }
  let db = durable()
  let ctx: State = {
    id: { name: platform },
    storage: db,
    getWebSockets: () => [],
    acceptWebSocket: () => {},
  }
  let env = {
    ERRORS,
    TRACKER_SECRET: SECRET,
    CANARY_SECRET: SECRET,
    BUNDLE_HASH: HASH,
  }
  let object = new Tracker(ctx, env, () => at.t, windows)
  let asked = 0
  let stub = {
    fetch: (r: Request) => across(() => object.fetch(r)),
    ingest: (rows: Bundle[]) => (asked++, across(() => object.ingest(rows))),
    changed: () => Promise.resolve(),
    enroll: () => Promise.resolve(),
  } as unknown as Stub
  let down = {
    ingest: () => Promise.reject(Error('space tracker down')),
    changed: () => Promise.resolve(),
    enroll: () => Promise.resolve(),
  } as unknown as Stub
  let w = worker(
    {
      ...env,
      TRACKERS: { getByName: (s) => s == platform ? stub : down },
    },
    sign,
    { ...instant, now: () => at.t },
  )
  await object.boot()
  // Past the minute's rows written (or read): stopped until it ends.
  let spend = (kind: 'read' | 'written' = 'written') =>
    bounded(db).count({
      shape: () => 'spent',
      rowsRead: kind == 'read' ? 2e9 : 0,
      rowsWritten: kind == 'written' ? 2_000 : 0,
      returned: 0,
    })
  // A delivery of these bodies: what each message was answered with.
  let deliver = async (...bodies: unknown[]) => {
    let said: string[] = []
    await w.queue(bodies.map((body): Message => ({
      body,
      attempts: 7,
      ack: () => void said.push('ack'),
      retry: (o) => void said.push(`retry ${o?.delaySeconds}`),
    })))
    return said
  }
  let kept = async (eid: string) =>
    (await object.tracker!.graph.get([eid])).length > 0
  return { at, queued, db, object, w, spend, deliver, kept, asked: () => asked }
}
let report = (space?: string) =>
  capture(Error('missing row'), {
    sink: () => {},
    ...space ? { during: { space } } : {},
  })

let scans = await held(undefined, Date.now())
bounded(scans.db).count({
  shape: () => 'scan but answer',
  rowsRead: SCAN,
  rowsWritten: 0,
  returned: 1,
})
let [scan] = scans.queued
await scans.deliver(scan.body)
await scans.object.tracker!.drain()

test("the tracker's own Scan is kept as a warning without opening a bug", async () => {
  let [row] = await scans.object.tracker!.graph.get([scan.body[0].entity.eid])
  equal((row.error as { level: string }).level, 'warning')
  equal(await scans.object.tracker!.bugs(), [])
})

// The tracker stops, and its own runaway is the report that must wait.
let first = await held()
first.spend()
let [runaway] = first.queued.splice(0)
let other = report()
let stoppedSaid = await first.deliver(runaway.body, other)
let stoppedAsked = first.asked()
let setBack = first.queued.splice(0)
let stoppedKept = await first.kept(runaway.body[0].entity.eid)
let stoppedAlarm = await first.db.getAlarm()
first.at.t = MINUTE
let endedSaid = await first.deliver(...setBack.map((q) => q.body))
let endedKept = [
  await first.kept(runaway.body[0].entity.eid),
  await first.kept(other[0].entity.eid),
]

test('a report to a stopped tracker comes back on the queue when its window ends', () => {
  let { fault } = runaway.body[0].error as { fault: string }
  ok(fault.startsWith('runaway|written|'))
  ok(fault.endsWith('|' + platform))
  equal((runaway.body[0].error as { level: string }).level, 'error')
  equal(stoppedSaid, ['ack', 'ack'])
  equal(setBack, [
    { body: runaway.body, delaySeconds: 60 },
    { body: other, delaySeconds: 60 },
  ])
  equal(stoppedKept, false)
})

test('the rest of a batch for a stopped tracker waits without asking it', () => {
  equal(stoppedAsked, 1)
})

test('a stopped intake arms its tracker for the end of the window', () => {
  equal(stoppedAlarm, MINUTE)
})

test('a report set back for a stop is taken once the window ends', () => {
  equal(endedSaid, ['ack', 'ack'])
  equal(endedKept, [true, true])
  equal(first.queued.filter((q) => q.delaySeconds), [])
})

// A space's tracker fails its intake while the platform's is stopped: the
// consumer's report of it waits for the platform's window to end.
let second = await held()
second.spend()
second.queued.length = 0
let failedSaid = await second.deliver(report(crypto.randomUUID()))
let toldLater = second.queued.splice(0)
second.at.t = MINUTE
await second.deliver(...toldLater.map((q) => q.body))
let toldKept = await second.kept(toldLater[0].body[0].entity.eid)

test("the consumer's report to a stopped platform tracker waits for its window, and is taken", () => {
  equal(failedSaid, ['retry 128'])
  equal(toldLater.map((q) => q.delaySeconds), [60])
  ok(toldKept)
})

// A stopped tracker's door and its alarm, mid-window.
let third = await held()
third.spend('read')
third.queued.length = 0
third.at.t = 15_000
let ticket = await sign({
  scope: platform,
  person: platform,
  admin: true,
  exp: Date.now() / 1000 + 300,
}, SECRET)
let answer = await third.w.fetch(
  new Request('https://tracker.test/bugs?scope=platform', {
    headers: { authorization: `Bearer ${ticket}` },
  }),
)
await third.db.deleteAlarm()
await third.object.alarm()

test('a stopped tracker answers its doors with how long to wait', async () => {
  equal(answer.status, 429)
  equal(answer.headers.get('retry-after'), '45')
  equal((await answer.json()).error, 'Stopped')
})

test("a stopped tracker's alarm comes back when its window ends, and nothing is told", async () => {
  equal(await third.db.getAlarm(), MINUTE)
  equal(third.queued, [])
})

let fourth = await held()
let preserved = report()
await fourth.object.ingest(preserved)
fourth.spend('read')
let recover = async (path: string, mark = false, reason = '') => {
  let ticket = await sign({
    scope: platform,
    person: platform,
    admin: true,
    mark,
    exp: Date.now() / 1000 + 300,
  }, SECRET)
  return fourth.w.fetch(
    new Request(`https://tracker.test/${path}?scope=platform`, {
      method: path == 'resume' ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${ticket}` },
      ...path == 'resume' ? { body: JSON.stringify({ reason }) } : {},
    }),
  )
}
let inspection = await (await recover('ceiling')).json()
let denied = await recover('resume')
let unexplained = await recover('resume', true)
let resumed = await recover('resume', true, 'The boot fault is repaired')
let receipt = await resumed.json()
let restored = await recover('bugs')

test('signed recovery opens fresh windows without losing reports or disabling the ceiling', async () => {
  equal(inspection.wait, MINUTE)
  equal(denied.status, 403)
  equal(unexplained.status, 400)
  equal(resumed.status, 200)
  equal(receipt.spent, inspection.spent)
  equal(
    (await fourth.db.get<{ reason: string }>(`ceiling:resumed:${receipt.eid}`))
      ?.reason,
    'The boot fault is repaired',
  )
  equal(restored.status, 200)
  ok(await fourth.kept(preserved[0].entity.eid))
  fourth.spend('read')
  equal((await recover('bugs')).status, 429)
  let again = await recover('resume', true, 'Still repairing')
  equal((await again.json()).wait > 0, true)
  equal((await recover('bugs')).status, 429)
})

// Rows spent as a lane's work, as intake's deliveries or the alarm's drain.
let spent = (db: object, lane: string, rowsWritten: number) => {
  let ceiling = bounded(db)
  ceiling.lane(lane, () =>
    ceiling.count({
      shape: () => `${lane} writes`,
      rowsRead: 0,
      rowsWritten,
      returned: 0,
    }))
}

let paced = await held()
let { canary } = await import('./worker.ts')
let queuedProbe = canary(HASH)
await paced.object.ingest(queuedProbe)
spent(paced.db, DRAIN, 750)
await paced.db.setAlarm(paced.at.t + 1000)
await paced.object.alarm()
let pacedAlarm = await paced.db.getAlarm()
let [waitingProbe] = await paced.object.tracker!.graph.get([
  queuedProbe[0].entity.eid,
])
// Intake while paced finds the alarm where it must stand, and asks nothing
// of the backlog to leave it there.
let pacing = paced.object.tracker!, asks = 0, ask = pacing.next
pacing.next = (now) => (asks++, ask(now))
await paced.deliver(report(), report(), report())
let pacedAsks = asks, intakeAlarm = await paced.db.getAlarm()
pacing.next = ask
paced.at.t = MINUTE
await paced.db.deleteAlarm()
await paced.object.alarm()
let [finishedProbe] = await paced.object.tracker!.graph.get([
  queuedProbe[0].entity.eid,
])

test('alarm backlog keeps request capacity and resumes at the write window instead of polling', () => {
  equal(pacedAlarm, MINUTE)
  equal([pacedAsks, intakeAlarm], [0, MINUTE])
  equal((waitingProbe.probe as { grouped?: boolean }).grouped, undefined)
  ok((finishedProbe.probe as { grouped?: string }).grouped)
})

// A flood's grouping stopped the tracker past its rows (2026-11-12): a fixer's
// mark on the bug behind it is still taken, and intake still waits.
let flooded = await held()
await flooded.object.ingest(report())
await flooded.object.tracker!.drain(flooded.at.t)
let [known] = await flooded.object.tracker!.bugs()
let mark = async (path: string, body: unknown) =>
  flooded.w.fetch(
    new Request(`https://tracker.test${path}?scope=platform`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await sign({
          scope: platform,
          person: platform,
          admin: true,
          mark: true,
          exp: Date.now() / 1000 + 300,
        }, SECRET)}`,
      },
      body: JSON.stringify(body),
    }),
  )
let fixed = { bug: known.entity.eid, cause: 'a race', recur: 'no' }
let marked: number[] = []
flooded.spend('written')
marked.push((await mark('/resolve', fixed)).status)
marked.push((await mark('/reopen', { bug: known.entity.eid })).status)
flooded.spend('read')
marked.push((await mark('/resolve', fixed)).status)
marked.push(
  (await mark('/resolve', { ...fixed, bug: crypto.randomUUID() })).status,
)

test("a stopped tracker takes a fixer's marks on its known bugs, and still sets intake back", async () => {
  equal(marked, [200, 200, 200, 404])
  let [after] = await bounded(flooded.db).free(() =>
    flooded.object.tracker!.graph.get([known.entity.eid])
  )
  equal((after.bug as { status?: string }).status, 'resolved')
  flooded.queued.length = 0
  equal(await flooded.deliver(report()), ['ack'])
  equal(flooded.queued.map((q) => q.delaySeconds), [60])
})

// A sustained intake flood leaves admitted reports room to group before the
// window ends. Deferred messages retain their capture and own no new error.
let intake = await held()
let admitted = report(), deferred = [report(), report()]
await intake.deliver(admitted)
let beforeFlood = await intake.db.getAlarm()
spent(intake.db, INTAKE, 300)
let floodSaid = await intake.deliver(...deferred)
let floodQueued = intake.queued.splice(0)
let afterFlood = await intake.db.getAlarm()
let pending = await Promise.all(
  deferred.map((rows) => intake.kept(rows[0].entity.eid)),
)
await intake.db.deleteAlarm()
await intake.object.alarm()
let [groupedReport] = await intake.object.tracker!.graph.get([
  admitted[0].entity.eid,
])
intake.at.t = MINUTE
let recovered = await intake.deliver(...floodQueued.map((q) => q.body))
let retained = await Promise.all(
  deferred.map((rows) => intake.kept(rows[0].entity.eid)),
)

test('intake under flood preserves its queued reports and lets admitted errors group', () => {
  equal(floodSaid, ['ack', 'ack'])
  equal(floodQueued, deferred.map((body) => ({ body, delaySeconds: 60 })))
  equal(pending, [false, false])
  equal(afterFlood, beforeFlood)
  ok((groupedReport.error as { bug?: string }).bug)
  equal(recovered, ['ack', 'ack'])
  equal(retained, [true, true])
})

// A grouping backlog spends the drain's own share, never intake's: past a
// quarter of the window, a report is still taken at once (2026-11-12, a
// deploy's canary waited two windows behind the drain).
let backlog = await held()
spent(backlog.db, DRAIN, 300)
let behindDrain = await backlog.deliver(report())

test('a grouping backlog past a quarter of the window leaves intake its own share', () => {
  equal(behindDrain, ['ack'])
  equal(backlog.queued, [])
})

test('a burst of intake leaves capacity within the hour for errors and a deploy canary', async () => {
  let start = Date.now(), storm = await held(WINDOWS, start)
  let backlog = report()
  // Production's replay delivered batches costing about 2,350 writes each.
  // Charge that spend on admission, without building the backlog in SQLite.
  for (let minute = 0; minute < 12; minute++) {
    storm.at.t = start + minute * MINUTE
    for (let i = 0; i < 6; i++) {
      await storm.deliver(backlog)
      if (!storm.queued.splice(0).length) spent(storm.db, INTAKE, 2_350)
    }
  }

  let probe = deployCanary(
    'https://tracker.test',
    HASH,
    SECRET,
    (input, init) => storm.w.fetch(new Request(input, init)),
    () => new AbortController().signal,
    () => storm.at.t,
  )
  equal(await probe.arrived(), false)
  let [published] = storm.queued.splice(0)
  let ordinary = capture(Error('a fresh failure during queue replay'), {
    sink: () => {},
  })
  equal(await storm.deliver(published.body, ordinary), ['ack', 'ack'])
  let deferred = storm.queued.splice(0)
  let delay = Math.max(0, ...deferred.map((q) => q.delaySeconds ?? 0))
  ok(delay < 600, `intake deferred both reports for ${delay} seconds`)
  if (delay) {
    storm.at.t += delay * 1000
    await storm.deliver(...deferred.map((q) => q.body))
  }
  equal(await probe.arrived(), false)
  await storm.db.deleteAlarm()
  await storm.object.alarm()
  equal(await probe.arrived(), true)
  let [filed] = await storm.object.tracker!.graph.get([ordinary[0].entity.eid])
  ok((filed.error as { bug?: string }).bug)
  let [receipt] = await storm.object.tracker!.graph.get([
    published.body[0].entity.eid,
  ])
  equal((receipt.error as { bug?: string }).bug, undefined)
})

// A box's outbox behind a flood posts a full batch whenever the door takes one
// (2027-01-01: about 4,000 rows written every two minutes, all that the queue's
// share earned, so a deploy's canary waited fourteen minutes).
let boxed = await held(WINDOWS, Date.now())
// This storage counts no rows, so a full batch is charged as it is admitted,
// to whatever lane admits it.
let taking = boxed.object.tracker!, take = taking.ingest
taking.ingest = (rows) => {
  if (rows.length >= 100) {
    bounded(boxed.db).count({
      shape: () => 'box batch',
      rowsRead: 0,
      rowsWritten: 4_000,
      returned: 0,
    })
  }
  return take(rows)
}
let post = async () =>
  (await boxed.w.fetch(
    new Request('https://tracker.test/errors?scope=platform', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await sign({
          scope: platform,
          person: platform,
          admin: true,
          ingest: true,
          exp: Date.now() / 1000 + 300,
        }, SECRET)}`,
      },
      body: JSON.stringify(Array.from({ length: 100 }, () => report()).flat()),
    }),
  )).status
let posted = [await post(), await post()]
let besideBox = report()
let besideSaid = await boxed.deliver(besideBox)

test("a box's outbox spends its own share, never the queue's", async () => {
  equal(posted, [200, 429])
  equal(besideSaid, ['ack'])
  equal(boxed.queued, [])
  ok(await boxed.kept(besideBox[0].entity.eid))
})
