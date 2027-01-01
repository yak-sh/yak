// An app's tests: which files they are, the one module every file compiles
// into, the program each file runs as in its own Dynamic Worker, and a run of
// the whole suite over doors the host supplies (a compiler, a branch of the
// app's store, an evaluator). app_test and every deploy run the same suite.
import { refuse } from '@yaks/tools/arguments'
import {
  CallError,
  commandRef,
  type RefusalText,
  refusalWords,
} from '@yaks/tools/errors'
import { lanes } from '@yaks/fp'
import { past } from '@yaks/benchmark/ratchet'
import { own } from '@yaks/platform/versions'
import { GRANT } from '@yaks/platform/routes'
import { shim } from './app-worker-shim.ts'

export type TestResult = { path: string; name: string; error?: string }

export { ON_FAIL, onFail, testsSaid } from '@yaks/directory/app-test-setting'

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
export let testEntry = (suite: string[], worker?: string): string =>
  'export let files = {\n' +
  suite.map((path) =>
    `  ${JSON.stringify(path)}: () => import(${JSON.stringify('./' + path)}),\n`
  ).join('') + '}\n' +
  (worker
    ? `export let worker = () => import(${JSON.stringify('./' + worker)})\n`
    : '')

/** The modules one test file's Worker runs: its program, the suite as
 * compiled, and the app's own worker, inside the wrapper it is released in
 * (./app-worker-shim.ts), loaded when a test first asks it something. */
export let testModules = (
  path: string,
  code: string,
  worker?: Source['worker'],
): Record<string, string> => ({
  'script.js': testProgram(path, 'tests.js', worker),
  'tests.js': code,
  ...worker
    ? {
      'worker.js': shim('app.js'),
      'app.js': `import { worker } from './tests.js'
export default {
  fetch: async (...asked) => (await worker()).default.fetch(...asked),
}
`,
    }
    : {},
})

// What a test's callback is handed beside `store`: made-up people, letters and
// roles. The app's worker answers here, in the isolate, and each call it makes
// of the app goes over the bridge to its file's branch (./app-test-draft.ts).
let trying = `
    let ask = async (name, args) => (await call(name, args, 'app')).result;
    let to64 = (bytes) => {
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(text);
    };
    let from64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    let bytesOf = async (body) => new Uint8Array(await new Response(body).arrayBuffer());
    let send = async (input, init) => {
      let req = new Request(input, init);
      let got = await ask('fetch', {
        as: req.headers.get(GRANT),
        url: req.url,
        method: req.method,
        headers: [...req.headers],
        body: to64(new Uint8Array(await req.arrayBuffer())),
      });
      let empty = [204, 205, 304].includes(got.status);
      return new Response(empty ? null : from64(got.body), {
        status: got.status,
        headers: got.headers,
      });
    };
    let work = async (req) => {
      if (!VARS) return new Response('Not found', { status: 404 });
      let { default: wrapped } = await import("./worker.js");
      let waits = [];
      let ctx = {
        waitUntil: (work) => void waits.push(work),
        passThroughOnException: () => {},
      };
      let res = await wrapped.fetch(req, { ...VARS }, ctx, send);
      await Promise.allSettled(waits);
      return res;
    };
    let as = async (given) => {
      let { eid, headers, root, reads } = await ask(
        'person',
        given ? { ...given } : { stranger: true },
      );
      let go = async (input, init) => {
        let asked = input instanceof Request ? input : null;
        let at = asked ? asked.url : String(input);
        let url = /^https?:/i.test(at) ? at : root + at.replace(/^(\\.?\\/)+/, '');
        let req = new Request(new Request(url, asked ?? init), asked ? init : undefined);
        let own = new Headers(req.headers);
        for (let [name, value] of Object.entries(headers)) own.set(name, value);
        req = new Request(req, { headers: own });
        if (url.startsWith(root + 'api/')) return send(req);
        if (!reads) {
          return Response.json({ error: { code: 'not_a_reader' } }, {
            status: eid ? 403 : 401,
          });
        }
        let page = ['GET', 'HEAD'].includes(req.method);
        let res = await work(page ? new Request(req) : req);
        return res.status == 404 && page ? send(req) : res;
      };
      let read = async (res) => {
        let said = await res.text();
        if (!res.ok) {
          let message = said;
          try { message = JSON.parse(said).error?.message ?? JSON.parse(said).message ?? said; } catch {}
          throw Object.assign(new Error(message), { status: res.status });
        }
        return { result: JSON.parse(said) };
      };
      return {
        eid,
        fetch: go,
        store: {
          query: async (q) => read(await go('api/query?q=' + encodeURIComponent(q))),
          apply: async (entities) => read(await go('api/apply', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(Array.isArray(entities) ? entities : [entities]),
          })),
        },
      };
    };
    let mail = async ({ attachments = [], ...said }) => {
      let { letter, asks, ran } = await ask('mail', {
        ...said,
        attachments: await Promise.all(attachments.map(async (one) => ({
          ...one,
          body: to64(await bytesOf(one.body)),
        }))),
      });
      for (let n = 0; asks.length; n++) {
        if (n == 64) throw new Error('This letter woke builders 64 times without settling');
        let { call: id, url, headers, body } = asks.shift();
        let answer;
        try {
          let res = await work(new Request(url, { method: 'POST', headers, body }));
          answer = {
            status: res.status,
            type: res.headers.get('content-type'),
            body: await res.text(),
          };
        } catch (error) {
          answer = { status: 500, body: String(error?.stack ?? error).slice(0, 2048) };
        }
        let next = await ask('answered', { call: id, ...answer });
        asks.push(...next.asks);
        ran.push(...next.ran);
      }
      return { letter, ran };
    };
    let role = (name, given = {}) => ask('role', { ...given, name });
`

