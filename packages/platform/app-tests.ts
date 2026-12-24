// An app's tests: which files they are, the one module every file compiles
// into, the program each file runs as in its own Dynamic Worker, and a run of
// the whole suite over doors the host supplies (a compiler, a branch of the
// app's store, an evaluator). app_test and every deploy run the same suite.
import { refuse } from '@yaks/tools/arguments'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import { past } from '@yaks/benchmark/ratchet'
import { own } from './versions.ts'

export type TestResult = { path: string; name: string; error?: string }

/** What a failing run does to a deploy, the app's `tests` setting:
 * `report` (the default) puts the release live and reports the failure as
 * an app error, `gate` puts it live only when its tests pass, and
 * `rollback` puts it live and puts the version before it back on a failure. */
export type OnFail = 'report' | 'gate' | 'rollback'
export let ON_FAIL: readonly OnFail[] = ['report', 'gate', 'rollback']

/** An app's setting, read as `report` where it says nothing known. */
export let onFail = (said: unknown): OnFail =>
  ON_FAIL.includes(said as OnFail) ? said as OnFail : 'report'

/** What a setting does, said to the agent that set it. */
export let testsSaid = (fail: OnFail): string =>
  ({
    report: "each deploy runs the app's tests and reports a failure as an " +
      'app error',
    gate: "a deploy goes live only when the app's tests pass; app_deploy " +
      'skip_gate: true releases a hotfix without waiting on them',
    rollback: 'a deploy whose tests fail is rolled back to the version ' +
      'before it, and the failure reported',
  })[fail]

/// testPaths(['b_test.ts', 'a_test.js', 'esbuild/b_test.ts', 'b.ts']) -> ['a_test.js', 'b_test.ts']
/** The app's test files among its paths, or those `asked` for: what a person
 * wrote, never the copy a deploy compiled of one. */
export let testPaths = (paths: string[], asked?: string[]): string[] => {
  let tests = own(paths).filter((p) => /_test\.[jt]s$/.test(p)).sort()
  return asked?.length
    ? [...new Set(asked)].filter((p) => tests.includes(p))
    : tests
}

/** The path of the module the suite compiles from, beside the app's files. */
export let ENTRY = '.yak-tests.js'

/** The one module a suite compiles into: each test file behind a loader, so
 * a single compile serves every file and each Worker runs only its own.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   testEntry(['a_test.ts']),
 *   'export let files = {\n  "a_test.ts": () => import("./a_test.ts"),\n}\n',
 * )
 * ```
 */
export let testEntry = (suite: string[]): string =>
  'export let files = {\n' +
  suite.map((path) =>
    `  ${JSON.stringify(path)}: () => import(${JSON.stringify('./' + path)}),\n`
  ).join('') + '}\n'

export let testProgram = (path: string, main: string): string => `
import { WorkerEntrypoint } from 'cloudflare:workers';
let path = ${JSON.stringify(path)};
export default class extends WorkerEntrypoint {
  async run(bridge) {
    let tests = [];
    let results = [];
    function test(name, run) {
      if (typeof name !== 'string' || typeof run !== 'function') {
        throw new TypeError('test takes a name and a callback');
      }
      if (tests.length >= 256) throw new Error('This file registers more than 256 tests');
      tests.push({ name: name.slice(0, 256), run });
    }
    let current = '';
    async function call(name, args) {
      let response = await bridge.call('store', name, JSON.stringify({ ...args, test: current }));
      if (response.isError) throw new Error(response.content.map(c => c.text).join(' '));
      return response.structuredContent;
    }
    let store = {
      query: (q) => call('query', { q }),
      apply: (entities) => call('apply', { entities }),
    };
    globalThis.test = test;
    globalThis.Deno = { test };
    globalThis.store = store;
    let explain = (error) => String(error?.stack ?? error).slice(0, 2048);
    try {
      let { files } = await import(${JSON.stringify('./' + main)});
      await files[path]();
    } catch (error) {
      return JSON.stringify([{ path, name: path, error: explain(error) }]);
    }
    if (!tests.length) return JSON.stringify([{ path, name: path, error: 'No tests registered' }]);
    for (let { name, run } of tests) {
      current = name;
      try {
        await run({ store });
        results.push({ path, name });
      } catch (error) {
        results.push({ path, name, error: explain(error) });
      }
    }
    return JSON.stringify(results);
  }
}
`

/** The bridge a test file's Worker is handed. */
export type Bridge = {
  call(set: string, name: string, args: string): Promise<unknown>
  read(id: string): Promise<unknown>
}

