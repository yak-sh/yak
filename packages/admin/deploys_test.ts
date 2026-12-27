// The deploy history's pure seams: how Wrangler's JSON joins uploads to
// commits, where a data boundary is, and which version a rollback may land on.
import * as io from '@yaks/file/io'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert'
import { Interrupted } from '@yaks/tools/errors'
import { GatewayUnavailable } from './gateway.ts'
import { Refused } from './refusal.ts'
import {
  answering,
  besideVersion,
  boundaries,
  type Commit,
  commitsIn,
  compilerProtocolAt,
  compilerProtocolIn,
  compilerRefusal,
  current,
  type Deploy,
  type Deployment,
  deploymentReport,
  deploys,
  deploysIn,
  marksIn,
  probed,
  rollbackTarget,
  rowsIn,
  runningOf,
  servedWith,
  type Sources,
  table,
  type Version,
  wrangler,
} from './deploys.ts'

let at = (n: number) => new Date(n * 1000).toISOString()
let commit = (n: number): Commit => ({
  sha: String(n).repeat(40),
  at: at(n),
  subject: `change ${n}`,
})
let version = (n: number, message?: string): Version => ({
  id: `v${n}`,
  metadata: { created_on: at(n + 0.5) },
  annotations: message ? { 'workers/message': message } : {},
})
let deployment = (n: number, ...ids: string[]): Deployment => ({
  id: `d${n}`,
  created_on: at(n),
  versions: ids.map((id) => ({ version_id: id, percentage: 100 / ids.length })),
})
let deploy = (
  n: number,
  marks: string[],
  over: Partial<Deploy> = {},
): Deploy => ({
  id: `v${n}`,
  created: at(n),
  first: at(n),
  last: at(n),
  commit: commit(n),
  estimated: false,
  marks,
  live: 0,
  boundary: [],
  ...over,
})

let uploadedVersions = rowsIn<Version>(
  JSON.parse(JSON.stringify([
    version(1, `${commit(1).sha} change 1`),
    version(2),
    version(3, 'abcdef12 commit absent locally'),
  ])),
  'versions',
)
let uploadedHistory = rowsIn<Deployment>({
  result: { deployments: [deployment(8, 'v1', 'v2'), deployment(4, 'v1')] },
}, 'deployments')
let uploadLog = commitsIn(
  [commit(2), commit(1)].map((c) => `${c.sha}\t${c.at}\t${c.subject}`).join(
    '\n',
  ),
)
test('Wrangler JSON joins uploads to named commits and the latest traffic deployment', () => {
  let rows = deploysIn(uploadedVersions, uploadedHistory, uploadLog)
  assertEquals(
    rows.map((r) => [r.id, r.commit?.sha, r.estimated, r.first, r.live]),
    [
      ['v3', 'abcdef12', false, undefined, 0],
      ['v2', commit(2).sha, true, at(8), 50],
      ['v1', commit(1).sha, false, at(4), 50],
    ],
  )
  assertEquals(rows[2].last, at(8))
  assertEquals(
    rowsIn({ result: { items: uploadedVersions } }, 'versions'),
    uploadedVersions,
  )
  assertThrows(() => rowsIn({ success: false }, 'versions'), Error, 'JSON')
  let shown = table(rows)
  assert(shown.includes('22222222~'))
  assert(shown.includes('(never deployed)'))
  assert(shown.includes('50%'))
})

test('migration markers are read from MARKS declarations, including the first pass', () => {
  let source = `
    export let MARK = 'yak/store/packages/1'
    export const HANDLED = 'yak/store/handle/5'
    export let UNUSED = 'yak/store/unused/6'
    // export let MARKS = [UNUSED]
    export let MARKS = [MARK, HANDLED,]
  `
  assertEquals(marksIn(source), ['yak/store/packages/1', 'yak/store/handle/5'])
  assertEquals(marksIn("export let MARK = 'yak/store/packages/1'"), [
    'yak/store/packages/1',
  ])
  assertEquals(
    marksIn(source.replace('MARK, HANDLED,', 'MARK, MISSING,')),
    null,
  )
  assertEquals(marksIn('export let MARKS = generated()'), null)
})

