import { mint } from '@yaks/graph'
import { short } from '@yaks/id'
import { commandRef } from '@yaks/tools/errors'
import { equal, match, test, until } from '@yaks/testing'
import { clock } from '@yaks/workerd/timing'
import { line } from '@yaks/query'
import { HUB, testing } from '../../packages/release/app-tests_testing.ts'
import { connector, fresh } from './probe.ts'
import { call, type Ctx, recover } from './tools.ts'
import { servingCopy } from '../../packages/directory/testing.ts'

test('app_test compiles draft test files and drops their store writes after the run', async () => {
  let { seen, bindings } = testing()
  let k = await fresh(bindings)
  try {
    let agent = connector(k, k.owner.cookie)
    let app = 'test-runner', space = k.owner.name, id = mint()
    await agent.tool('app_new', { space, slug: app, title: 'Test runner' })
    await agent.tool('app_files', {
      space,
      app,
      files: [{
        path: 'suite_test.ts',
        content: `
          Deno.test('writes stay on a branch', async ({store}) => {
            let title: string = 'Branch only';
            await store.apply([{ entity: { eid: '${id}' }, doc: { title } }]);
            let { result } = await store.query('.entity.eid=${id}&.doc');
            if (result[0]?.doc?.title !== title) throw Error('missing branch row');
          });
          test('assertion failure', () => { throw Error('example failure'); });
        `,
      }, {
        path: 'other_test.js',
        content: "test('not selected', () => {})",
      }],
    })
    let out = await agent.answer('app_test', {
      space,
      app,
      paths: ['suite_test.ts'],
    })
    equal(seen.asks, ['.yak-tests.js'])
    equal([out.value?.passed, out.value?.failed], [1, 1], out.text)
    match(out.value?.tests, [
      { path: 'suite_test.ts', name: 'writes stay on a branch' },
      { path: 'suite_test.ts', name: 'assertion failure' },
    ])
    let live = await agent.answer('graph_query', {
      q: `.in=${space}/${app}&.entity.eid=${id}&.doc`,
    })
    equal(live.rows, [])
  } finally {
    await k.stop()
  }
})

test('app_test distinguishes an empty suite from a missing requested file', async () => {
  let { seen, bindings } = testing()
  let k = await fresh(bindings)
  try {
    let agent = connector(k, k.owner.cookie)
    let space = k.owner.name, app = 'empty-suite'
    await agent.tool('app_new', {
      space,
      slug: app,
      title: 'Empty suite',
      blank: true,
    })
    let list = (draft: string) =>
      commandRef('app_files', { space, app, op: 'list', draft }).text
    let out = await agent.answer('app_test', { space, app })
    match(out.text, /No tests ran/)
    equal(out.text.includes(list('new')), true)
    equal(out.value, { tests: [], passed: 0, failed: 0 })
    equal(seen.asks, [])

    let missing = (path: string) =>
      agent.tool('app_test', { space, app, paths: [path] }).catch((e: Error) =>
        e.message
      )
    let noTests = await missing('not_in_app_test.ts')
    match(noTests, /No test file at not_in_app_test\.ts/)
    match(noTests, /The selected files contain no app tests/)
    await agent.tool('app_files', {
      space,
      app,
      path: 'available_test.js',
      content: "test('available', () => {})",
    })
    let wrongPath = await missing('not_in_app_test.ts')
    match(wrongPath, /No test file at not_in_app_test\.ts/)
    match(wrongPath, /Available test paths: available_test\.js/)
    match(wrongPath, /Omit paths to run them all/)
    let live = await agent.answer('app_test', { space, app, draft: 'new' })
    match(live.text, /No tests ran/)
    equal(live.text.includes(list('new')), true)
    equal(live.value, out.value)
    equal(seen.asks, [])

    // A draft's short handle names it, as it does to app_files.
    let { value } = await agent.answer('app_files', { space, app, op: 'list' })
    let handle = short(String(value?.draft))
    let held = await agent.answer('app_test', { space, app, draft: handle })
    equal(seen.asks, ['.yak-tests.js'], held.text)
  } finally {
    await k.stop()
  }
})

