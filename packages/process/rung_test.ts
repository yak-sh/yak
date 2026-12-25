// When a worker looks for work, and when it ends (./rung.ts).
import { clock, equal, test } from '@yaks/testing'
import { type Options, rung } from './rung.ts'

let IDLE = 60_000

let worker = (options: Options = {}) => {
  let time = clock(0)
  let looks = 0, over = false
  let finish: (() => void) | undefined
  let busy = false
  let it = rung(async () => {
    looks++
    if (busy) await new Promise<void>((done) => finish = done)
  }, { idle: IDLE, clock: time, ...options })
  let done = it.done.then(() => void (over = true))
  return {
    ring: it.ring,
    done,
    time,
    looks: () => looks,
    over: () => over,
    hold: () => void (busy = true),
    finish: () => {
      busy = false
      finish?.()
    },
  }
}

let idle = worker()
await idle.time.advance(0)
test('a worker looks as it starts and at a ring, and ends once idle', async () => {
  idle.ring()
  await idle.time.advance(IDLE - 1)
  let before = [idle.looks(), idle.over()]
  await idle.time.advance(1)
  await idle.done
  equal([before, idle.over(), idle.ring()], [[2, false], true, false])
})

let kept = worker({ stays: true })
test('a worker that stays looks again instead of ending', async () => {
  await kept.time.advance(IDLE)
  await kept.time.advance(IDLE)
  equal([kept.looks(), kept.over()], [3, false])
})

let busy = worker()
await busy.time.advance(0)
busy.hold()
busy.ring()
await busy.time.advance(0)
test('a ring heard while it works is looked at after', async () => {
  busy.ring()
  busy.finish()
  await busy.time.advance(0)
  equal(busy.looks(), 3)
})

let stop = new AbortController()
let told = worker({ stays: true, signal: stop.signal })
await told.time.advance(0)
told.hold()
told.ring()
await told.time.advance(0)
test('told to stop, it finishes what it holds and takes no ring', async () => {
  stop.abort()
  await told.time.advance(0)
  let before = [told.over(), told.ring()]
  told.finish()
  await told.done
  equal([before, told.looks()], [[false, false], 2])
})
