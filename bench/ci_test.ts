// The CI watcher (ci.ts) over runs on main: which red runs it reports, and
// what it blames each failure on.
import { equal, test } from '@yaks/testing'
import {
  type Doors,
  predates,
  reporting,
  type Run,
  type State,
  watch,
} from './ci.ts'

let CONCLUSION: Record<string, string> = {
  ok: 'success',
  cancelled: 'cancelled',
  skipped: 'skipped',
  red: 'failure',
}

let NONE: State = { seen: {}, red: {} }

let run = (id: number, conclusion: string, headSha = 'abc'): Run => ({
  databaseId: id,
  conclusion,
  displayTitle: headSha,
  headSha,
  url: `run/${id}`,
})

// Each tick finishes the runs it lists, oldest first, each by its id's
// order: `ok`, `cancelled` or `red`, on the commit of the same letter as its
// id (1 is a, 2 is b). GitHub lists the newest `listed`. Says the ids
// reported, tick by tick, unless `report` is given.
let play = async (
  ticks: string[][],
  { listed = Infinity, report }: {
    listed?: number
    report?: Parameters<typeof watch>[3]
  } = {},
) => {
  let all: Run[] = [], state = NONE, reported: number[] = []
  for (let tick of ticks) {
    for (let kind of tick) {
      let id = all.length + 1
      all.push(run(id, CONCLUSION[kind], String.fromCharCode(96 + id)))
    }
    state = await watch(
      ['gate'],
      state,
      () => Promise.resolve(all.toReversed().slice(0, listed)),
      report ?? ((_, run, __, blamed) => {
        reported.push(run.databaseId)
        return Promise.resolve(blamed)
      }),
    )
  }
  return reported
}

test('a newer success suppresses older failures in the same poll', async () => {
  equal(await play([['red', 'ok']]), [])
  equal(await play([['red', 'ok', 'red']]), [3])
  equal(await play([['red', 'ok', 'cancelled', 'skipped']]), [])
})

test('each red run is reported once, however many polls see it', async () => {
  equal(await play([['red'], [], ['cancelled', 'skipped'], ['ok'], []]), [1])
  equal(await play([['red', 'red'], [], ['ok', 'red'], []]), [1, 2, 4])
})

test('a red run that finishes after a newer one was cancelled is still reported', async () => {
  let reported: number[] = [], state = NONE
  // Run 2 waits behind run 1 and is cancelled when run 3 replaces it.
  for (
    let rows of [
      [run(2, 'cancelled')],
      [run(2, 'cancelled'), run(1, 'failure')],
      [run(3, 'cancelled'), run(2, 'cancelled'), run(1, 'failure')],
      [run(3, 'cancelled'), run(2, 'cancelled')],
    ]
  ) {
    state = await watch(
      ['gate'],
      state,
      () => Promise.resolve(rows),
      (_, r) => {
        reported.push(r.databaseId)
        return Promise.resolve({})
      },
    )
  }
  equal(reported, [1])
  equal([state.seen.gate, state.red.gate?.last.databaseId], [1, 1])
})

test('a success in one workflow does not suppress another workflow failing', async () => {
  let reported: string[] = []
  let rows = {
    gate: [run(3, 'success'), run(1, 'failure')],
    publish: [run(2, 'failure')],
  }
  let state = await watch(
    ['gate', 'publish'],
    NONE,
    (workflow) => Promise.resolve(rows[workflow as keyof typeof rows]),
    (workflow, _, __, blamed) => {
      reported.push(workflow)
      return Promise.resolve(blamed)
    },
  )
  equal(reported, ['publish'])
  equal(state.seen, { gate: 3, publish: 2 })
})

test('a listing older than the newest run seen reports nothing', async () => {
  let reported: number[] = []
  let report = (_: string, run: Run) => {
    reported.push(run.databaseId)
    return Promise.resolve({})
  }
  let nine = { seen: { gate: 9 }, red: {} }
  let state = await watch(
    ['gate'],
    nine,
    () => Promise.resolve([run(2, 'failure'), run(1, 'failure')]),
    report,
  )
  equal([reported, state.seen], [[], { gate: 9 }])
  state = await watch(
    ['gate'],
    nine,
    () => Promise.resolve([run(9, 'success'), run(10, 'failure')]),
    report,
  )
  equal([reported, state.seen], [[10], { gate: 10 }])
})

