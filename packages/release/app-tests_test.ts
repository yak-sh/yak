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
