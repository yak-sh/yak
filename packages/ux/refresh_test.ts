/** A refresh that fails is reported and tried again, the pause growing,
 * until it reads; asked again meanwhile, it reads at once. */
import { equal, test, tick } from '@yaks/testing'
import { PAUSES, refreshing } from './refresh.ts'

// A refresh whose reads fail `failing` times, on a clock that runs what
// waits when told (`wait`).
let refresh = (failing: number) => {
  let reads = 0, reported: string[] = [], waits: number[] = []
  let due: (() => void) | undefined
  let stop = new AbortController()
  let run = refreshing(
    () =>
      ++reads <= failing
        ? Promise.reject(new Error(`no ${reads}`))
        : Promise.resolve(),
    {
      signal: stop.signal,
      report: (e) => reported.push(e.message),
      after: (ms, fn) => (waits.push(ms), due = fn, () => due = undefined),
    },
  )
  return {
    run,
    stop: () => stop.abort(),
    wait: async () => (due?.(), due = undefined, await tick()),
    seen: () => ({ reads, reported, waits }),
  }
}

test('a failed refresh is reported and tried again after a growing pause, until it reads', async () => {
  let r = refresh(3)
  r.run()
  await tick()
  await r.wait()
  await r.wait()
  await r.wait()
  equal(r.seen(), {
    reads: 4,
    reported: ['no 1', 'no 2', 'no 3'],
    waits: PAUSES.slice(0, 3),
  })
})

test('asked again while it waits, it reads at once; stopped, it waits no more', async () => {
  let r = refresh(1)
  r.run()
  await tick()
  r.run()
  await tick()
  await r.wait()
  equal(r.seen().reads, 2)
  let s = refresh(5)
  s.run()
  await tick()
  s.stop()
  await s.wait()
  equal(s.seen().reads, 1)
})
