// An app's tests run over its release directory as app_test runs them on
// yaks.app: the same Hub, its letters, roles and worker, on a store in memory.
import { cleanup, equal, match, test, throws } from '@yaks/testing'
import { HUB, testing } from './app-tests_testing.ts'
import { testsRan } from './local-tests.ts'

let evaluate = testing().bindings.CODE_MODE
let app = async (files: Record<string, string>) => {
  let home = await Deno.makeTempDir()
  cleanup(() => Deno.remove(home, { recursive: true }))
  let dir = `${home}/hub`
  await Deno.mkdir(dir)
  for (let [path, text] of Object.entries(files)) {
    await Deno.writeTextFile(`${dir}/${path}`, text)
  }
  return dir
}

test('a release directory answers a made-up letter and each role', async () => {
  let run = await testsRan(await app(HUB), { evaluate })
  equal([run.passed, run.failed], [1, 0], JSON.stringify(run.tests))
})

test('each test file has a store of its own', async () => {
  let writes = `test('writes alone', async ({ store }) => {
    let { result } = await store.query('.doc.title=Mine')
    if (result.length) throw Error('another file wrote here')
    await store.apply([{ entity: { eid: '$x' }, doc: { title: 'Mine' } }])
  })`
  let run = await testsRan(
    await app({ 'a_test.js': writes, 'b_test.js': writes }),
    { evaluate },
  )
  equal([run.passed, run.failed], [2, 0], JSON.stringify(run.tests))
})

test('a failure is reported, and a missing file refused', async () => {
  let dir = await app({
    'a_test.js': "test('no', () => { throw Error('nope') })",
  })
  let run = await testsRan(dir, { evaluate })
  equal([run.passed, run.failed], [0, 1])
  match(run.tests[0].error!, /nope/)
  await throws(
    () => testsRan(dir, { evaluate, paths: ['b_test.js'] }),
    'b_test.js',
  )
})