test('a failure on a commit before its resolution’s fix is explained by it', async () => {
  // Main is a line of commits a → b → c; the bug was resolved with fix b.
  let line = ['a', 'b', 'c']
  let has = (commit: string, fix: string) =>
    Promise.resolve(line.indexOf(commit) >= line.indexOf(fix))
  let fixed = (fix?: string) => (sha: string) =>
    predates(() => Promise.resolve(fix), has)('f', run(1, 'failure', sha))
  equal(await Promise.all(line.map(fixed('b'))), [true, false, false])
  equal(await fixed()('a'), false)
})

// Reports through `reporting`, whose doors answer from `logs` (the failing
// tests of a run by id, each `name file`; none for a failed step that names
// none, and a run left out has no failed step), `commits` (each commit's
// paths) and `fix` (a fault's resolution); b was landed by session s for task
// t. The log of each run in `unread` fails its first read, and each run in
// `stopped` was cancelled rather than failed. Given `red`, a test can be run at
// a commit, and fails at those `red` names. `errors` is what the runner
// printed under a test. Says each report's message, and the last one's context
// in `context` and its cause in `cause`.
let context: Record<string, unknown> = {}
let cause: unknown
// How many module graphs were being read at once, at most.
let open = 0, most = 0
let told = async (
  ticks: string[][],
  logs: Record<number, string[]>,
  commits: Record<string, string[]>,
  {
    listed = Infinity,
    fix = {} as Record<string, string>,
    imports = {} as Record<string, string[]>,
    unread = [] as number[],
    stopped = [] as number[],
    red = undefined as Record<string, string[]> | undefined,
    errors = {} as Record<string, string[]>,
  } = {},
) => {
  let sent: string[] = [], order = Object.keys(commits), tried = new Set()
  let doors: Doors = {
    // Each test fails at the commits `red` names for it.
    probe: red &&
      (() => (sha, them) =>
        Promise.resolve(them.filter((f) => red[f.name]?.includes(sha)))),
    // Each run has one job, of the run's id.
    jobs: ({ databaseId: id }) =>
      Promise.resolve([{
        id,
        conclusion: 'failure',
        steps: [
          { name: 'checkout', conclusion: 'success' },
          ...logs[id] || unread.includes(id)
            ? [{ name: 'tests', conclusion: 'failure' }]
            : [],
          ...stopped.includes(id)
            ? [{ name: 'tests', conclusion: 'cancelled' }]
            : [],
        ],
      }]),
    log: ({ id }) =>
      unread.includes(id) && !tried.has(id)
        ? (tried.add(id), Promise.reject(new Error('gh 502')))
        : Promise.resolve(
          (logs[id] ?? []).map((t) => {
            let [name, file] = t.split(' ')
            return [`${name} => ./${file}:3:1`, ...errors[name] ?? []]
              .map((l) => `2026-11-06T10:58:20.1234567Z ${l}\n`).join('')
          }).join(''),
        ),
    imports: async (file) => {
      most = Math.max(most, ++open)
      await Promise.resolve()
      open--
      if (file in imports) return imports[file]
      throw new Error('no module graph')
    },
    history: (from, to) =>
      Promise.resolve(
        order.slice(
          from ? order.indexOf(from) + 1 : order.indexOf(to),
          order.indexOf(to) + 1,
        )
          .toReversed()
          .map((sha) => `\0${sha}\t${sha}\n\n${commits[sha].join('\n')}\n`)
          .join(''),
      ),
    landed: (sha) =>
      Promise.resolve(sha == 'b' ? { session: 's', task: 't' } : {}),
    fixOf: (fault) => Promise.resolve(fix[fault]),
    has: (commit, fix) =>
      Promise.resolve(order.indexOf(commit) >= order.indexOf(fix)),
    send: (error, said) => {
      sent.push(error.message)
      context = said
      cause = error.cause
      return Promise.resolve()
    },
  }
  await play(ticks, { listed, report: reporting(doors) })
  return sent
}

