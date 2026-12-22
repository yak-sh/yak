import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { answer, pool, type Scope } from './pool.ts'

// A worker in memory: what the page posts reaches the worker's side on the
// next microtask, and its answers come back the same way.
let hand = (work: (ask: number) => number, got: unknown[] = []) => {
  let listen: (e: MessageEvent) => void = () => {}
  let w = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    onerror: null as ((e: ErrorEvent) => void) | null,
    stopped: false,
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
    work: (ask) => [work(ask)],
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
