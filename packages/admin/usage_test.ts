import { equal, match, test } from '@yaks/testing'
import {
  type Answer,
  candidates,
  HOUR,
  METRICS,
  MINUTE,
  readings,
  report,
} from './usage.ts'
import { analytics, look } from './service.ts'

let at = Date.parse('2026-10-17T12:00:00Z')
// The 48 hours before `at`, then `at`, as analytics stamps them.
let hours = Array.from(
  { length: 49 },
  (_, i) => new Date(at - (48 - i) * HOUR).toISOString(),
)
let last = hours[48]
// Those hours: `normal` each, then the run, its last at `at`.
let run = (normal: number, ...ran: number[]) => [
  ...Array(49 - ran.length).fill(normal),
  ...ran,
]
// A tracker object that read and wrote these rows those hours, answering 3,100
// fetches and 98 RPCs in the last.
let answer = (read: number[], wrote = run(1)): Answer => {
  let object = { namespaceId: 'ns', objectId: 'o1' }
  return {
    viewer: {
      accounts: [{
        workers: [],
        stored: hours.map((h, i) => ({
          dimensions: {
            namespaceId: 'ns',
            objectId: 'o1',
            datetimeHour: h,
          },
          sum: { rowsRead: read[i], rowsWritten: wrote[i], duration: 1 },
        })),
        called: [{
          dimensions: { ...object, datetimeHour: last },
          sum: { requests: 3198 },
        }],
        entries: [
          {
            dimensions: {
              ...object,
              scriptName: 'yak-browser',
              name: 'platform',
              type: 'jsrpc',
            },
            sum: { requests: 98 },
          },
          {
            dimensions: {
              ...object,
              scriptName: 'yak-tracker',
              name: 'platform',
              type: 'http',
            },
            sum: { requests: 3100 },
          },
        ],
      }],
    },
  }
}
let jumped = (a: Answer) => {
  let { series, who } = readings(a)
  return candidates(series, at).filter((j) => j.costly)
    .map((j) => report(j, who.get(j.subject)))
}
let found = (read: number[], wrote?: number[]) => jumped(answer(read, wrote))

let far = answer(run(3.3e6, 423.8e6))
test('an hour far past its normal is a jump that names the object and its entry points', () => {
  let [jump, ...rest] = jumped(far)
  equal(rest, [])
  match(
    jump.error.message,
    /^Durable Object o1 \(named platform\) in namespace ns read 423\.8M rows in the hour from 2026-10-17T12:00:00\.000Z, 128\.4 times its normal of 3\.3M .* Its entry points: 3,100 http, 98 jsrpc\.$/,
  )
  equal(jump.context.fault, 'usage jump|object ns o1|rowsRead')
  equal(jump.context.tags.normal, '3300000')
  match(jump.context.tags, { scripts: 'yak-browser, yak-tracker' })
})

test('an hour near its normal, or past it by less than a look is worth, is no jump', () => {
  equal(found(run(300e6, 420e6)), [])
  equal(found(run(1e3, 5e6)), [])
})

test('a burst worth a look even once is a jump, saying how long it ran', () => {
  // the platform tracker's writes, 2026-10-17 11:00Z and 12:00Z
  let [jump, ...rest] = found(run(2e3), run(164, 422e3, 785e3))
  equal([rest, jump.context.tags.metric], [[], 'rowsWritten'])
  match(jump.error.message, /It has been past its normal 2 hours running\./)
})

test('a rise that stays is a jump each hour it stays', () => {
  // the platform tracker's reads, from 2026-10-17 11:00Z
  let stayed = (hours: number) =>
    found(run(1e6, 518e6, 423.8e6, ...Array(hours).fill(17e6)))
      .map((j) => j.context.tags.running)
  equal([stayed(1), stayed(10)], [['3'], ['12']])
})

test("an hour's report lands once however often it is sent", () => {
  equal(
    found(run(3.3e6, 423.8e6))[0].context.eid,
    found(run(3e6, 400e6))[0].context.eid,
  )
})

let minutes = (
  since: number,
  rows: number[],
  alarms: number[] = [],
  requests: number[] = [],
): Answer => ({
  viewer: {
    accounts: [{
      stored: rows.map((value, i) => ({
        dimensions: {
          datetimeMinute: new Date(since + i * MINUTE).toISOString(),
        },
        sum: { rowsRead: value, rowsWritten: value },
      })),
      entries: rows.flatMap((_, i) =>
        [['alarm', alarms[i]], ['http', requests[i]]].map(([type, value]) => ({
          dimensions: {
            datetimeMinute: new Date(since + i * MINUTE).toISOString(),
            type: String(type),
          },
          sum: { requests: Number(value ?? 0) },
        }))
      ),
    }],
  },
})

let autonomous = minutes(at, Array(5).fill(60e6))
test('an hour of a finished sweep stays quiet even without requests', async () => {
  // yak-trash's daily sweep in the directory, 2026-10-28 04:00Z
  let sample = answer(run(2e3), run(300, 74_519))
  let activity = minutes(at, [...Array(6).fill(10_000), 14_519])
  equal(
    await look(
      () => Promise.resolve(sample),
      () => {
        throw Error('reported a finished sweep')
      },
      at,
      { activity: () => Promise.resolve(activity) },
    ),
    [],
  )
})

test('a look reports sustained costly usage without incoming requests', async () => {
  let sent: [string, string | undefined][] = []
  let jumped = await look(
    () => Promise.resolve(answer(run(3.3e6, 423.8e6))),
    (error, context) => void sent.push([String(error), context?.windowStart]),
    at,
    { activity: () => Promise.resolve(autonomous) },
  )
  equal([jumped.length, sent.length], [1, 1])
  match(sent[0][0], /^UsageJump: Durable Object o1/)
  equal(sent[0][1], last)
})

