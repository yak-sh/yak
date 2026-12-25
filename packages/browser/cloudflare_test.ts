import { clock, equal, test } from '@yaks/testing'
import type { Observation } from '@yaks/outside'
import { type Binding, lentBrowser, openSessions } from './cloudflare.ts'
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
      openSessions(provider, { clock: time }).acquire(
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
    { clock: time },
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
    { clock: time },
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

let none = (status: number) => new Response('No browser available', { status })
let heard = () => {
  let events: Observation[] = []
  return {
    events,
    observe: (event: Observation) => void events.push(event),
    said: () => events.map((e) => `${e.operation} ${e.kind}`),
  }
}

for (
  let [name, answer, expected] of [
    ['a 503', () => Promise.resolve(none(503)), 4],
    ['a 400', () => Promise.resolve(none(400)), 1],
    ['no answer', () => Promise.reject(new Error('lost')), 1],
  ] as [string, () => Promise<Response>, number][]
) {
  test(`browser creation met by ${name} is sent ${expected} times`, async () => {
    let time = clock(), ears = heard(), sent = 0
    let result = openSessions(
      binding(() => (sent++, answer())),
      { clock: time, observe: ears.observe },
    ).acquire(new AbortController().signal, 30_000, false)
      .then(() => '', (e) => e.message)
    for (let pause of [1000, 2000, 4000]) await time.advance(pause)
    equal(
      await result,
      name == 'no answer'
        ? 'lost'
        : `Unable to create new browser: code: ${
          name.slice(2)
        }: message: No browser available`,
    )
    equal(sent, expected)
    equal(ears.said(), Array(expected).fill('create attempt-failed'))
    equal(
      ears.events[0].kind == 'attempt-failed' && ears.events[0].transient,
      name != 'a 400',
    )
    equal(time.pending(), 0)
  })
}

test('a browser made after its visit gave up is released', async () => {
  let time = clock(), closed: string[] = [], held: Promise<unknown>[] = []
  let arrived = Promise.withResolvers<Response>()
  let cloud = openSessions({
    fetch: () => arrived.promise,
    closeSession: (id) => Promise.resolve(void closed.push(id)),
  }, { clock: time })
  let opening = openSession(
    {
      ...cloud,
      acquire: (signal) => cloud.acquire(signal, 30_000, false),
      connect: (id) => Promise.resolve(id),
    },
    time.now() + OPEN,
    time,
    { hold: (work) => void held.push(work), report: () => {} },
  ).then(() => '', (e) => e instanceof BrowserTimeout)
  await time.advance(OPEN)
  equal(await opening, true)
  arrived.resolve(acquired())
  await Promise.all(held)
  equal(closed, ['browser'])
  equal(time.pending(), 0)
})

test("a script's browser request is sent once and its answer is the script's", async () => {
  let ears = heard(), sent = 0
  let lent = lentBrowser(
    binding(() => (sent++, Promise.resolve(none(503)))),
    ears,
  )
  let answer = await lent(new Request('https://browser.invalid/'))
  equal([answer.status, await answer.text()], [503, 'No browser available'])
  equal([sent, ears.said()], [1, ['script attempt-failed']])
})
