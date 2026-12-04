import { equal, test } from '@yaks/testing'
import { type Scroll, SCROLL_TIMING, steady } from './browser-scroll.ts'

let scrollTiming = (0, eval)(SCROLL_TIMING)

test('scroll timing counts only blocking work inside the scroll', () => {
  equal(
    scrollTiming(500, 200, 800, [
      { startTime: 40, duration: 100 },
      { startTime: 150, duration: 80 },
      { startTime: 260, duration: 90 },
      { startTime: 400, duration: 50 },
      { startTime: 730, duration: 140 },
      { startTime: 810, duration: 120 },
    ]),
    {
      distance: 500,
      tasks: 4,
      longest: 90,
      blocking: 90,
    },
  )
})

let steadied = async (...samples: (number | null | Error)[]) => {
  let taken = 0
  let reported: unknown[] = []
  let kept = await steady(() => {
    let next = samples[taken++]
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(
      next == null
        ? null
        : { distance: 3600, tasks: 1, longest: next, blocking: next } as Scroll,
    )
  }, (e) => reported.push(e))
  return [kept?.blocking ?? null, taken, reported.length]
}

test('an over-budget scroll is sampled again and the lesser kept', async () => {
  equal(await steadied(null), [null, 1, 0])
  equal(await steadied(100), [100, 1, 0])
  equal(await steadied(121, 0), [0, 2, 0])
  equal(await steadied(121, 140), [121, 2, 0])
  equal(await steadied(121, null), [121, 2, 0])
  equal(await steadied(121, new Error('stalled')), [121, 2, 1])
})
