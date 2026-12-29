// A visit that watches a page for minutes, and one that acts inside a frame.
import { clock, equal, match, test } from '@yaks/testing'
import { actions } from './testing.ts'
import { type Browsing, capture, type Page, type Step } from './visit.ts'

// A page where `#built` shows once `at` ms have passed on the visit's clock.
// Puppeteer gives up on one DevTools command after three minutes.
let watched = (at: number) => {
  let time = clock()
  let log: string[] = []
  let acts = actions((line) => log.push(line))
  let page = {
    ...acts,
    on: () => {},
    setViewport: () => Promise.resolve(),
    emulateMediaFeatures: () => Promise.resolve(),
    setCookie: () => Promise.resolve(),
    goto: () => Promise.resolve({ status: () => 200 }),
    screenshot: () => Promise.resolve('png'),
    createCDPSession: () =>
      Promise.resolve({
        on: () => {},
        send: () =>
          Promise.resolve({
            frameTree: { frame: { id: 'main' } },
            executionContextId: 1,
            result: { value: '' },
          }),
      }),
    waitForSelector: async (css, options) => {
      if (css != '#built') return await acts.waitForSelector(css, options)
      let { timeout } = options
      if (timeout > 180_000) throw new Error('Runtime.callFunctionOn timed out')
      let left = Math.max(0, at - time.now())
      await time.advance(Math.min(left, timeout))
      if (left > timeout) {
        throw new Error(`Waiting failed: ${timeout}ms exceeded`)
      }
      return await acts.waitForSelector(css, options)
    },
  } satisfies Page as Page
  let browsing: Browsing = {
    acquire: () => Promise.resolve('session'),
    connect: () => Promise.resolve({ newPage: () => Promise.resolve(page) }),
    release: () => Promise.resolve(),
    axe: { source: '', version: '' } as unknown as Browsing['axe'],
  }
  let visit = (steps: Step[]) =>
    capture(
      browsing,
      {
        url: 'https://x.invalid/',
        view: { width: 390, height: 844, wait: 0, touch: true },
        audit: false,
        steps,
      },
      undefined,
      time,
    )
  return { visit, log }
}

test('a visit watches for minutes and goes on as soon as the element shows', async () => {
  let { visit, log } = watched(200_000)
  let seen = await visit([
    { until: '#built', within: 290_000 },
    { press: 'Enter' },
  ])
  equal(seen.errors, [])
  equal(seen.duration, 200_000)
  equal(log.at(-1), 'press Enter')
})

test('what never shows ends the steps, and the visit answers with the page', async () => {
  let { visit, log } = watched(Infinity)
  let seen = await visit([
    { until: '#built', within: 90_000 },
    { press: 'Enter' },
  ])
  equal(seen.image, 'png')
  equal(seen.duration, 90_000)
  match(seen.errors[0].split('\n').slice(0, 2), [
    'Step 1 waited 90 s for a visible element matching "#built".',
    'Step 2 (press) was not run.',
  ])
  equal(log.includes('press Enter'), false)
})

test('a step with `in` finds and taps its element inside that frame', async () => {
  let { visit, log } = watched(0)
  let seen = await visit([{ tap: 'text=Open it', in: '.Talk' }])
  equal(seen.errors, [])
  equal(log, [
    'find .Talk',
    'find ::-p-text(Open it) in .Talk',
    'tap ::-p-text(Open it) in .Talk',
  ])
})
