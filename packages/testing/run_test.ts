import { cleanup, equal, test } from './mod.ts'
import { apart, brief, one, timed } from './run.ts'

test('CPU timing brackets async work and cleanup and reaches the budget report', async () => {
  let cpu = 100
  let outcome = await one(
    {
      name: 'suspended work',
      file: 'a_test.ts',
      tags: [],
      skip: false,
      body: async () => {
        cleanup(() => cpu += 0.25)
        cpu += 0.5
        await Promise.resolve()
        cpu += 0.25
      },
    },
    1000,
    () => cpu,
  )
  equal([outcome.ok, outcome.cpu], [true, 1])
  let report = timed([outcome], {
    wall: 9000,
    planned: 0,
    loading: 0,
    loads: {},
    remembered: {},
    left: 0,
  })
  equal(report.tests[0].cpu, 1)
})

// What a test heard on the global error events, and what failed it, when its
// body `listens` then reports an error; `cancel` handles what it hears.
let reported = async (
  listens: (hear: (e: Event) => void) => void,
  cancel = true,
  report = () => reportError(new Error('lost')),
) => {
  apart()
  let heard: string[] = []
  let o = await one(
    {
      name: 'reports',
      file: 'a_test.ts',
      tags: [],
      skip: false,
      body: async () => {
        listens((e) => {
          if (cancel) e.preventDefault()
          heard.push(e.type)
        })
        report()
        await new Promise((go) => setTimeout(go, 0))
      },
    },
    1000,
    () => 0,
  )
  apart()
  return { heard, errors: o.errors.map(String) }
}

test("a file's global error listener hears an error, and one it cancels fails no test", async () => {
  let lost = ['Error: lost']
  let on = (type: string) => (hear: (e: Event) => void) =>
    globalThis.addEventListener(type, hear)
  equal(await reported(() => {}), { heard: [], errors: lost })
  equal(await reported(on('error')), { heard: ['error'], errors: [] })
  equal(await reported(on('error'), false), { heard: ['error'], errors: lost })
  equal(
    await reported((hear) => globalThis.onerror = (e) => hear(e as Event)),
    {
      heard: ['error'],
      errors: [],
    },
  )
  equal(
    await reported(on('unhandledrejection'), true, () => {
      Promise.reject(new Error('lost'))
    }),
    { heard: ['unhandledrejection'], errors: [] },
  )
  equal(
    await reported((hear) => {
      on('error')(hear)
      apart()
    }),
    { heard: [], errors: lost },
  )
})

test("brief names a deep error's caller: the test's frame, not the runner's", () => {
  let root = new URL('../../', import.meta.url).href
  let runner = new URL('./', import.meta.url).href
  let stack = [
    'Error: storage is disposed',
    ...Array.from(
      { length: 40 },
      () => `    at down (${root}packages/sql/ledger.ts:5:10)`,
    ),
    `    at file (${root}workers/yak/reach-door_test.ts:9:3)`,
    `    at closing (${runner}suite.ts:160:11)`,
    `    at one (${runner}run.ts:182:25)`,
    `    at drive (${runner}drive.ts:36:28)`,
  ].join('\n')
  equal(
    brief(stack, root, 5),
    [
      'Error: storage is disposed',
      '    at down (packages/sql/ledger.ts:5:10)',
      '    at down (packages/sql/ledger.ts:5:10)',
      '    at down (packages/sql/ledger.ts:5:10)',
      '… 37 more lines (--verbose says it whole)',
      '    at file (workers/yak/reach-door_test.ts:9:3)',
    ].join('\n'),
  )
})

// bin/test.ts runs each runtime with a 60-frame stack limit, not V8's 10. This
// test sets the same limit itself, so it holds in any runtime: a real stack cut
// to five lines keeps the test's own frame, the one that made the call.
test("brief keeps the test's own frame of an error thrown 40 calls deep", () => {
  let errors = Error as ErrorConstructor & { stackTraceLimit?: number }
  let limit = errors.stackTraceLimit
  errors.stackTraceLimit = 60
  let down = (n: number): void => {
    if (n == 0) throw new Error('storage is disposed')
    down(n - 1)
  }
  let stack = ''
  try {
    down(40)
  } catch (error) {
    stack = String((error as Error).stack)
  } finally {
    errors.stackTraceLimit = limit
  }
  let said = brief(stack, new URL('../../', import.meta.url).href, 5).split(
    '\n',
  )
  equal(said.some((line) => line.startsWith('… ')), true)
  equal(said.at(-1)?.startsWith('    at packages/testing/run_test.ts:'), true)
})