export let testProgram = (
  path: string,
  main: string,
  worker?: Source['worker'],
): string => `
import { WorkerEntrypoint } from 'cloudflare:workers';
let path = ${JSON.stringify(path)};
let GRANT = ${JSON.stringify(GRANT)};
let VARS = ${JSON.stringify(worker ? worker.vars ?? {} : null)};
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
    async function call(name, args, set = 'store') {
      let response = await bridge.call(set, name, JSON.stringify({ ...args, test: current }));
      if (response.isError) throw new Error(response.content.map(c => c.text).join(' '));
      return response.structuredContent;
    }
    let store = {
      query: (q) => call('query', { q }),
      apply: (entities) => call('apply', { entities }),
    };
${trying}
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
        await run({ store, as, mail, role });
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

// A test written for a source repository's suite imports that suite's
// packages, which no app has. Its compile error says how an app's test is
// written, since replacing one such import leaves the next (Mossvale v497).
let hinted = (error: string) =>
  /imports (@yaks\/testing|@std\/)/.test(error)
    ? `${error}\nAn app test needs no test package: call test(name, callback), ` +
      'which is already defined, and throw an Error to fail. If this test ' +
      "belongs to a source repository's own suite, keep it there and delete " +
      'it from the app.'
    : error

type Loaded = { path: string; code: string } | { path: string; error: string }

// The files of a suite that did not compile whole, each with its code or what
// stopped it. Halving keeps the files that load in few compiles.
let split = async (
  files: string[],
  doors: Doors,
  worker?: string,
): Promise<Loaded[]> => {
  let half = Math.ceil(files.length / 2)
  let parts = await Promise.all(
    [files.slice(0, half), files.slice(half)].map(async (part) => {
      try {
        let code = await doors.compile(testEntry(part, worker))
        return part.map((path) => ({ path, code }))
      } catch (error) {
        if (doors.fatal(error)) throw error
        if (part.length > 1) return split(part, doors, worker)
        let [path] = part
        let why = hinted(message(error).replaceAll(ENTRY, path))
        return [{
          path,
          error: `This file could not load, so none of its tests ran.\n${why}`,
        }]
      }
    }),
  )
  return parts.flat()
}

/** How many files of a suite run at once. Each is sent a copy of the whole
 * compiled suite, 7 MB for twelve of Mossvale's files, and the object sending
 * them has 128 MB: every file at once filled it, and the run's answer was lost
 * (bug 8f50554b). */
export let WIDTH = 4

/** Every file of `suite` compiled together and run, each in its own Worker on
 * its own branch of the app's store, {@link WIDTH} at a time; a file's branch
 * is dropped once it has run. When a file can't load, the others still run and that file's
 * result says what stopped it. A file's tests run in order, so what each has
 * the store do is the same on every run. Results keep the suite's order. */
export let runSuite = async (
  suite: string[],
  doors: Doors,
  worker?: Source['worker'],
): Promise<Run> => {
  let compiled = doors.compile(testEntry(suite, worker?.main))
  let branches = new Map<number, ReturnType<Doors['branch']>>()
  let open = (i: number) => {
    let branch = branches.get(i) ?? doors.branch()
    branches.set(i, branch)
    return branch
  }
  let drop = async (i: number) => {
    let branch = await branches.get(i)?.catch(() => undefined)
    if (branches.delete(i)) await branch?.drop()
  }
  // The first branches start alongside compilation and may fail before it
  // finishes.
  for (let i of suite.slice(0, WIDTH).keys()) open(i).catch(() => {})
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
      if (set != 'store' && set != 'app') throw new Error(REFUSED)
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
    let loaded: Loaded[]
    try {
      let code = await compiled
      loaded = suite.map((path) => ({ path, code }))
    } catch (error) {
      if (doors.fatal(error)) throw error
      loaded = suite.length > 1 ? await split(suite, doors, worker?.main) : []
      // No file loads: one cause for the whole suite, such as the app's worker.
      if (loaded.every((file) => 'error' in file)) {
        return summary([{
          path: ENTRY,
          name: 'Tests could not compile',
          error: hinted(message(error).replaceAll(ENTRY, 'The test suite')),
        }])
      }
    }
    let ran = async (file: Loaded, i: number): Promise<TestResult[]> => {
      let { path } = file
      if ('error' in file) return [{ path, name: path, error: file.error }]
      let { code } = file
      let store = await open(i)
      doors.doing?.(path)
      try {
        return JSON.parse(
          await doors.run(
            testModules(path, code, worker),
            bridgeOf(path, store),
          ),
        ) as TestResult[]
      } catch (error) {
        if (doors.fatal(error)) throw error
        return [{ path, name: path, error: message(error) }]
      }
    }
    let results: TestResult[][] = []
    await lanes(WIDTH)([...loaded.entries()], async ([i, file]) => {
      results[i] = await ran(file, i)
      await drop(i)
    })
    return summary(results.flat())
  } finally {
    await Promise.all([...branches.keys()].map(drop))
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
export let passing = (
  run: Pick<Run, 'tests' | 'each'>,
): Record<string, number> =>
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
export let failedSaid = (
  { tests, failed }: Pick<Run, 'tests' | 'failed'>,
): string => {
  let first = tests.find((test) => test.error)
  if (!first) return ''
  let count = failed > 1 ? `${failed} tests failed. First failure: ` : ''
  let line = (count + label(first) + ': ' + first.error).split('\n', 1)[0]
  return line.length > 240 ? line.slice(0, 239) + '…' : line
}

/** The refusal of a release whose tests gate it and failed. */
export let gateSaid = (version: number, run: Run): RefusalText =>
  refusalWords(
    `v${version} was not released: its tests failed, and this app's tests ` +
      'gate its deploys (its tests setting is gate). The draft is unchanged.\n' +
      ranSaid(run) + '\nFix the code or the tests and deploy again; ',
    commandRef('app_deploy', { skip_gate: true }),
    ' releases it without waiting on them, for a hotfix.',
  )

/** A test past its best, as an app error says it. */
export let slowerSaid = (
  version: number,
  { test, best, now }: { test: string; best: number; now: number },
): string =>
  `${test} ran ${now} SQL statements on v${version}'s deploy, past twice ` +
  `its best of ${best}`

/** What a deploy's tests found, a line for its answer. */
export let landedSaid = (
  run: Pick<Run, 'passed' | 'failed' | 'statements'> & {
    ms: number
    tests?: TestResult[]
  },
  skipped: boolean,
): string =>
  `\ntests: ${run.passed} passed, ${run.failed} failed in ${run.ms} ms ` +
  `(${run.statements} SQL statements)` +
  (skipped ? ', not waited on (skip_gate)' : '') +
  (run.tests ?? []).filter((t) => t.error).map((t) => `\n${detail(t)}`).join('')

/** An app's files as a run reads them: their paths, a reader, and whether
 * their words are a draft's rather than the serving release's, which the
 * branch then takes. */
export type Source = {
  paths: string[]
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>
  words: boolean
  /** the app's own worker, where it has one, which its tests can ask */
  worker?: { main: string; vars?: Record<string, unknown> }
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

export type { OnFail } from '@yaks/platform/directory-types'