/** A store call's answer and the SQL statements and rows it cost on the
 * branch, excluding the work of opening the branch itself. */
export type Answered = { answer: unknown; statements: number; rows: number }

/** What a run needs of its host: the compiler, the branch the tests write
 * on, and the Worker each file runs in. */
export type Doors = {
  /** The suite's module compiled from `ENTRY`. */
  compile(entry: string): Promise<string>
  /** A branch of the app's store, a call to it and the way to drop it. */
  branch(): Promise<{
    call(name: string, args: string): Promise<Answered>
    drop(): Promise<void>
  }>
  /** One file's Worker run with its modules, answering its results' JSON. */
  run(modules: Record<string, string>, bridge: Bridge): Promise<string>
  /** Whether an error ends the run, as a limit or the platform's own
   * failure does, rather than failing the file it came from. */
  fatal(error: unknown): boolean
  /** Told as each file starts. */
  doing?(path: string): void
}

/** What a suite's run found, and the work its tests had the store do: SQL
 * statements and rows read in all, and statements by test (`testKey`), the
 * figure the ratchet holds. Counts, not time: inside a Worker no clock moves
 * while code runs, so time is measured only by the host, around the run. */
export type Run = {
  tests: TestResult[]
  passed: number
  failed: number
  statements: number
  rows: number
  each: Record<string, number>
}

/** The name a test's figures are kept under: its file and its name. */
export let testKey = (path: string, name: string): string => `${path} / ${name}`

let message = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

let REFUSED = 'A test store call takes a query or bundles'

/** Every file of `suite` compiled once and run, each in its own Worker on
 * its own branch of the app's store, all at once; the branches are dropped
 * afterward. A file's tests run in order, so what each has the store do is
 * the same on every run. Results keep the suite's order. */
export let runSuite = async (suite: string[], doors: Doors): Promise<Run> => {
  let compiled = doors.compile(testEntry(suite))
  let branched = suite.map(() => doors.branch())
  // Branches start alongside compilation and may fail before it finishes.
  for (let branch of branched) branch.catch(() => {})
  let statements = 0, rows = 0
  let each: Record<string, number> = {}
  let summary = (tests: TestResult[]) => {
    let failed = tests.filter((test) => test.error).length
    return {
      tests,
      passed: tests.length - failed,
      failed,
      statements,
      rows,
      each,
    }
  }
  let bridgeOf = (
    path: string,
    store: Awaited<ReturnType<Doors['branch']>>,
  ): Bridge => ({
    read: () => Promise.reject(new Error(REFUSED)),
    call: async (set, name, args) => {
      if (set != 'store') throw new Error(REFUSED)
      let { test } = JSON.parse(args) as { test?: unknown }
      let done = await store.call(name, args)
      let key = typeof test == 'string' && test ? testKey(path, test) : path
      each[key] = (each[key] ?? 0) + done.statements
      statements += done.statements
      rows += done.rows
      return done.answer
    },
  })
  try {
    let code: string
    try {
      code = await compiled
    } catch (error) {
      if (doors.fatal(error)) throw error
      // Compilation belongs to the whole suite. No file ran or failed on its own.
      return summary([{
        path: ENTRY,
        name: 'Tests could not compile',
        error: message(error).replaceAll(ENTRY, 'The test suite'),
      }])
    }
    let results = await Promise.all(suite.map(async (path, i) => {
      let store = await branched[i]
      doors.doing?.(path)
      try {
        return JSON.parse(
          await doors.run({
            'script.js': testProgram(path, 'tests.js'),
            'tests.js': code,
          }, bridgeOf(path, store)),
        ) as TestResult[]
      } catch (error) {
        if (doors.fatal(error)) throw error
        return [{ path, name: path, error: message(error) }]
      }
    }))
    return summary(results.flat())
  } finally {
    await Promise.all(branched.map(async (branched) => {
      let branch = await branched.catch(() => undefined)
      if (branch) await branch.drop()
    }))
  }
}

/** How much more work than its best a test may do before it is reported:
 * more than twice as many statements, and at least `FLOOR` more. A count
 * moves with the rows a branch of live data holds, so the slack is wide. */
export let SLACK = 1
export let FLOOR = 20

/** A passing run against each test's best: the tests past their best, and
 * the bests to keep. A best moves down with any run below it, and a test
 * reported keeps its new figure as its best, so it is reported once. Only
 * tests that passed count; a test gone keeps no best.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   ratcheted({ a: 10, b: 30, gone: 5 }, { a: 8, b: 90, c: 4 }),
 *   {
 *     slower: [{ test: 'b', best: 30, now: 90 }],
 *     best: { a: 8, b: 90, c: 4 },
 *   },
 * )
 * ```
 */