test('a red run names what failed and the commit that broke it, of those since the run before', async () => {
  // a is green; b touches w/, c touches p/, and the gate is red at c.
  equal(
    await told([['ok', 'cancelled', 'red']], { 3: ['lens w/lens_test.ts'] }, {
      a: [],
      b: ['w/x.ts'],
      c: ['p/y.ts'],
    }, { red: { lens: ['b', 'c'] } }),
    ['gate failed on main: lens (w/lens_test.ts); since b (b) run/3; it passes on the commit before'],
  )
  equal(context, {
    fault: 'ci failed: gate since b',
    commit: 'c',
    during: { kind: 'ci', session: 's', entity: 't' },
    tags: { job: 'ci', workflow: 'gate', since: 'b' },
  })
})

test('a red run’s report carries each failure’s error as its cause', async () => {
  let commits = { a: [], b: ['w/x.ts'] }
  let logs = { 2: ['lens w/lens_test.ts', 'cog w/cog_test.ts'] }
  await told([['ok', 'red']], logs, commits, {
    errors: {
      lens: ['\x1b[31mAssertionError\x1b[0m: not equal', '', '-   1', '+   2'],
      cog: ['Error: no', '', 'FAILED | 3 passed | 2 failed (1s)', 'later'],
    },
  })
  equal(
    cause,
    'lens\nAssertionError: not equal\n\n-   1\n+   2\n\ncog\nError: no',
  )
  await told([['ok', 'red']], logs, commits)
  equal(cause, undefined)
})

test('a breakage is blamed once, however long main stays red, and a new one is a bug of its own', async () => {
  // GitHub lists two runs, so from the second tick on it never reaches a,
  // the green. lens breaks at b and stays broken; cog breaks at d.
  let sent = await told(
    [['ok', 'red'], ['cancelled', 'red'], ['cancelled', 'red']],
    {
      2: ['lens w/lens_test.ts'],
      4: ['lens w/lens_test.ts', 'cog p/cog_test.ts'],
      6: ['cog p/cog_test.ts'],
    },
    {
      a: [],
      b: ['w/x.ts'],
      c: ['w/z.ts'],
      d: ['p/y.ts'],
      e: ['w/q.ts'],
      f: ['p/q.ts'],
    },
    { listed: 2 },
  )
  equal(sent, [
    'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/2',
    'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/4; it first failed in run/2',
    'gate failed on main: cog (p/cog_test.ts); possibly since d (d) run/4',
    'gate failed on main: cog (p/cog_test.ts); possibly since d (d) run/6; it first failed in run/4',
  ])
})

test('the commit that reaches every new failure is blamed, not a newer one beside one of them', async () => {
  // Run 3 is on c; x before it changed both failing tests' packages, and y
  // and c only the worker's, c last.
  let sent = await told(
    [['ok', 'red', 'red']],
    {
      2: ['lens w/lens_test.ts'],
      3: [
        'lens w/lens_test.ts',
        'badge packages/platform/side-browser_test.ts',
        'updates workers/yak/updates_test.ts',
      ],
    },
    {
      a: [],
      b: ['w/x.ts'],
      x: ['packages/platform/side-parts.ts', 'workers/yak/public/pages.css'],
      y: ['workers/yak/view.ts'],
      c: ['workers/yak/operator-draw.ts'],
    },
  )
  equal(sent.slice(1), [
    'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/3; it first failed in run/2',
    'gate failed on main: badge (packages/platform/side-browser_test.ts); updates (workers/yak/updates_test.ts); possibly since x (x) run/3',
  ])
})

