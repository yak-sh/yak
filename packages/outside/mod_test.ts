import { equal, ok } from '@yaks/testing'
import { clock } from '@yaks/testing'
import { call, CallFailed, NotAccepted, type Operation } from './mod.ts'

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
    'upstream-recovered',
  ])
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
      if (++count == 1) return Promise.reject({ retryAfter: 25 })
      return Promise.resolve('ok')
    },
    { clock: time },
  )
  await time.advance(24)
  equal(count, 1)
  await time.advance(1)
  equal(await pending, 'ok')
})