export let ratcheted = (
  best: Record<string, number>,
  each: Record<string, number>,
): {
  slower: { test: string; best: number; now: number }[]
  best: Record<string, number>
} => {
  let slower = Object.entries(each).flatMap(([test, now]) => {
    let was = best[test]
    return was != null && now - was >= FLOOR && past(was, 'lower', now, SLACK)
      ? [{ test, best: was, now }]
      : []
  })
  let reported = new Set(slower.map((s) => s.test))
  let kept = Object.fromEntries(
    Object.entries(each).map(([test, now]) => [
      test,
      reported.has(test) || best[test] == null
        ? now
        : Math.min(best[test], now),
    ]),
  )
  return { slower, best: kept }
}

/** The figures of the tests that passed. */
export let passing = (run: Pick<Run, 'tests' | 'each'>) =>
  Object.fromEntries(
    run.tests.flatMap(({ path, name, error }) => {
      let key = testKey(path, name)
      return !error && key in run.each ? [[key, run.each[key]]] : []
    }),
  )

let label = ({ path, name }: TestResult) =>
  path == ENTRY ? name : path == name ? path : testKey(path, name)

let detail = (test: TestResult) =>
  test.path == ENTRY
    ? `${test.name}.\n${test.error}`
    : test.error
    ? `Fail ${label(test)}\n${test.error}`
    : `Pass ${label(test)}`

/** A run said for the agent that asked for it, a line a test. */
export let ranSaid = ({ tests, passed, failed }: Run): string =>
  [
    `${passed} passed, ${failed} failed.`,
    ...tests.map(detail),
  ].join('\n')

/** One cause for the Operator. The tracker keeps the full run in the stack. */
export let failedSaid = ({ tests, failed }: Pick<Run, 'tests' | 'failed'>) => {
  let first = tests.find((test) => test.error)
  if (!first) return ''
  let count = failed > 1 ? `${failed} tests failed. First failure: ` : ''
  let line = (count + label(first) + ': ' + first.error).split('\n', 1)[0]
  return line.length > 240 ? line.slice(0, 239) + '…' : line
}

/** The refusal of a release whose tests gate it and failed. */
export let gateSaid = (version: number, run: Run): string =>
  `v${version} was not released: its tests failed, and this app's tests ` +
  'gate its deploys (app_set tests: gate). The draft is unchanged.\n' +
  ranSaid(run) + '\nFix the code or the tests and app_deploy again; ' +
  'app_deploy skip_gate: true releases it without waiting on them, for a ' +
  'hotfix.'

/** A test past its best, as an app error says it. */
export let slowerSaid = (
  version: number,
  { test, best, now }: { test: string; best: number; now: number },
): string =>
  `${test} ran ${now} SQL statements on v${version}'s deploy, past twice ` +
  `its best of ${best}`

/** What a deploy's tests found, a line for its answer. */
export let landedSaid = (
  run: Run & { ms: number },
  skipped: boolean,
): string =>
  `\ntests: ${run.passed} passed, ${run.failed} failed in ${run.ms} ms ` +
  `(${run.statements} SQL statements)` +
  (skipped ? ', not waited on (skip_gate)' : '') +
  run.tests.filter((t) => t.error).map((t) => `\n${detail(t)}`).join('')

/** An app's files as a run reads them: their paths, a reader, and whether
 * their words are a draft's rather than the serving release's, which the
 * branch then takes. */
export type Source = {
  paths: string[]
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>
  words: boolean
}

export type Ran = Run & { ms: number }

/** A release's tests as its deploy runs them: `skip` releases without
 * waiting on a gate or a rollback (app_deploy `skip_gate`). */
export type Tests = { skip: boolean }

/** A gate: the release goes on only once its tests have passed. */
export let gated = async (
  testing: Promise<Ran>,
  version: number,
): Promise<void> => {
  let run: Ran
  try {
    run = await testing
  } catch (error) {
    if (!(error instanceof CallError)) throw error
    throw refuse(
      error.code,
      refusalWords(
        `v${version} was not released: its tests could not run (` +
          `${error.message}), and this app's tests gate its deploys. `,
        commandRef('app_deploy', { skip_gate: true }),
        ' releases it without them, for a hotfix.',
      ),
    )
  }
  if (run.failed) throw refuse('conflict', gateSaid(version, run))
}