test('explicit rollback boundaries exclude status markers and fail closed', () => {
  let source = `
    export let MARK = 'yak/store/packages/1'
    export let REFUSED = 'yak/store/refused/6'
    export let MARKS = [MARK, REFUSED]
    export let BOUNDARIES = [MARK]
  `
  assertEquals(marksIn(source), ['yak/store/packages/1'])
  assertEquals(
    marksIn(source.replace('BOUNDARIES = [MARK]', 'BOUNDARIES = []')),
    [],
  )
  for (
    let expression of [
      'generated()',
      '[MISSING]',
      '[MARK].concat([REFUSED])',
      '[...MARKS]',
    ]
  ) {
    assertEquals(
      marksIn(
        source.replace('BOUNDARIES = [MARK]', `BOUNDARIES = ${expression}`),
      ),
      null,
    )
  }
  assertEquals(
    marksIn(source.replace('MARKS = [MARK, REFUSED]', 'MARKS = generated()')),
    ['yak/store/packages/1'],
  )
  assertEquals(marksIn(source.replace('export let BOUNDARIES = [MARK]', '')), [
    'yak/store/packages/1',
    'yak/store/refused/6',
  ])
})

test('a gradual deploy can roll back to its prior version while that version still serves traffic', () => {
  let rows = deploysIn(
    [version(1, commit(1).sha), version(2, commit(2).sha)],
    [deployment(3, 'v1'), deployment(4, 'v1', 'v2')],
    [commit(1), commit(2)],
  ).map((r) => ({ ...r, marks: ['one'] }))
  assertEquals(rollbackTarget(boundaries(rows)).id, 'v1')
  rows = rows.map((r) => ({ ...r, prior: 50 }))
  assertThrows(
    () => rollbackTarget(boundaries(rows)),
    Refused,
    'name one version explicitly',
  )
})

test('a two-phase deploy rolls back one commit through either activation', () => {
  let versions = [
    version(1, commit(1).sha),
    version(2, commit(1).sha),
    version(3, commit(2).sha),
    version(4, commit(2).sha),
  ]
  let history = [
    deployment(5, 'v1'),
    deployment(6, 'v2'),
    deployment(7, 'v3'),
    deployment(8, 'v4'),
  ]
  for (let count of [3, 4]) {
    let rows = boundaries(
      deploysIn(versions, history.slice(0, count), [commit(1), commit(2)])
        .map((r) => ({ ...r, marks: ['one'] })),
    )
    assertEquals(rollbackTarget(rows).id, 'v2')
    assertEquals(rollbackTarget(rows, 'v3').id, 'v3')
    assertEquals(
      rollbackTarget(rows.map((r) => ({ ...r, prior: undefined }))).id,
      'v2',
    )
  }
})

test('sibling versions in a prior gradual deployment are one rollback commit', () => {
  let rows = boundaries([
    deploy(4, ['one'], { live: 100 }),
    deploy(3, ['one'], { commit: commit(2), prior: 50 }),
    deploy(2, ['one'], { prior: 50 }),
    deploy(1, ['one']),
  ])
  assertEquals(rollbackTarget(rows).id, 'v3')
})

test('a sibling activation cannot hide a migration boundary or missing prior commit', () => {
  let rows = boundaries([
    deploy(3, ['one', 'two'], { commit: commit(2), live: 100 }),
    deploy(2, ['one', 'two'], { prior: 100 }),
    deploy(1, ['one']),
  ])
  assertThrows(() => rollbackTarget(rows), Refused, 'data moved')
  assertThrows(() => rollbackTarget(rows.slice(0, 2)), Refused, 'names 0')
  assertEquals(rollbackTarget(rows, 'v2').id, 'v2')
})

