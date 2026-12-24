import { clock, equal, test } from '@yaks/testing'
import { KEPT, keptOffline } from './operator-drafts-browser.ts'

// A box under a page graph's socket the test opens and closes, and what the
// box says as it goes.
let offline = (said = '') => {
  let time = clock()
  let told: ((open: boolean) => void) | undefined
  let box = {
    said: () => said,
    set: (change: { said: string }) => void (said = change.said),
  }
  let stop = keptOffline(
    (fn) => {
      told = fn
      fn(false)
      return () => told = undefined
    },
    () => box,
    { clock: time, wait: 10_000 },
  )
  return {
    time,
    stop,
    socket: (open: boolean) => told?.(open),
    said: () => said,
  }
}

test('a page whose store stays out of reach says its draft is kept, and stops once it is back', async () => {
  let page = offline()
  await page.time.advance(9_999)
  equal(page.said(), '')
  await page.time.advance(1)
  equal(page.said(), KEPT)
  page.socket(true)
  equal(page.said(), '')
  page.socket(false)
  await page.time.advance(10_000)
  equal(page.said(), KEPT)
})

test('a page back in reach before its wait says nothing', async () => {
  let page = offline()
  await page.time.advance(5_000)
  page.socket(true)
  await page.time.advance(60_000)
  equal(page.said(), '')
})

test('what the box says already stands, offline or back', async () => {
  let page = offline('Message saved.')
  await page.time.advance(10_000)
  equal(page.said(), 'Message saved.')
  page.socket(true)
  equal(page.said(), 'Message saved.')
})

test('a page left says nothing more', async () => {
  let page = offline()
  page.stop()
  await page.time.advance(10_000)
  page.socket(true)
  equal(page.said(), '')
})