test('ancestry can return from idle and serve three busy hours without a report', async () => {
  let sample = answer(run(0), run(0, 25_249, 21_551, 32_983))
  let activity = minutes(
    at + 55 * MINUTE,
    [564, 710, 725, 704, 534],
    [9, 12, 12, 12, 12],
    [110, 62, 87, 147, 56],
  )
  let reports: unknown[] = []
  let found = await look(
    () => Promise.resolve(sample),
    (error) => void reports.push(error),
    at,
    { activity: () => Promise.resolve(activity) },
  )
  equal([found, reports], [[], []])
})

test('openai-math reports repeated costly alarms even with some incoming requests', async () => {
  let sample = answer(run(0, 117_093_944, 83_761_364))
  let activity = minutes(
    at,
    [12_140_005, 12_044_498, 12_096_811, 12_490_848, 12_101_609],
    [441, 406, 415, 440, 420],
    [16, 30, 23, 29, 24],
  )
  let reports: unknown[] = []
  let found = await look(
    () => Promise.resolve(sample),
    (_error, context) => void reports.push(context?.tags?.evidence),
    at,
    { activity: () => Promise.resolve(activity) },
  )
  equal(found.map((j) => j.metric.name), ['rowsRead'])
  equal(reports, ['costly alarm loop'])
})

let faceStore = 'checks/face-proof.583033'
let faceHour = (previous: number, current: number) => {
  let sample = answer(run(0), run(0, previous, current))
  for (let row of sample.viewer!.accounts![0].entries!) {
    row.dimensions.name = faceStore
    row.dimensions.scriptName = 'yak'
  }
  return sample
}

let trashAt = at + 16 * MINUTE + 9000
let afterTrash = (writes: number, alarms: number): Answer => ({
  viewer: {
    accounts: [{
      stored: [{ dimensions: {}, sum: { rowsWritten: writes } }],
      entries: alarms ? [{ dimensions: {}, sum: { requests: alarms } }] : [],
    }],
  },
})

test('an hour ending with a quiet trashed store does not report the same jump again', async () => {
  let reported: unknown[] = []
  let got = await look(
    () => Promise.resolve(faceHour(580_911, 43_305)),
    (error) => void reported.push(error),
    at,
    {
      activity: () => Promise.resolve(autonomous),
      trash: {
        trashed: (names) => {
          equal(names, [faceStore])
          return Promise.resolve(new Map([[faceStore, trashAt]]))
        },
        read: (id, since, until) => {
          equal(id, { namespace: 'ns', object: 'o1' })
          equal([since, until], [at + 17 * MINUTE, at + HOUR])
          return Promise.resolve(afterTrash(4, 0))
        },
      },
    },
  )
  equal([got, reported], [[], []])
})

test('the usage watch reports new jumps and continuations with evidence of post-trash activity', async () => {
  for (
    let [previous, current, trashed, tail] of [
      [460_000, 43_305, trashAt, afterTrash(4, 0)],
      [580_911, 43_305, trashAt, afterTrash(4, 1)],
      [580_911, 43_305, trashAt, afterTrash(25_000, 0)],
      [580_911, 43_305, at - MINUTE, afterTrash(4, 0)],
      [580_911, 43_305, trashAt, undefined],
    ] as const
  ) {
    let reported: string[] = []
    let got = await look(
      () => Promise.resolve(faceHour(previous, current)),
      (_error, context) => void reported.push(context?.fault ?? ''),
      at,
      {
        activity: () => Promise.resolve(autonomous),
        trash: {
          trashed: () => Promise.resolve(new Map([[faceStore, trashed]])),
          read: () => Promise.resolve(tail),
        },
      },
    )
    equal([got.length, reported], [1, ['usage jump|object ns o1|rowsWritten']])
  }
})

test('a look with no token to read analytics with passes its hour quietly', async () => {
  let sent: unknown[] = []
  let usage = analytics({ account: 'a', analytics: undefined })!
  equal(await look(usage.hour, (error) => void sent.push(error), at), [])
  equal(sent, [])
})

let worker = (requests: number[], cpu: number[]) => ({
  viewer: {
    accounts: [{
      workers: hours.map((datetimeHour, i) => ({
        dimensions: { scriptName: 'yak', datetimeHour },
        sum: { requests: requests[i], cpuTimeUs: cpu[i] },
      })),
    }],
  },
})

test('traffic growth at the same CPU per request is no failure', () => {
  equal(
    jumped(
      worker(
        run(10_000, 100_000, 200_000, 365_000),
        run(126e6, 600e6, 1e9, 1.287e9),
      ),
    ),
    [],
  )
})

test('CPU rising faster than traffic still reports, in CPU seconds', () => {
  let [jump, ...rest] = jumped(
    worker(run(10_000, 20_000, 20_000, 20_000), run(100e6, 1e9, 1e9, 1e9)),
  )
  equal(rest, [])
  equal(jump.context.tags.metric, 'cpuTimeUs')
  match(jump.error.message, /spent 1,000 CPU seconds.*normal of 200 an hour/)
})

test('request volume without CPU usage is not a bug', () => {
  equal(
    candidates([{
      subject: 'worker front',
      metric: METRICS.requests,
      hours: new Map(
        run(8_000, 130_000, 130_000, 130_000).map((
          v,
          i,
        ) => [at - (48 - i) * HOUR, v]),
      ),
    }], at),
    [],
  )
})
