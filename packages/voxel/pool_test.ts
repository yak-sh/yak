import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { answer, pool, type Scope } from './pool.ts'

// A worker in memory: what the page posts reaches the worker's side on the
// next microtask, and its answers come back the same way.
let hand = (
  work: (ask: number) => number | Promise<number>,
  got: unknown[] = [],
) => {
  let listen: (e: MessageEvent) => void = () => {}
  let w = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    stopped: false,
    work,
    postMessage: (data: unknown) => {
      queueMicrotask(() => listen({ data } as MessageEvent))
    },
    terminate: () => void (w.stopped = true),
  }
  let scope: Scope = {
    addEventListener: (_, on) => listen = on,
    postMessage: (data) => queueMicrotask(() => w.onmessage?.({ data })),
  }
  answer<number, number>({
    set: { by: (value) => got.push(value) },
    work: (ask) => {
      let got = w.work(ask)
      return got instanceof Promise ? got.then((n) => [n]) : [got]
    },
  }, scope)
  return w
}

test('asks are answered in turn, and each worker takes what is set', async () => {
  let got: unknown[] = []
  let started: ReturnType<typeof hand>[] = []
  let p = pool<number, number>(() => {
    let w = hand((n) => n * 2, got)
    started.push(w)
    return w as unknown as Worker
  }, { size: 2 })
  p.set('by', 'before')
  assertEquals(await Promise.all([p.ask(1), p.ask(2), p.ask(3)]), [2, 4, 6])
  p.set('by', 'after')
  await Promise.resolve()
  assertEquals(started.length, 2)
  assertEquals(got, ['before', 'before', 'after', 'after'])
})

test('a failed worker fails what waits, reports once and starts afresh', async () => {
  let started: ReturnType<typeof hand>[] = []
  let reported: unknown[] = [], left = 0
  let p = pool<number, number>(() => {
    let w = hand((n) => n)
    started.push(w)
    return w as unknown as Worker
  }, {
    size: 1,
    join: () => () => left++,
    report: (e) => reported.push(e),
  })
  let waiting = p.ask(1)
  started[0].onerror?.(
    { message: 'boom', preventDefault: () => {} } as ErrorEvent,
  )
  await assertRejects(() => waiting)
  assertEquals([reported.length, started[0].stopped, left], [1, true, 1])
  assertEquals(await p.ask(7), 7)
  assertEquals(started.length, 2)
})

test('an unanswered ask retires only its worker and replays values to the replacement', async () => {
  let time = clock(), started: ReturnType<typeof hand>[] = []
  let got: unknown[] = [], reported: unknown[] = []
  let p = pool<number, number>(() => {
    let w = hand(
      started.length == 0 ? () => new Promise(() => {}) : (n) => n,
      got,
    )
    started.push(w)
    return w as unknown as Worker
  }, { size: 2, timeout: 60_000, clock: time, report: (e) => reported.push(e) })
  p.set('by', 'designs')
  let stuck = assertRejects(() => p.ask(1), Error, 'did not answer')
  assertEquals(await p.ask(2), 2)
  await time.advance(59_999)
  let healthy = Promise.withResolvers<number>()
  started[1].work = () => healthy.promise
  let inFlight = p.ask(3)
  await time.advance(1)
  await stuck
  healthy.resolve(3)
  assertEquals(await inFlight, 3)
  started[1].work = (n) => n
  assertEquals(started.map((w) => w.stopped), [true, false])
  assertEquals(reported.length, 1)
  assertEquals(await Promise.all([p.ask(4), p.ask(5)]), [4, 5])
  assertEquals(got, ['designs', 'designs', 'designs'])
  assertEquals(time.pending(), 0)
})

test('a rejected ask reports its failure without stopping the worker', async () => {
  let reported: unknown[] = []
  let w = hand((n) => n == 0 ? Promise.reject(new Error('no answer')) : n)
  let p = pool<number, number>(() => w as unknown as Worker, {
    size: 1,
    report: (e) => reported.push(e),
  })
  await assertRejects(() => p.ask(0), Error, 'no answer')
  assertEquals(await p.ask(2), 2)
  assertEquals([w.stopped, reported.length], [false, 1])
})