test('boundaries survive rollback and unserved uploads do not move data', () => {
  let rows = boundaries([
    deploy(4, ['one', 'two', 'three'], { first: undefined, last: undefined }),
    deploy(3, ['one', 'two']),
    deploy(2, ['one'], { live: 100, last: at(5) }),
    deploy(1, ['one']),
  ])
  assertEquals(rows.map((r) => r.boundary), [[], ['two'], [], ['one']])
  assertEquals(rows[3].refusal, 'no rollback: data moved (two)')
  assertEquals(rows[2].refusal, 'no rollback: data moved (two)')
  assertEquals(rows[1].refusal, undefined)
  assertEquals(rows[0].refusal, 'no rollback: version never deployed')
  assert(table(rows).includes('── data boundary: two'))
  assert(
    table(rows).includes('one (at or before the first retained deployment)'),
  )
  assertThrows(() => rollbackTarget(rows), Refused, 'data moved')
  assertEquals(rollbackTarget(rows, 'v3').id, 'v3')
  assertThrows(() => rollbackTarget(rows, 'v1'), Refused, 'data moved')
  assertThrows(() => rollbackTarget(rows, 'v'), Refused, 'names 4')
})

test('a repeated rollback steps further back, never to the version it left', () => {
  // v3 broke; the first rollback served v2 again, so v3 is now the prior
  // deployment and the most recently served one.
  let rows = boundaries([
    deploy(3, ['one'], { last: at(5), prior: 100 }),
    deploy(2, ['one'], { live: 100, last: at(6) }),
    deploy(1, ['one']),
  ])
  assertEquals(rollbackTarget(rows).id, 'v1')
  assertEquals(rollbackTarget(rows, 'v3').id, 'v3')
})

test('a version is named by its UUID or as a table shows it', () => {
  let id = '4edbff33-3a1c-4c3e-9a51-0d2f7e1a6b10'
  let rows = boundaries([deploy(2, ['one'], { live: 100 }), {
    ...deploy(1, ['one']),
    id,
  }])
  for (let want of [id, '4edbff33', '#4edbff333a', '4EDBFF333A1C']) {
    assertEquals(rollbackTarget(rows, want).id, id)
  }
})

test('later code that drops a served marker remains unsafe despite a newer upload time', () => {
  let rows = boundaries([
    deploy(4, ['one'], { live: 100 }),
    deploy(3, ['one', 'two']),
    deploy(2, ['one', 'two']),
    deploy(1, ['one']),
  ])
  assertEquals(rows[0].refusal, 'no rollback: data moved (two)')
  assertEquals(rows[1].boundary, [])
  assertEquals(rows[2].boundary, ['two'])
  assertEquals(rows[2].refusal, undefined)
})

test('a secret change carries the commit it copied however many deploys follow', () => {
  let secret = {
    ...version(2),
    annotations: { 'workers/triggered_by': 'secret' },
  }
  let later = [3, 4, 5, 6, 7, 8, 9]
  let named = (n: number) => version(n, `${commit(n).sha} change ${n}`)
  // Wrangler's history has aged out the deployment that served v1.
  let history = [2, ...later].map((n) => deployment(n + 0.5, `v${n}`))
  let rows = (versions: Version[]) =>
    boundaries(
      deploysIn(versions, history, [1, ...later].map(commit))
        .map((r) => ({ ...r, marks: [] })),
    ).map((r) => [r.id, r.commit?.sha, r.estimated, r.refusal])
  assertEquals(rows([named(1), secret, ...later.map(named)]).at(-2), [
    'v2',
    commit(1).sha,
    false,
    undefined,
  ])
  // v1 has aged out of the uploads too: v2 copied code older than every one
  // retained, which blocks no rollback but its own.
  assertEquals(
    rows([secret, ...later.map(named)]).filter((r) => r[3]),
    [[
      'v2',
      commit(1).sha,
      true,
      'no rollback: commit inferred by time; version messages required',
    ]],
  )
})

test('rollback fails closed for unknown migration sources or time-inferred commits', () => {
  for (let over of [{ marks: null }, { estimated: true }]) {
    let rows = boundaries([deploy(2, ['one'], over), deploy(1, ['one'])])
    assert(rows.every((r) => r.refusal?.startsWith('no rollback:')))
    assertThrows(() => rollbackTarget(rows, 'v1'), Refused)
  }
  assertEquals(boundaries([deploy(1, [])])[0].refusal, undefined)
  assertEquals(rollbackTarget(boundaries([deploy(1, [])]), 'v1').id, 'v1')
})

