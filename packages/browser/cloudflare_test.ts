import { clock, equal, test } from '@yaks/testing'
import { type Binding, openSessions } from './cloudflare.ts'
import { OPEN, openSession } from './session.ts'
import { BrowserTimeout } from './time.ts'

let binding = (fetch: Binding['fetch']): Binding => ({
  fetch,
  closeSession: () => Promise.resolve(),
})

let acquired = () => Response.json({ sessionId: 'browser' })
let limited = (after?: string) =>
  new Response('Browser creation rate limit', {
    status: 429,
    headers: after ? { 'retry-after': after } : {},
  })

test('six simultaneous browser acquisitions wait through a creation limit', async () => {
  let time = clock()
  let sends: number[] = []
  let provider = binding(() => {
    sends.push(time.now())
    return Promise.resolve(
      sends.length <= 3 || time.now() >= 1000 ? acquired() : limited('1'),
    )
  })
  let visits = Array.from(
    { length: 6 },
    () =>
      openSessions(provider, time).acquire(
        new AbortController().signal,
        30_000,
        false,
      ),
  )
  let completed = Promise.all(visits)
  void completed.catch(() => {})
  await time.advance(999)
  equal(sends, [0, 0, 0, 0, 0, 0])
  await time.advance(251)
  equal(await completed, Array(6).fill('browser'))
  equal(sends.length, 9)
  equal(time.pending(), 0)
})

test('browser creation keeps its cooldown when the first opening attempt expires', async () => {
  let time = clock()
  let sends: number[] = []
  let cloud = openSessions(
    binding(() => {
      sends.push(time.now())
      return Promise.resolve(sends.length == 1 ? limited('30') : acquired())
    }),
    time,
  )
  let visiting = () =>
    openSession(
      {
        ...cloud,
        acquire: (signal) => cloud.acquire(signal, 30_000, false),
        connect: (id) => Promise.resolve(id),
      },
      time.now() + OPEN,
      time,
      { hold: () => {}, report: () => {} },
    )
  let outcome = () =>
    visiting().then(
      () => 'opened',
      (e) => e instanceof BrowserTimeout ? 'BrowserTimeout' : String(e),
    )
  let first = outcome()
  await time.advance(OPEN)
  equal(await first, 'BrowserTimeout')
  let second = outcome()
  await time.advance(OPEN)
  equal(await second, 'BrowserTimeout')
  equal(sends, [0])
  equal(time.pending(), 0)
})

test('only rate-limited browser creation retries at the binding', async () => {
  let time = clock()
  let sends: number[] = []
  let sessions = openSessions(
    binding(() => {
      sends.push(time.now())
      return Promise.resolve(
        sends.length == 1
          ? limited()
          : new Response('Misconfigured binding', { status: 403 }),
      )
    }),
    time,
  )
  let result = sessions.acquire(new AbortController().signal, 30_000, true)
    .then(() => '', (e) => e.message)
  await time.advance(499)
  equal(sends, [0])
  await time.advance(251)
  equal(
    await result,
    'Unable to create new browser: code: 403: message: Misconfigured binding',
  )
  equal(sends.length, 2)
})