test('a failure is blamed on the commit that changed what its test imports, not a newer one beside it', async () => {
  // b changed the module the failing test imports; c, newer, another file in
  // the same package.
  equal(
    await told(
      [['ok', 'cancelled', 'red']],
      { 3: ['dir workers/yak/directory_test.ts'] },
      {
        a: [],
        b: ['workers/yak/directory-index.ts'],
        c: ['workers/yak/directory.ts'],
      },
      {
        imports: {
          'workers/yak/directory_test.ts': ['workers/yak/directory-index.ts'],
        },
      },
    ),
    ['gate failed on main: dir (workers/yak/directory_test.ts); possibly since b (b) run/3'],
  )
})

test('a red run that names many test files reads their imports a few at a time', async () => {
  most = 0
  let files = Array.from({ length: 40 }, (_, i) => `t${i} w/t${i}_test.ts`)
  let [said] = await told([['ok', 'red']], { 2: files }, {
    a: [],
    b: ['w/x.ts'],
  })
  equal(said.includes('possibly since b'), true)
  equal(most, 2)
})

test('a run that leaves a failure out keeps its blame, and a later commit is not blamed for it', async () => {
  // lens breaks at b; at c a check fails before the tests run, so run 3
  // names cog alone; lens fails again at d, which touched w/ after it broke.
  let sent = await told(
    [['ok', 'red', 'red', 'red']],
    {
      2: ['lens w/lens_test.ts'],
      3: ['cog p/cog_test.ts'],
      4: ['lens w/lens_test.ts', 'cog p/cog_test.ts'],
    },
    { a: [], b: ['w/x.ts'], c: ['p/y.ts'], d: ['w/z.ts'] },
  )
  equal(sent, [
    'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/2',
    'gate failed on main: cog (p/cog_test.ts); possibly since c (c) run/3',
    'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/4; it first failed in run/2',
    'gate failed on main: cog (p/cog_test.ts); possibly since c (c) run/4; it first failed in run/3',
  ])
})

test('a failure its fault’s fix explains is not reported', async () => {
  let commits = { a: [], b: ['w/x.ts'], c: [] }
  equal(
    await told(
      [['ok', 'red', 'red']],
      {
        2: ['lens w/lens_test.ts'],
        3: ['lens w/lens_test.ts'],
      },
      commits,
      { fix: { 'ci failed: gate possibly since b': 'c' } },
    ),
    [
      'gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/3; it first failed in run/2',
    ],
  )
})

test('a log that cannot be read is read again next pass, not reported without details', async () => {
  equal(
    await told([['ok', 'red'], []], { 2: ['lens w/lens_test.ts'] }, {
      a: [],
      b: ['w/x.ts'],
    }, { unread: [2] }),
    ['gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/2'],
  )
})

test('a failed step whose log names no failure is reported by its name', async () => {
  equal(
    await told([['ok', 'red']], { 2: [] }, { a: [], b: ['w/x.ts'] }),
    ['gate failed on main: tests; possibly since b (b) run/2'],
  )
})

test('a run stopped rather than failed reports nothing', async () => {
  equal(
    await told([['ok', 'red', 'red']], {}, { a: [], b: [], c: [] }, {
      stopped: [2],
    }),
    ['gate failed on main without failure details run/3'],
  )
})

test('a run without failure details never inherits another run’s blame', async () => {
  equal(await told([['ok', 'red', 'red']], {}, { a: [], b: [], c: [] }), [
    'gate failed on main without failure details run/2',
    'gate failed on main without failure details run/3',
  ])
  equal(context, {
    fault: 'ci failed: gate without failure details',
    commit: 'c',
    during: { kind: 'ci' },
    tags: { job: 'ci', workflow: 'gate' },
  })
})

test('each break is blamed on the commit its test first fails at, not one that changed files beside it', async () => {
  // b breaks lens and c breaks cog, in files neither test names; d is beside both.
  let sent = await told(
    [['ok', 'cancelled', 'cancelled', 'red']],
    { 4: ['lens w/lens_test.ts', 'cog p/cog_test.ts'] },
    { a: [], b: ['x/a.ts'], c: ['x/b.ts'], d: ['w/x.ts', 'p/y.ts'] },
    { red: { lens: ['b', 'c', 'd'], cog: ['c', 'd'] } },
  )
  equal(sent, [
    'gate failed on main: lens (w/lens_test.ts); since b (b) run/4; it passes on the commit before',
    'gate failed on main: cog (p/cog_test.ts); since c (c) run/4; it passes on the commit before',
  ])
})