test('the compiler protocol is read where each commit keeps its compile step', async () => {
  let sends = "headers: { 'x-yak-compiler-job': '1' }"
  let at = (files: Record<string, string>) =>
    compilerProtocolAt((path) => Promise.resolve(files[path]))
  let now = 'packages/esbuild/host/app-compiler.ts'
  let before = 'workers/yak/esbuild.ts'
  assertEquals(await at({ [now]: sends, [before]: 'binding' }), '1')
  assertEquals(await at({ [before]: sends }), '1')
  assertEquals(await at({}), null)
  // This checkout's own compile step, so moving it again fails here.
  let root = new URL('../../', import.meta.url)
  assertEquals(
    compilerRefusal(
      await compilerProtocolAt((path) =>
        Deno.readTextFile(new URL(path, root)).catch(() => undefined)
      ),
    ),
    undefined,
  )
})

test('kernel rollback preserves the serving compiler protocol', () => {
  let legacy = compilerProtocolIn(
    "headers: { 'content-type': 'application/json' }",
  )
  let current = compilerProtocolIn("headers: { 'x-yak-compiler-job': '1' }")
  let unknown = compilerProtocolIn("headers: { 'x-yak-compiler-job': VERSION }")
  let rows = [deploy(2, [], { live: 100 }), deploy(1, [])]
  let guarded = (target: string | null) =>
    rows.map((r) => ({
      ...r,
      refusal: compilerRefusal(r.live ? current : target, current),
    }))
  assertThrows(
    () => rollbackTarget(guarded(legacy)),
    Refused,
    'compiler protocol changed',
  )
  assertThrows(
    () => rollbackTarget(guarded(unknown)),
    Refused,
    'compiler protocol unknown',
  )
  assertEquals(rollbackTarget(guarded(current)).id, 'v1')
  assert(compilerRefusal(legacy)?.includes('compiler protocol changed'))
  assertEquals(compilerRefusal(current), undefined)
  assertEquals(
    compilerRefusal(current, null),
    'no rollback: compiler protocol unknown',
  )
})

test('main history keeps a data boundary after Wrangler ages its deployment out', () => {
  let rows = [deploy(9, ['one'], { live: 100 }), deploy(8, ['one'])]
  let guarded = boundaries(rows, ['one', 'two'])
  assertEquals(guarded.map((r) => r.refusal), [
    'no rollback: data moved (two)',
    'no rollback: data moved (two)',
  ])
  assertThrows(() => rollbackTarget(guarded), Refused, 'data moved')
  assert(boundaries(rows, null).every((r) => r.refusal?.includes('unknown')))
})

let NEW = 'a'.repeat(40), OLD = 'b'.repeat(40)
let source = (...marks: string[]) =>
  `let BOUNDARIES = [${marks.map((m) => `'yak/store/${m}'`).join(', ')}]\n`

// A box's sources in memory: what Cloudflare lists, main's log and its files.
let box = (o: {
  versions: Version[]
  deployments: Deployment[]
  aged?: Version[]
  files?: Record<string, string>
  tree?: string
  shallow?: boolean
}) => {
  let reads: string[][] = []
  let from: Sources = {
    ask: (path) =>
      Promise.resolve(
        path.startsWith('/versions?')
          ? { items: o.versions }
          : path == '/deployments'
          ? { deployments: o.deployments }
          : o.aged?.find((v) => path == `/versions/${v.id}`),
      ),
    run: (args) =>
      Promise.resolve(
        args[0] == 'rev-parse'
          ? String(!!o.shallow)
          : args[0] == 'ls-tree'
          ? o.tree ?? ''
          : args.includes('--')
          ? [NEW, OLD].join('\n')
          : [`${NEW}\t${at(2)}\tnew`, `${OLD}\t${at(1)}\told`].join('\n'),
      ),
    read: (specs) => {
      reads.push(specs)
      return Promise.resolve(
        specs.map((s) =>
          o.files?.[s] == null
            ? undefined
            : new TextEncoder().encode(o.files[s])
        ),
      )
    },
  }
  return { from, reads }
}
let two = {
  versions: [version(2, `${NEW} new`), version(1, `${OLD} old`)],
  deployments: [deployment(2, 'v2'), deployment(1, 'v1')],
}
let migrate = (sha: string) => `${sha}:workers/yak/migrate.ts`
let compiler = (sha: string) => `${sha}:packages/platform/app-compiler.ts`
let ask1 = `{ 'x-yak-compiler-job': '1' }`

