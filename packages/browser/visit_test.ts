// A visit that watches a page for minutes, and one that acts inside a frame.
import { clock, equal, match, test } from '@yaks/testing'
import { actions } from './testing.ts'
import { type Browsing, capture, type Page, type Step } from './visit.ts'

// A page where `#built` shows once `at` ms have passed on the visit's clock.
// Puppeteer gives up on one DevTools command after three minutes.
let watched = (at: number, reading = 0) => {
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
        // The read of a page after a wait takes `reading` ms.
        send: async (_, params) => {
          let read = String(params?.expression).includes('let wanted =')
          if (read) await time.advance(reading)
          return {
            frameTree: { frame: { id: 'main' } },
            executionContextId: 1,
            result: {
              value: read ? { path: '/', lines: ['Page title: Built'] } : '',
            },
          }
        },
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
  let visit = (steps: Step[], codes?: () => Promise<string | null>) =>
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
      { codes },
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

test('a page drawn on the CPU is given longer to be read after a wait', async () => {
  let { visit } = watched(Infinity, 4_000)
  let seen = await visit([{ until: '#built', within: 1_000 }])
  match(seen.errors[0], /Page title: Built/)
})

test('a wait on a page that cannot be read says why', async () => {
  let { visit } = watched(Infinity, 20_000)
  let seen = await visit([{ until: '#built', within: 1_000 }])
  match(
    seen.errors[0],
    /snapshot was unavailable: .* timed out after 10 seconds/,
  )
  equal(seen.errors[0].includes('page above'), false)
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

test('a code step types the sign-in code its caller sent the visit', async () => {
  let { visit, log } = watched(0)
  let seen = await visit(
    [{ code: 'ada@bot.yak.sh', into: '#code' }],
    () => Promise.resolve('123456'),
  )
  equal(seen.errors, [])
  equal(log, ['find #code', 'focus #code', 'type 123456'])
})

test('a code that never comes ends the steps, and the visit answers with the page', async () => {
  let { visit, log } = watched(0)
  let seen = await visit(
    [{ code: 'ada@bot.yak.sh', into: '#code', within: 0 }, { press: 'Enter' }],
    () => Promise.resolve(null),
  )
  equal(seen.image, 'png')
  equal(seen.errors, [
    'Step 1 waited 0 s for the sign-in code to ada@bot.yak.sh, and none was sent.\nStep 2 (press) was not run.',
  ])
  equal(log, [])
})