test('a break fixed and reintroduced between CI runs goes to the latest breaking landing', async () => {
  // e fixes the break at b, but it is back at f. Only a and f had CI verdicts.
  equal(
    await told(
      [['ok', 'cancelled', 'cancelled', 'cancelled', 'cancelled', 'red']],
      { 6: ['lens w/lens_test.ts'] },
      { a: [], b: [], c: [], d: [], e: [], f: [] },
      { red: { lens: ['b', 'c', 'd', 'f'] } },
    ),
    [
      'gate failed on main: lens (w/lens_test.ts); since f (f) run/6; it passes on the commit before',
    ],
  )
})

test('a rebreak between consecutive red runs is a separate failure', async () => {
  equal(
    await told(
      [['ok', 'red', 'cancelled', 'red']],
      { 2: ['lens w/lens_test.ts'], 4: ['lens w/lens_test.ts'] },
      { a: [], b: [], c: [], d: [] },
      { red: { lens: ['b', 'd'] } },
    ),
    [
      'gate failed on main: lens (w/lens_test.ts); since b (b) run/2; it passes on the commit before',
      'gate failed on main: lens (w/lens_test.ts); since d (d) run/4; it passes on the commit before',
    ],
  )
})

test('a failure a failed check hid is blamed on the commit before that check’s run', async () => {
  // b breaks lens, but a check fails first in b's run; c only comes after.
  let sent = await told(
    [['ok', 'red'], ['red']],
    { 2: ['cog p/cog_test.ts'], 3: ['lens w/lens_test.ts'] },
    { a: [], b: ['p/y.ts'], c: ['w/x.ts'] },
    { listed: 1, red: { cog: ['b'], lens: ['b', 'c'] } },
  )
  equal(
    sent[1],
    'gate failed on main: lens (w/lens_test.ts); possibly since c (c) run/3',
  )
  sent = await told(
    [['ok', 'red'], ['red']],
    { 2: ['cog p/cog_test.ts'], 3: ['lens w/lens_test.ts'] },
    { a: [], b: ['p/y.ts'], c: ['w/x.ts'] },
    { listed: 2, red: { cog: ['b'], lens: ['b', 'c'] } },
  )
  equal(
    sent[1],
    'gate failed on main: lens (w/lens_test.ts); since b (b) run/3; it passes on the commit before',
  )
})

test('a test fixed and broken again while main stays red is a new break', async () => {
  let sent = await told(
    [['ok', 'red'], ['red'], ['red']],
    {
      2: ['lens w/lens_test.ts', 'cog p/cog_test.ts'],
      3: ['cog p/cog_test.ts'],
      4: ['lens w/lens_test.ts', 'cog p/cog_test.ts'],
    },
    { a: [], b: ['w/x.ts', 'p/x.ts'], c: ['w/x.ts'], d: ['w/x.ts'] },
    { red: { lens: ['b', 'd'], cog: ['b', 'c', 'd'] } },
  )
  equal(sent.slice(2), [
    'gate failed on main: lens (w/lens_test.ts); since d (d) run/4; it passes on the commit before',
    'gate failed on main: cog (p/cog_test.ts); since b (b) run/4; it first failed in run/2; it passes on the commit before',
  ])
})

test('a file match is a lead for the tracker, not a reason to wake the lander', async () => {
  await told([['ok', 'red']], { 2: ['lens w/lens_test.ts'] }, {
    a: [],
    b: ['w/x.ts'],
  }, { red: {} })
  equal(context.during, { kind: 'ci' })
  equal(context.fault, 'ci failed: gate possibly since b')
})

test('a failure that passes when run again is blamed by its files', async () => {
  equal(
    await told([['ok', 'red']], { 2: ['lens w/lens_test.ts'] }, {
      a: [],
      b: ['w/x.ts'],
    }, { red: {} }),
    ['gate failed on main: lens (w/lens_test.ts); possibly since b (b) run/2'],
  )
})