test('the deployment history reads its files in two git runs, however many commits', async () => {
  let { from, reads } = box({
    ...two,
    files: {
      [migrate(NEW)]: source('one'),
      [migrate(OLD)]: source('one'),
      [compiler(NEW)]: ask1,
      [compiler(OLD)]: ask1,
    },
  })
  assertEquals(
    (await deploys(from)).map((r) => [r.id, r.commit?.subject, r.refusal]),
    [['v2', 'new', undefined], ['v1', 'old', undefined]],
  )
  assertEquals(reads.length, 2)
})

test('rollback retains boundaries across the move into @yaks/admin', async () => {
  let { from } = box({
    ...two,
    files: {
      [`${NEW}:packages/admin/migration-boundaries.ts`]: source('one', 'two'),
      [migrate(OLD)]: source('one'),
      [compiler(NEW)]: ask1,
      [compiler(OLD)]: ask1,
    },
  })
  let [current, older] = await deploys(from)
  assertEquals(current.marks, ['yak/store/one', 'yak/store/two'])
  assertEquals(older.marks, ['yak/store/one'])
  assertEquals(older.refusal, 'no rollback: data moved (yak/store/two)')
})

test('a commit before migrate.ts has no passes, and one git cannot read is unknown', async () => {
  let files = { [migrate(NEW)]: source('one') }
  let marks = async (tree: string) =>
    (await deploys(box({ ...two, files, tree }).from))[1].marks
  assertEquals([await marks(''), await marks('100644 blob')], [[], null])
})

test('a shallow history proves no rollback safe', async () => {
  let { from } = box({
    ...two,
    shallow: true,
    files: { [migrate(NEW)]: source(), [migrate(OLD)]: source() },
  })
  assertEquals((await deploys(from)).map((r) => r.refusal), [
    'no rollback: migration history unknown',
    'no rollback: migration history unknown',
  ])
})

test('the history keeps ten uploads and every version a deployment serves', async () => {
  let { from } = box({
    versions: Array.from({ length: 30 }, (_, i) => version(i + 10)),
    deployments: [deployment(50, 'v12'), deployment(49, 'v1')],
    aged: [version(1)],
  })
  assertEquals((await deploys(from)).map((r) => r.id), [
    ...Array.from({ length: 10 }, (_, i) => `v${39 - i}`),
    'v12',
    'v1',
  ])
})

let outage =
  '✘ [ERROR] Received a malformed response from the API\n\n  no healthy upstream\n  GET /accounts/a/workers/scripts/yak/versions?deployable=true -> 503 Service Unavailable'

let wrangled = (codes: number[]) => {
  let runs = 0, waits: number[] = []
  let read = wrangler(
    '/repo',
    ['versions', 'list', '--json'],
    new AbortController().signal,
    {
      run: () => {
        let code = codes[runs++]
        return Promise.resolve({
          code,
          output: code ? outage : '',
          stdout: '[]',
        })
      },
      wait: (ms) => (waits.push(ms), Promise.resolve()),
    },
  )
  return { read, runs: () => runs, waits }
}

test('a passing Cloudflare API outage is waited out, not reported', async () => {
  let w = wrangled([1, 1, 0])
  assertEquals(await w.read, '[]')
  assertEquals({ runs: w.runs(), waits: w.waits }, {
    runs: 3,
    waits: [1000, 2000],
  })
})

test('a lasting Cloudflare API outage still fails the read', async () => {
  let w = wrangled([1, 1, 1, 0])
  await assertRejects(() => w.read, Error, '503 Service Unavailable')
  assertEquals(w.runs(), 3)
})