test("app_test delivers a made-up letter to the draft's worker and reads it as each role", async () => {
  let { bindings } = testing()
  let k = await fresh(bindings)
  try {
    let agent = connector(k, k.owner.cookie)
    let space = k.owner.name, app = 'hub'
    await agent.tool('app_new', { space, slug: app, title: 'Hub' })
    await agent.tool('app_files', {
      space,
      app,
      files: Object.entries(HUB).map(([path, content]) => ({ path, content })),
    })
    let out = await agent.answer('app_test', { space, app })
    equal([out.value?.passed, out.value?.failed], [1, 0], out.text)
    let live = await agent.answer('graph_query', {
      q: `.in=${space}/${app}&.mail|.app_role|.blob|.builder`,
    })
    equal(live.rows, [])
  } finally {
    await k.stop()
  }
})

// An app whose deploys run its tests, as its `tests` setting says. Each
// deploy writes one test file; the answer is what app_deploy said.
let deploying = async () => {
  let { seen, bindings } = testing()
  let k = await fresh(bindings)
  let agent = connector(k, k.owner.cookie)
  let space = k.owner.name, app = 'tested'
  await agent.tool('app_new', { space, slug: app, title: 'Tested' })
  // A page with no packages, which this compiler's empty catalog compiles.
  await agent.tool('app_files', {
    space,
    app,
    files: [{ path: 'main.tsx', content: "document.title = 'Tested'" }],
  })
  let live = async () => (await k.dir.app((await k.dir.space(space))!, app))!
  // What a deploy's row keeps of its tests, by the version the answer named.
  let tested = async (version: unknown) => {
    let row = await k.dir.deployAt(await live(), version as number)
    let [kept] = await k.dir.read(line`.entity.eid=${row!.eid}&.tested`)
    return kept?.tested as Record<string, unknown> | undefined
  }
  let deploys = 0
  let deploy = async (test: string, args: Record<string, unknown> = {}) => {
    await agent.tool('app_files', {
      space,
      app,
      files: [{ path: 'a_test.ts', content: test }],
    })
    // A deploy asked again with the same arguments joins the first.
    let message = `Release test ${++deploys}`
    return await agent.answer('app_deploy', { space, app, message, ...args })
  }
  let set = (tests: string) => agent.tool('app_set', { space, app, tests })
  return { k, seen, live, deploy, set, tested }
}

let PASS = "test('reads', async ({ store }) => { await store.query('.doc') })"
let FAIL = "test('breaks', () => { throw Error('nope') })"

test('a deploy runs the tests and, by default, reports a failure as an app error', async () => {
  let { k, live, deploy, tested } = await deploying()
  try {
    let out = await deploy(FAIL)
    match(out.text, /tests: 0 passed, 1 failed in \d+ ms/)
    equal((await live()).version, out.value?.version)
    match(await tested(out.value?.version), { passed: 0, failed: 1 })
    match(k.reported.find((row) => row.exception)?.exception, {
      value: 'a_test.ts / breaks: Error: nope',
      stack: /Error: nope\n/,
    })
  } finally {
    await k.stop()
  }
})

