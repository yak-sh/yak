import { equal, match, test } from '@yaks/testing'
import { ENTRY, failedSaid, ranSaid, runSuite } from './app-tests.ts'

test('a failed suite compile reports one cause and keeps all diagnostics for app_test', async () => {
  let files = ['a_test.ts', 'b_test.ts']
  let imports = ['@yaks/browser/visit', '@yaks/testing']
  let errors = imports.map((name) =>
    `${ENTRY} imports ${name}, which is unavailable to apps.`
  )
  let dropped = 0
  let unused = (): never => {
    throw Error('No test can run')
  }
  let run = await runSuite(files, {
    compile: () => Promise.reject(Error(errors.join('\n'))),
    fatal: () => false,
    branch: () =>
      Promise.resolve({
        call: unused,
        drop: () => {
          dropped++
          return Promise.resolve()
        },
      }),
    run: unused,
  })
  equal(dropped, files.length)
  equal([run.passed, run.failed], [0, 1])
  let report = failedSaid(run)
  match(report, /could not compile.*@yaks\/browser\/visit/)
  equal(report.includes(ENTRY) || report.includes('\n'), false)
  let detail = ranSaid(run)
  for (let name of imports) equal(detail.split(name).length, 2, detail)
  match(detail, /needs no test package: call test\(name, callback\)/)
  equal(report.includes('needs no test package'), false)
})

test('a test file that cannot load leaves the others to run and says what stopped it', async () => {
  let files = ['a_test.ts', 'blocked_test.ts', 'c_test.ts']
  let run = await runSuite(files, {
    compile: (entry) =>
      entry.includes('blocked_test.ts')
        ? Promise.reject(
          Error(`${ENTRY} imports ../gone.ts, which names no file`),
        )
        : Promise.resolve(entry),
    fatal: () => false,
    branch: () =>
      Promise.resolve({
        call: () => Promise.reject(Error('unused')),
        drop: () => Promise.resolve(),
      }),
    run: (modules) => {
      let path = files.find((f) => modules['script.js'].includes(f))!
      return Promise.resolve(JSON.stringify([{ path, name: 'works' }]))
    },
  })
  equal(run.tests.map((t) => [t.path, !t.error]), [
    ['a_test.ts', true],
    ['blocked_test.ts', false],
    ['c_test.ts', true],
  ])
  equal([run.passed, run.failed], [2, 1])
  match(
    ranSaid(run),
    /Fail blocked_test\.ts\nThis file could not load.*\nblocked_test\.ts imports \.\.\/gone\.ts/,
  )
})