test("a 500 behind Cloudflare's 10013 is known by Wrangler's log and retried", async () => {
  let runs = 0
  let read = wrangler(
    '/repo',
    ['deployments', 'list', '--json'],
    new AbortController().signal,
    {
      run: async (_cwd, _cmd, _args, _stopping, env = {}) => {
        if (runs++) return { code: 0, output: '', stdout: '[]' }
        await io.writeTextFile(
          env.WRANGLER_LOG_PATH,
          '-- START CF API RESPONSE: Internal Server Error 500\n',
        )
        return {
          code: 1,
          output:
            '✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak/deployments) failed.\n\n  An unknown error has occurred. [code: 10013]',
          stdout: '',
        }
      },
      wait: () => Promise.resolve(),
    },
  )
  assertEquals(await read, '[]')
  assertEquals(runs, 2)
})

test('a permanent Wrangler failure is not retried', async () => {
  let runs = 0
  await assertRejects(() =>
    wrangler('/repo', ['deployments', 'list'], new AbortController().signal, {
      run:
        () => (runs++,
          Promise.resolve({ code: 1, output: 'Not logged in.', stdout: '' })),
      wait: () => Promise.resolve(),
    })
  )
  assertEquals(runs, 1)
})

test('a gateway serving an old kernel is distinguished from a newer promotion', () => {
  let report = table([deploy(2, [], { live: 100 }), deploy(1, [])], {
    kernel: 'v1',
    front: 'f2',
    at: at(3),
  })
  assert(report.includes('kernel v1, front f2'))
  assert(
    report.includes('Gateway differs from the promoted kernel deployment.'),
  )
  assert(/v1\s+served\s+—/.test(report))
  assert(/v2\s+—\s+100%/.test(report))
  assert(!/v2\s+served/.test(table([deploy(2, [], { live: 100 })])))
})

test('an unreachable gateway does not discard promotion history or claim what serves', async () => {
  let rows = [deploy(2, [], { live: 100 }), deploy(1, [])]
  let outage = new GatewayUnavailable(Error('connection timed out'))
  let reported: Error[] = []
  let result = await deploymentReport(
    Promise.resolve(rows),
    Promise.reject(outage),
    (error) => {
      reported.push(error)
      return Promise.reject(Error('tracker unavailable'))
    },
  )
  assert(result.includes('Gateway not observed (unreachable)'))
  assert(/v2\s+—\s+100%/.test(result))
  assert(!/v[12]\s+served/.test(result))
  assertEquals(reported, [outage])
})

test('an interrupted deploy listing does not return a partial report', async () => {
  await assertRejects(
    () =>
      deploymentReport(
        Promise.resolve([deploy(2, [], { live: 100 })]),
        Promise.reject(new Interrupted('the gateway read was interrupted')),
      ),
    Interrupted,
  )
})

// The gateway serves v1, then v2 (unlisted until the history is read again),
// unreachable once between; a commit is carried by v2 alone.
test('live waits in one call until the served version carries the commit', async () => {
  let looks = ['v1', 'down', 'v2']
  let reads = 0
  let waited = 0
  let wait = (ms: number) => Promise.resolve(void (waited += ms))
  let run = (until: number) =>
    servedWith({
      history: () =>
        Promise.resolve(
          reads++ ? [deploy(1, []), deploy(2, [])] : [deploy(1, [])],
        ),
      observe: () => {
        let kernel = looks.shift() ?? 'v1'
        return kernel == 'down'
          ? Promise.reject(new GatewayUnavailable('down'))
          : Promise.resolve({ kernel, front: 'f', at: at(9) })
      },
      carries: (sha) => Promise.resolve(sha == commit(2).sha),
      wait,
      until,
      now: () => waited,
      every: 10,
    })
  let got = await run(100)
  assertEquals([got.live, reads, waited], [true, 2, 20])
  assertEquals((await run(25)).live, false)
})

