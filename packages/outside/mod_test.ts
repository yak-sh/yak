import { equal, ok } from '@yaks/testing'
import { clock } from '@yaks/testing'
import {
  asked,
  AttemptFailure,
  call,
  CallFailed,
  NotAccepted,
  type Operation,
} from './mod.ts'

let operation = (over: Partial<Operation> = {}): Operation => ({
  service: 'test',
  name: 'read',
  replay: { kind: 'read' },
  transient: (failure) => failure.error === 'temporary',
  attempts: 3,
  attemptTimeout: 100,
  totalTimeout: 500,
  retryDelay: () => 10,
  reportAfter: 20,
  ...over,
})

Deno.test('outside retries transient reads and reports recovery', async () => {
  let time = clock(), seen: unknown[] = [], count = 0
  let pending = call(
    operation(),
    () => ++count == 1 ? Promise.reject('temporary') : Promise.resolve('ok'),
    {
      clock: time,
      observe: (event) => {
        seen.push(event)
      },
    },
  )
  await time.advance(10)
  equal(await pending, 'ok')
  equal(count, 2)
  equal((seen as { kind: string }[]).map((x) => x.kind), [
    'attempt-failed',
    'answered',
  ])
})

Deno.test('outside tells an answer in a call of its own, with the operation it is of', async () => {
  let seen: unknown[] = [], time = clock()
  let answers = [() => Promise.reject('temporary'), () => Promise.resolve('ok')]
  for (let answer of answers) {
    await call(
      operation({ replay: { kind: 'never' }, scope: 'account' }),
      answer,
      { clock: time, observe: (event) => void seen.push(event) },
    ).catch((error) => ok(error.counted))
  }
  let named = {
    service: 'test',
    operation: 'read',
    scope: 'account',
    reportAfter: 20,
    at: time.now(),
  }
  equal(seen, [
    { kind: 'attempt-failed', ...named, attempt: 1, transient: true },
    { kind: 'answered', ...named },
  ])
})

Deno.test('outside answers whatever its observer does', async () => {
  for (
    let observe of [
      () => {
        throw Error('observer')
      },
      () => Promise.reject(Error('observer')),
      () => new Promise<void>(() => {}),
    ]
  ) {
    equal(
      await call(operation(), () => Promise.resolve('ok'), { observe }),
      'ok',
    )
  }
})

Deno.test('outside sets no timer for a call with no timeout', async () => {
  let time = clock(), timers = 0
  let counting = {
    now: time.now,
    after: (...args: Parameters<typeof time.after>) => {
      timers++
      return time.after(...args)
    },
  }
  let open = operation({ attemptTimeout: undefined, totalTimeout: undefined })
  await call(open, () => Promise.resolve('ok'), { clock: counting })
  equal(timers, 0)
})

Deno.test('outside never retries unsafe calls or streams', async () => {
  for (
    let op of [
      operation({ replay: { kind: 'never' } }),
      operation({ stream: true }),
    ]
  ) {
    let count = 0
    try {
      await call(op, () => {
        count++
        return Promise.reject('temporary')
      })
    } catch (error) {
      ok(error instanceof CallFailed)
    }
    equal(count, 1)
  }
})

Deno.test('outside preserves explicit nonacceptance', async () => {
  let count = 0
  try {
    await call(operation(), () => {
      count++
      return Promise.reject(new NotAccepted('no'))
    })
  } catch (error) {
    ok(error instanceof NotAccepted)
    equal((error as NotAccepted).raw, 'no')
  }
  equal(count, 1)
})

Deno.test('outside caller cancellation reaches attempt', async () => {
  let abort = new AbortController(), heard = false
  let pending = call(
    operation({ replay: { kind: 'never' } }),
    (signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          heard = true
          reject(signal.reason)
        })
      }),
    { signal: abort.signal },
  )
  abort.abort('stop')
  try {
    await pending
  } catch { /* caller cancellation remains the raw reason */ }
  ok(heard)
})

Deno.test('outside enforces attempt timeout with injected clock', async () => {
  let time = clock(), signal: AbortSignal | undefined
  let pending = call(
    operation({ replay: { kind: 'never' }, attemptTimeout: 10 }),
    (received) => {
      signal = received
      return new Promise(() => {})
    },
    { clock: time },
  )
  await time.advance(10)
  try {
    await pending
  } catch { /* timeout is delivered as a raw abort reason */ }
  ok(signal?.aborted)
})

Deno.test('outside respects Retry-After via classified delay', async () => {
  let time = clock(), count = 0
  let pending = call(
    operation({ retryDelay: (failure) => failure.retryAfter ?? 10 }),
    () => {
      if (++count == 1) {
        return Promise.reject(
          new AttemptFailure({ error: 'temporary', retryAfter: 25 }),
        )
      }
      return Promise.resolve('ok')
    },
    { clock: time },
  )
  await time.advance(24)
  equal(count, 1)
  await time.advance(1)
  equal(await pending, 'ok')
})

Deno.test('outside sends an idempotent write again, waiting as its clock says to', async () => {
  let waits: number[] = [], count = 0
  let got = await call(
    operation({ replay: { kind: 'idempotent' } }),
    () => ++count == 1 ? Promise.reject('temporary') : Promise.resolve('ok'),
    {
      clock: {
        ...clock(),
        pause: (ms) => {
          waits.push(ms)
          return Promise.resolve()
        },
      },
    },
  )
  equal([got, count, waits], ['ok', 2, [10]])
})

Deno.test('outside ends where no delay is given, its last response unreleased', async () => {
  let count = 0, released = 0
  let response = { status: 429 }
  let failed = await call(
    operation({ transient: () => true, retryDelay: () => undefined }),
    () => {
      count++
      return Promise.reject(
        new AttemptFailure({ response, cancel: () => void released++ }),
      )
    },
    { clock: clock() },
  ).catch((e) => e)
  ok(failed instanceof CallFailed)
  equal([failed.raw === response, count, released], [true, 1, 0])
})

Deno.test("outside asked gives back the service's own failure, or one marked counted", async () => {
  let error = new Error('no such item')
  let failing = () => Promise.reject(error)
  let options = { clock: clock(), observe: () => {} }
  let mine = (transient: boolean) =>
    operation({ attempts: 1, transient: () => transient })
  ok(await asked(mine(true), failing).catch((e) => e) === error)
  ok(await asked(mine(false), failing, options).catch((e) => e) === error)
  let counted = await asked(mine(true), failing, options).catch((e) => e)
  equal([counted === error, counted.counted], [true, true])
  let response = new Response('busy', { status: 503 })
  let answered = (): Promise<Response> =>
    Promise.reject(new AttemptFailure({ response }))
  ok(await asked(mine(true), answered) === response)
  equal(
    await asked(mine(true), answered, options).catch((e) => e.message),
    'test answered 503 to read',
  )
})
