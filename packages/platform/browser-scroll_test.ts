import { equal, test } from '@yaks/testing'
import { SCROLL_TIMING } from './browser-scroll.ts'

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