// The version being left still answers, or fails, for a while after a rollback.
let answered = (...looks: string[]) => {
  let waited = 0
  let done = answering('v1', {
    observe: () => {
      let kernel = looks.length > 1 ? looks.shift()! : looks[0]
      return kernel == 'broken'
        ? Promise.reject(Error('Public gateway version: HTTP 500'))
        : Promise.resolve({ kernel, front: 'f', at: at(9) })
    },
    wait: (ms) => Promise.resolve(void (waited += ms)),
    within: 30,
    now: () => waited,
    every: 10,
  })
  return { done, waited: () => waited }
}

test('a rollback is probed only once its own version answers', async () => {
  let a = answered('v2', 'broken', 'v1')
  await a.done
  assertEquals(a.waited(), 20)
})

test('a rollback never seen serving says what answered instead', async () => {
  await assertRejects(() => answered('v2').done, Error, 'still answers from v2')
  await assertRejects(() => answered('broken').done, Error, 'HTTP 500')
})

// A commit that changes only what an object host runs deploys the serving
// kernel version again, and only that deployment names it.
test('a commit deployed over an unchanged kernel version is live', async () => {
  let named = (n: number, id: string, by = 'deployment'): Deployment => ({
    ...deployment(n, id),
    annotations: {
      'workers/message': `${commit(n).sha} change ${n}`,
      'workers/triggered_by': by,
    },
  })
  let made = [version(1, `${commit(1).sha} change 1`)]
  let run = (...histories: Deployment[][]) => {
    let waited = 0
    return servedWith({
      history: () =>
        Promise.resolve(
          deploysIn(
            made,
            histories.length > 1 ? histories.shift()! : histories[0],
            [commit(1), commit(2)],
          ),
        ),
      observe: () => Promise.resolve({ kernel: 'v1', front: 'f', at: at(9) }),
      carries: (sha) => Promise.resolve(sha == commit(2).sha),
      wait: (ms) => Promise.resolve(void (waited += ms)),
      until: 30,
      now: () => waited,
      every: 10,
    })
  }
  let before = [named(1, 'v1')]
  assertEquals((await run(before, [...before, named(2, 'v1')])).live, true)
  assertEquals((await run(before)).live, false)
  assertEquals((await run([...before, named(2, 'v1', 'rollback')])).live, false)
})

test("a store's version is read beside the one its host now serves", async () => {
  let made = (id: string, sha: string) =>
    [`/versions/${id}`, {
      id,
      annotations: { 'workers/message': `inputs:x\n${sha}` },
    }] as const
  let answers = new Map<string, unknown>([
    ['/deployments', {
      deployments: [deployment(2, 'v2'), deployment(1, 'v1')],
    }],
    made('v1', OLD),
    made('v2', NEW),
  ])
  let ask = (path: string) => Promise.resolve(answers.get(path))
  let behind = await runningOf(ask, 'v1')
  assertEquals(behind, {
    version: 'v1',
    commit: OLD,
    deployed: 'v2',
    deployedCommit: NEW,
  })
  assertEquals(current(behind), false)
  assertEquals(current(await runningOf(ask, 'v2')), true)
})

test('a rollback finds what each other Worker served beside its version', () => {
  let put = (n: number, id: string, message = `${commit(n).sha} change`) => ({
    ...deployment(n, id),
    annotations: { 'workers/message': message },
  })
  // Each host goes live just before the kernel; 5 broke, 6 rolled it back.
  let kernel = [
    put(2, 'k1'),
    put(4, 'k2'),
    put(6, 'k1', 'yaks.app emergency rollback to abc'),
  ]
  let store = [put(1, 's1'), put(3, 's2')]
  assertEquals(besideVersion('k1', kernel, store), 's1')
  assertEquals(besideVersion('k2', kernel, store), 's2')
  assertEquals(besideVersion('k1', kernel, [put(3, 's2')]), undefined)
  assertEquals(besideVersion('k9', kernel, store), undefined)
})

test('a rollback believes a failed probe only when it keeps failing', async () => {
  let asked = async (...codes: number[]) => {
    let { code } = await probed(
      () => Promise.resolve({ code: codes.shift()!, said: '' }),
      () => Promise.resolve(),
      3,
    )
    return [code, codes.length]
  }
  assertEquals(await asked(1, 0, 0), [0, 1])
  assertEquals(await asked(1, 1, 1), [1, 0])
})
