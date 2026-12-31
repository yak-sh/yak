import { clock, equal, test } from '@yaks/testing'
import { job, jobs } from './job.ts'

let kept = (rows = new Map<string, unknown>()) => ({
  get: (key: string) => rows.get(key),
  put: (key: string, value: unknown) => void rows.set(key, value),
  delete: (key: string) => rows.delete(key),
})

let failed = (_input: string, reason: string) => ({ failed: reason })
type Outcome = { built: string } | { failed: string }

test('a replacement takes over a recorded job and backs off on a passing failure', async () => {
  let time = clock()
  let rows = new Map<string, unknown>()
  let alarms: number[] = []
  let arm = (at: number) => Promise.resolve(void alarms.push(at))
  let started = Promise.withResolvers<void>()
  let stopped = Promise.withResolvers<{ built: string }>()
  let first = job<string, Outcome>(
    kept(rows),
    'job',
    arm,
    () => (started.resolve(), stopped.promise),
    failed,
    () => undefined,
    { time, keep: 5000 },
  )
  equal(await first.ask('saved', 0), null)
  equal(alarms, [0])
  let interrupted = first.work()
  await started.promise

  let calls: string[] = []
  let second = job<string, Outcome>(
    kept(new Map(rows)),
    'job',
    arm,
    (input) => {
      calls.push(input)
      if (calls.length == 1) throw Error('temporarily unavailable')
      return Promise.resolve({ built: input })
    },
    failed,
    () => 500,
    { time, keep: 5000 },
  )
  equal(await second.work(), 1000)
  equal(await second.ask('ignore this duplicate', 0), null)
  equal(await second.work(), 1000)
  equal(calls, ['saved'])
  await time.advance(1000)
  equal(await second.work(), 6000)
  equal(await second.ask('saved', 0), { built: 'saved' })
  equal(calls, ['saved', 'saved'])
  stopped.resolve({ built: 'saved' })
  await interrupted
})

test('an exhausted retry keeps its reason for the next reader', async () => {
  let time = clock()
  let keys = kept()
  let arm = () => Promise.resolve()
  let run = () => Promise.reject(Error('compiler unavailable'))
  let preview = () =>
    job<string, Outcome>(keys, 'job', arm, run, failed, () => 500, {
      time,
      attempts: 2,
      keep: 5000,
    })
  let first = preview()
  equal(await first.ask('draft', 0), null)
  equal(await first.work(), 500)
  await time.advance(500)
  equal(await first.work(), 5500)
  let replacement = preview()
  equal(await replacement.ask('draft', 0), { failed: 'compiler unavailable' })
})

test('a caller that waits runs the job before the alarm rings, and a ring joins that run', async () => {
  let time = clock()
  let alarms: number[] = []
  let arm = (at: number) => Promise.resolve(void alarms.push(at))
  let calls: string[] = []
  let built = Promise.withResolvers<{ built: string }>()
  let preview = job<string, Outcome>(
    kept(),
    'job',
    arm,
    (input) => {
      calls.push(input)
      return built.promise
    },
    failed,
    () => undefined,
    { time, keep: 5000 },
  )
  let asked = preview.ask('draft', 1000)
  await time.advance(0)
  equal(calls, ['draft'])
  let rang = preview.work()
  built.resolve({ built: 'draft' })
  await time.advance(1000)
  equal([await asked, await rang, calls, alarms], [
    { built: 'draft' },
    5000,
    ['draft'],
    [0],
  ])
})

test('a job asked to start later waits for its alarm, unless a caller waits on it', async () => {
  let time = clock()
  let alarms: number[] = []
  let arm = (at: number) => Promise.resolve(void alarms.push(at))
  let calls: string[] = []
  let deferred = () =>
    job<string, Outcome>(
      kept(),
      'job',
      arm,
      (input) => (calls.push(input), Promise.resolve({ built: input })),
      failed,
      () => undefined,
      { time, keep: 5000 },
    )
  let rung = deferred()
  equal(await rung.ask('burst', 0, 3000), null)
  equal([await rung.work(), calls], [3000, []])
  await time.advance(3000)
  equal([await rung.work(), calls], [8000, ['burst']])
  let waited = deferred()
  await waited.ask('preview', 0, 3000)
  equal([await waited.ask('preview', 1000), calls], [
    { built: 'preview' },
    ['burst', 'preview'],
  ])
  equal(alarms, [3000, 6000])
})

test('a passing answer reaches who asked for it, and the next ask runs again', async () => {
  let time = clock()
  let runs = 0
  let preview = jobs<string, { moved: true } | { built: string }>(
    kept(),
    'jobs',
    () => Promise.resolve(),
    (input) =>
      Promise.resolve(++runs == 1 ? { moved: true } : { built: input }),
    () => ({ moved: true }),
    () => undefined,
    { time, keep: 5000, passing: (answer) => 'moved' in answer },
  )
  equal(await preview.ask('a', 'draft', 1000), { moved: true })
  equal(await preview.ask('a', 'draft', 1000), { built: 'draft' })
  equal(await preview.ask('a', 'draft', 1000), { built: 'draft' })
  equal(runs, 2)
})

test('jobs keep each input by its name in one object, and drop those whose answers expired', async () => {
  let time = clock()
  let rows = new Map<string, unknown>()
  let alarms: number[] = []
  let arm = (at: number) => Promise.resolve(void alarms.push(at))
  let calls: string[] = []
  let held = jobs<string, Outcome>(
    kept(rows),
    'jobs',
    arm,
    (input) => (calls.push(input), Promise.resolve({ built: input })),
    failed,
    () => undefined,
    { time, keep: 5000 },
  )
  equal(await held.ask('a', 'first', 1000), { built: 'first' })
  equal(await held.ask('b', 'second', 0, 2000), null)
  equal(await held.ask('a', 'again', 1000), { built: 'first' })
  equal([calls, rows.get('jobs')], [['first'], ['a', 'b']])
  equal(await held.work(), 2000)
  await time.advance(2000)
  equal([await held.work(), calls], [5000, ['first', 'second']])
  await time.advance(3000)
  equal([await held.work(), rows.get('jobs')], [7000, ['b']])
  await time.advance(2000)
  equal([await held.work(), rows.get('jobs'), alarms], [null, [], [0, 2000]])
})

test('a run that never ends fails at its limit, and its callers hear why', async () => {
  let time = clock()
  let build = job<string, Outcome>(
    kept(),
    'job',
    () => Promise.resolve(),
    () => new Promise<Outcome>(() => {}),
    failed,
    () => undefined,
    { time, keep: 5000, limit: 2000 },
  )
  let asked = build.ask('stuck', 10_000)
  await time.advance(2000)
  equal(await asked, { failed: 'The job did not finish in 2000 ms.' })
  equal(await build.ask('stuck', 0), {
    failed: 'The job did not finish in 2000 ms.',
  })
})