test('a gate releases only passing tests, and skip_gate releases a hotfix', async () => {
  let { k, live, deploy, set, tested } = await deploying()
  try {
    match(await set('gate'), /goes live only when the app's tests pass/)
    let before = (await live()).version
    let refused = await deploy(FAIL).catch((e: Error) => e.message)
    match(refused, /was not released: its tests failed/)
    equal((await live()).version, before)
    let hotfix = await deploy(FAIL, { skip_gate: true })
    match(hotfix.text, /not waited on \(skip_gate\)/)
    match(await tested(hotfix.value?.version), { failed: 1, skipped: true })
    let passed = await deploy(PASS)
    match(passed.text, /tests: 1 passed, 0 failed/)
    equal((await live()).version, passed.value?.version)
  } finally {
    await k.stop()
  }
})

// A restart can end a deploy once its release is live and before its tests are
// recorded; what recovers the call has only the release's own records.
test('a deploy cut off before its tests were recorded recovers with their result', async () => {
  let { k, live, deploy, tested } = await deploying()
  try {
    await deploy(PASS)
    let app = await live(), before = app.version!
    let space = k.owner.name
    let c = clock()
    let died: Ctx = {
      env: k.env,
      dir: k.dir,
      person: k.owner.person,
      call: mint(),
      clock: {
        ...c,
        time: (name, work, said) =>
          name == 'tests' ? new Promise(() => {}) : c.time(name, work, said),
      },
    }
    let args = { space, app: 'tested', message: 'Cut off' }
    await call(died, 'app_files', {
      space,
      app: 'tested',
      files: [{ path: 'a_test.ts', content: FAIL }],
    })
    void call(died, 'app_deploy', args)
    await until(async () => (await live()).version == before + 1, {
      timeout: 10_000,
      label: 'the release went live',
    })
    equal(await tested(before + 1), undefined)
    let again: Ctx = { ...died, clock: undefined }
    let out = await recover(again, 'app_deploy', args)
    equal(out?.value?.version, before + 1)
    match(String(out?.text), /tests: 0 passed, 1 failed in \d+ ms/)
    match(String(out?.text), /breaks/)
    match(await tested(before + 1), { passed: 0, failed: 1 })
    // Asked once more, it reads the result it kept rather than running again.
    let kept = await recover(again, 'app_deploy', args)
    match(String(kept?.text), /tests: 0 passed, 1 failed in \d+ ms/)
    match(String(kept?.text), /in the app's errors/)
  } finally {
    await k.stop()
  }
})

test('rollback puts the version before back when a deploy fails its tests', async () => {
  let { k, live, deploy, set } = await deploying()
  try {
    await set('rollback')
    let good = await deploy(PASS)
    let bad = await deploy(FAIL)
    match(bad.text, /rolled back, as this app asks of a failure/)
    equal((await live()).version, good.value?.version)
  } finally {
    await k.stop()
  }
})

test('the same tests count the same statements, and one past twice its best is reported once', async () => {
  let { k, deploy, tested } = await deploying()
  try {
    let one = await deploy(PASS)
    let two = await deploy(PASS + ' ')
    let [a, b] = await Promise.all(
      [one, two].map((out) => tested(out.value?.version)),
    )
    equal(a?.statements, b?.statements)
    let heavy = "test('reads', async ({ store }) => {\n" +
      '  for (let i = 0; i < 20; i++) {\n' +
      '    let eid = crypto.randomUUID()\n' +
      "    await store.apply([{ entity: { eid }, doc: { title: 'Row ' + i } }])\n" +
      '  }\n})'
    let slower = await deploy(heavy)
    match(
      slower.text,
      /a_test.ts \/ reads ran \d+ SQL statements .* past twice/,
    )
    match(JSON.stringify(k.reported), /reads ran \d+ SQL statements/)
    let again = await deploy(heavy + ' ')
    equal(/past twice/.test(again.text), false, again.text)
  } finally {
    await k.stop()
  }
})

// A release goes live while its own tests run, which moves the revision the
// store holds past the one those tests' requests carry.
test("a test's made-up people keep their standing while the app changes", async () => {
  let { bindings } = testing()
  let run = bindings.CODE_MODE, meanwhile = async () => {}
  bindings.CODE_MODE = async (...asked) => {
    await meanwhile()
    return await run(...asked)
  }
  let rpc = servingCopy()
  let k = await fresh({
    ...bindings,
    SERVING_COPY: { idFromName: (name: string) => name, get: () => rpc },
  })
  try {
    let agent = connector(k, k.owner.cookie)
    let space = k.owner.name, app = 'late'
    await agent.tool('app_new', {
      space,
      slug: app,
      title: 'Late',
      blank: true,
    })
    await agent.tool('app_set', { space, app, access: 'private' })
    await agent.tool('app_files', {
      space,
      app,
      files: [{ path: 'index.html', content: '<p>late</p>' }, {
        path: 'a_test.js',
        content: `test('made-up people read', async ({ as, role }) => {
          await role('reader', { level: 'viewer' })
          for (let name of ['owner', 'reader']) {
            let who = await as({ role: name })
            let r = await who.fetch('api/query?q=.doc')
            if (!r.ok) throw Error(name + ': ' + await r.text())
          }
        })`,
      }],
    })
    meanwhile = async () => {
      await agent.tool('app_set', { space, app, title: 'Later' })
      await agent.tool('graph_query', { q: `.in=${space}/${app}&.doc` })
    }
    let out = await agent.answer('app_test', { space, app })
    equal([out.value?.passed, out.value?.failed], [1, 0], out.text)
  } finally {
    await k.stop()
  }
})
