// Tests run on Deno, with a separate document for the terminal UI. Page
// behavior runs in process on linkedom. With no paths, the dependency graph
// selects tests reached by branch and working changes. Changed tests, tests
// naming edited code, direct consumers of other changes, tests that read a
// changed file for itself, and tests listing a directory the change adds to or
// removes from get priority, nearest first. That run has a deadline (`OWN_MS`),
// its source checks beside it, on the computer it was asked on: what it does
// not reach is counted and left to CI. Main's CI runs with `--reached`: every
// test the push reaches, with no budget, so a consumer left out here runs there.
// Cached passes leave out tests already passed unchanged.
// `--own` runs only the change's own tests, examples and source checks, with no
// deadline: what a run cut short names to finish it.
// Paths narrow an explicit run.

import type { TestCommand } from './phases.ts'
import type { Suite } from './test-budget.ts'
import type { Survey } from '@yaks/testing/deps'
import type { Examples } from '@yaks/testing/examples'
import { backgroundCheck, onRunner } from './check-work.ts'
import { keepRenderers, preactImports, usesPreact } from './app-renderer.ts'

/** Set in a run's environment, naming the run: every process it starts
 * inherits it, so a run started from inside one refuses. */
export let RUN = 'TASKS_TEST_RUN'

// Use the same clock as the command's outer deadline (bin/test), so the run
// reports and exits before that wrapper kills it.
let began = Number(Deno.env.get('TASKS_TEST_STARTED')) || Date.now()
/** What a change's own run has from its start, in milliseconds: past the
 * first it starts nothing more, and past the second it ends what is still
 * running. With starting and closing it stays under ten seconds, and its own
 * exit comes before the wrapper's deadline (bin/test). */
let OWN_MS = 7_500, END_MS = 8_000

/// owns([]) -> true
/// owns(['--verbose']) -> true
/// owns(['--reached']) -> false
/// owns(['--own']) -> false
/// owns(['packages/fp']) -> false
/** Whether a run is a change's own, with a deadline: it names no paths or
 * tags, and does not ask for every test or every test reached. */
export let owns = (args: string[]) =>
  args.every((a) =>
    a.startsWith('--') && !/^--(all|reached|own|tag=.*|from=.*)$/.test(a)
  )

let reportOnly = Deno.args.some((a) => a.startsWith('--from='))
let driver = import.meta.main && Deno.args[0] !== '--bulk'
if (driver) {
  let outer = Deno.env.get(RUN)
  if (outer) {
    console.error(
      `bin/test.ts: refused — this is inside test run ${outer}, and a test ` +
        'never starts the suite (it would start itself again, and again)',
    )
    Deno.exit(2)
  }
  // The run, and every runtime and check it starts, is the first thing the
  // kernel kills when the session it runs in reaches its memory cap
  // (bin/limits). Otherwise the kernel kills the largest process in the
  // session, which beside a suite of mid-sized runtimes is the agent itself,
  // and the agent's run ends with SIGKILL where a test runtime's SIGKILL would
  // have been a failure it reads. Linux only; elsewhere there is no such file.
  await Deno.writeTextFile('/proc/self/oom_score_adj', '1000').catch(
    (e) => {
      if (!(e instanceof Deno.errors.NotFound)) throw e
    },
  )
  // Any run but a change's own goes to the machine named for it, where it
  // can, so its 4 GB are not the box's (./elsewhere.ts). There it is this run in a copy of the
  // checkout, measured from the same commit, so it selects the same tests.
  // The files its change touches are formatted here, in the checkout that
  // keeps them, as a run here formats them. A report of past results reads
  // this checkout, and stays here.
  if (!reportOnly) {
    // A change's own run is short, and someone waits on it.
    if (!owns(Deno.args)) await backgroundCheck()
    // A word without a `$id` gets one written into its vocab.json, for the
    // author to commit with it; the change then carries it, and is formatted
    // with the rest (packages/cli/vocab-ids.ts).
    let { mintIds } = await import('../packages/cli/vocab-ids.ts')
    await mintIds(new URL('../', import.meta.url))
    // A change's own run is over in the time a run there takes to start.
    let code = owns(Deno.args)
      ? undefined
      : await onRunner('test', Deno.args, async (at) => {
        if (Deno.args.includes('--all')) return
        let { changes } = await import('./test-changes.ts')
        let { format } = await import('./test-checks.ts')
        await format(await changes({ at }))
      })
    if (code != undefined) Deno.exit(code)
  }
}

let { relative } = await import('node:path')
let { fileURLToPath } = await import('node:url')
let { choose } = await import('@yaks/testing/choose')
let { changes, edits, editsApart, listed, member } = await import(
  './test-changes.ts'
)
let { check, format } = await import('./test-checks.ts')
let { decides, excluded, sourceSurvey, unfinished: unchecked, warm } =
  await import(
    './check-types.ts'
  )
let { discover, PAGES, tested } = await import('@yaks/testing/find')
let { FACTS, LOADS, survey, took } = await import('@yaks/testing/deps')
let { own } = await import('@yaks/testing/own')
let { runTestCommands } = await import('./phases.ts')
let { budget, measure, OWN, read, say } = await import('./test-budget.ts')
let { SHARED } = await import('./test-shared.ts')
let { library, shell } = await import('./sqlite.ts')

export let ROOTS = [
  'apps',
  'bench',
  'bin',
  'packages',
  'workers',
]

/// appOnly("test('a', async ({ as }) => {})") -> true
/// appOnly("Deno.test('a', async ({ store }) => {})") -> true
/// appOnly("Deno.test('a', () => {})") -> false
/// appOnly("import { test } from '@yaks/testing'\ntest('a', () => {})") -> false
/** Whether an app's test, by its source, runs only in the app's own runner
 * (@yaks/release `testProgram`): it calls the `test` global, or its callback
 * takes the app's branch or made-up people. A test written on the platform and
 * carried into git can be one. Every deploy of the app runs it. */
export let appOnly = (source: string): boolean =>
  !/\bfrom\s*['"]@yaks\/testing['"/]/.test(source) &&
  (/^test\(/m.test(source) && !/\bimport\b[^'"]*\btest\b/.test(source) ||
    /\btest\(\s*(['"`])(?:\\.|(?!\1)[^\\])*\1,\s*(?:async\s*)?\(\{[^}]*\b(?:store|as|mail|role)\b/
      .test(source))

/** The tests and pages under the paths that this suite runs: all but the
 * tests only an app's runner can (`appOnly`). */
export let suite = async (
  paths: string[],
  store?: string,
): ReturnType<typeof discover> => {
  let found = await discover(paths, store)
  return {
    ...found,
    tests: found.tests.filter((f) =>
      !/(^|\/)apps\//.test(f) || !appOnly(Deno.readTextFileSync(f))
    ),
  }
}

/** The module cache this process runs on: DENO_DIR where the environment
 * pins it, and Deno's own default for the platform otherwise. The run pins
 * it for every process it starts, so a test that moves HOME still hands its
 * deno children the cache the run was invoked with. */
export let denoDir = (
  env: Record<string, string | undefined> = Deno.env.toObject(),
  os: string = Deno.build.os,
) =>
  env.DENO_DIR ||
  (os == 'darwin'
    ? `${env.HOME}/Library/Caches/deno`
    : os == 'windows'
    ? `${env.LOCALAPPDATA}\\deno`
    : `${env.XDG_CACHE_HOME ?? `${env.HOME}/.cache`}/deno`)

export let PLATFORMS = ['deno', 'terminal', 'preact']

/// platform('packages/graph/graph_test.ts') -> 'deno'
/// platform('packages/web/live_test.ts') -> 'deno'
/// platform('packages/browse/tui/run_test.tsx') -> 'terminal'
/** The TUI owns a terminal document; page behavior uses linkedom in Deno. */
export let platform = (file: string) =>
  usesPreact(file)
    ? 'preact'
    : file.includes('packages/browse/tui/')
    ? 'terminal'
    : 'deno'

/** Each selected file belongs to one document environment. */
export let platforms = (paths: string[]) =>
  PLATFORMS.map((name) => ({
    name,
    files: paths.filter((f) =>
      (tested(f) || usesPreact(f) ? platform(f) : 'deno') == name
    ),
  })).filter(({ files }) => files.length)

/// dealt([{ name: 'deno', files: ['a', 'b', 'c'] }], 2) -> [{ platform: 'deno', name: 'deno 1/2', files: ['a', 'b', 'c'] }, { platform: 'deno', name: 'deno 2/2', files: ['a', 'b', 'c'] }]
/// dealt([{ name: 'preact', files: ['a', 'b'] }], 4) -> [{ platform: 'preact', name: 'preact', files: ['a', 'b'] }]
/** The runtimes a run starts at once: one a platform, but the deno files,
 * most of the suite, given whole to each of at most `jobs` of them. Those take
 * the next file as they come free (@yaks/testing/main `--claims`), so none is
 * idle while another still has files to start. */
export let dealt = (
  runs: { name: string; files: string[] }[],
  jobs: number,
) =>
  runs.flatMap(({ name, files }) => {
    let n = name == 'deno' ? Math.min(jobs, files.length) : 1
    return Array.from({ length: n }, (_, k) => ({
      platform: name,
      name: n > 1 ? `${name} ${k + 1}/${n}` : name,
      files,
    }))
  })

/**
 * Git as every process a run starts sees it: none of the machine's config
 * (its hooks template, rerere, its default branch), and never a prompt. The
 * global scope holds only an identity, beneath whatever a repository or a
 * command sets.
 */
export let GIT = {
  GIT_CONFIG_GLOBAL: new URL('./test.gitconfig', import.meta.url).pathname,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
}

/** The runner every platform's runtime runs. */
let RUNNER = new URL(import.meta.resolve('@yaks/testing/main')).pathname

/**
 * The runtime shares downloaded modules with the run, but keeps its own V8
 * code cache. Its V8 flags differ from the CLI and a test's deno children:
 * sharing their cache would have each replace code the other cannot use. The
 * directory is named for the flags, so a checkout running other flags keeps
 * its cache apart.
 *
 * The cache is keyed by each module's file URL, so a checkout's entries serve
 * only that checkout. It lives in the checkout and goes when the checkout
 * does, so no entry outlives the files it was compiled from.
 */
export let runtimeDir = (
  shared: string = denoDir(),
  checkout: string = new URL('../', import.meta.url).pathname,
) => {
  let dir = `${
    checkout.replace(/\/+$/, '')
  }/.cache/deno-test-no-lazy-source-positions-gc-stack-60`
  Deno.mkdirSync(dir, { recursive: true })
  for (let { name } of Deno.readDirSync(shared)) {
    if (name.startsWith('v8_code_cache')) continue
    try {
      Deno.symlinkSync(`${shared}/${name}`, `${dir}/${name}`)
    } catch (e) {
      if (!(e instanceof Deno.errors.AlreadyExists)) throw e
    }
  }
  return dir
}

/** How a platform's runtime starts: its arguments before the runner's, and
 * what it adds to the environment. */
export let runtime = (shared: string = denoDir()) => ({
  args: [
    'run',
    '--frozen',
    // The run's source checks type its change's reach (./test-checks.ts),
    // and main's CI every module.
    '--no-check',
    '-A',
    // Compile functions when used, so a selected run does not compile unused
    // Store and Builder methods. Keep their source positions when compiled:
    // otherwise the first Error.stack reparses functions on its stack. Let
    // the runner collect before it judges itself full (@yaks/testing/main
    // `--full`). Keep 60 frames of an error's stack, not V8's default 10: a
    // failure in the storage and SQL layers fills 10 before it reaches the
    // test that called them. Past 60 frames V8 drops the outermost, the test's
    // call among them.
    '--v8-flags=--no-enable-lazy-source-positions,--expose-gc,--stack-trace-limit=60',
    '--preload',
    new URL('./test-runtime.ts', import.meta.url).pathname,
  ],
  // React's production build: its development build's checks and warnings
  // cost seconds of a run, and @yaks/react/testing's act settles either.
  env: {
    DENO_DIR: runtimeDir(shared),
    [SHARED]: shared,
    NODE_ENV: 'production',
  },
})

// Deno prints a test's name before running it, then finishes the same line
// with its result. Keep that name, and each test that failed, while the
// reporter's bytes stay buffered for an intact report at exit.
// deno-lint-ignore no-control-regex -- ESC starts the reporter's color codes
let ansi = /\x1b\[[0-9;]*m/g

/** A test, and the file it is in once the runtime has said. */
export type Named = { name: string; file?: string }

/** The active step and its file, when it began by the runtime's own and wall
 * clocks, how many tests ended, and each that failed. */
export type Progress = {
  name: string
  file?: string
  at: number
  wall: number
  phase: 'loading' | 'testing'
  count: number
  failed: Named[]
  /** Each test that ran to its end, and the files whose tests all have. */
  ended?: { file: string; name: string; ms: number; ok: boolean }[]
  files?: string[]
}

/// millis('412µs') -> 0.412
/// millis('12ms') -> 12
/// millis('2s') -> 2000
/// millis('1m5s') -> 65000
/** A time as the runner says it, in milliseconds. */
export let millis = (said: string) => {
  let [, m, n, unit] = said.match(/^(?:(\d+)m(?=\d))?(\d+)(µs|ms|s)$/) ?? []
  return Number(m ?? 0) * 60_000 +
    (unit == 'µs'
      ? Number(n) / 1000
      : Number(n ?? 0) * (unit == 's' ? 1000 : 1))
}

export let observe = async (
  stream: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  progress: Progress,
  now: () => number = () => performance.now(),
  wall: () => number = () => performance.now(),
) => {
  let decoder = new TextDecoder()
  let pending = ''
  let running = false
  let touch = () => {
    progress.at = now()
    progress.wall = wall()
  }
  let read = (line: string, done = false) => {
    line = line.replace(ansi, '')
    let from = line.match(
      /^(?:running \d+ tests? from|loading) (?:\.\/)?(\S+\.[jt]sx?)$/,
    )
    if (done && from) {
      // The runner loads a file once the one before it has ended.
      if (line.startsWith('loading ') && progress.file) {
        progress.files?.push(progress.file)
      }
      progress.file = from[1]
    }
    let test = line.match(/^(.+?) \.\.\./)
    if (
      !test && done &&
      /^(loading |settling |recording test results$)/.test(line)
    ) {
      progress.name = line
      progress.phase = line.startsWith('settling ') ? 'testing' : 'loading'
      touch()
      running = false
    }
    if (test && (!running || progress.name != test[1])) {
      touch()
      progress.phase = 'testing'
      progress.name = test[1]
      running = true
    }
    // Console output can end the test's opening line. Its result then starts
    // a line of its own; a repeated result outside a running test is no news.
    let result = line.match(
      /^(?:.+? \.\.\. )?(ok|FAILED|ignored) \((\d+(?:µs|ms|s|m\d+s))\)$/,
    )
    if (done && running && result) {
      touch()
      progress.count++
      if (result[1] != 'ignored') {
        progress.ended?.push({
          file: progress.file ?? '',
          name: progress.name,
          ms: millis(result[2]),
          ok: result[1] == 'ok',
        })
      }
      if (result[1] == 'FAILED') {
        progress.failed.push({ name: progress.name, file: progress.file })
      }
      running = false
    }
  }
  for await (let bytes of stream) {
    pending += decoder.decode(bytes, { stream: true })
    let lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (let line of lines) read(line, true)
    read(pending)
  }
  read(pending + decoder.decode(), true)
}

/// news('deno', { count: 9, said: 4, name: 'a' }, 0, 20_000, true) -> 'test deno: 9 tests completed; now a'
/// news('deno', { count: 9, said: 4, name: 'a' }, 0, 20_000, false) -> undefined
/// news('deno', { count: 9, said: 4, name: 'a' }, 0, 60_000, false) -> 'test deno: 9 tests completed; now a'
/// news('deno', { count: 9, said: 9, name: 'a' }, 31_000, 31_000, false) -> 'test deno: waiting 31s on a'
/** What a platform's watch says, `since` it last said anything, of a run
 * whose last test ended `idle` ago: how far it has come, every 15 seconds to
 * a person watching (`verbose`) and every minute otherwise, since a run
 * silent for minutes looks hung and gets stopped; and a wait to both. */
export let news = (
  name: string,
  p: Pick<Progress, 'count' | 'name'> & { said: number },
  idle: number,
  since: number,
  verbose: boolean,
): string | undefined =>
  p.count > p.said && since >= (verbose ? 15_000 : 60_000)
    ? `test ${name}: ${p.count} tests completed; now ${p.name}`
    : idle >= 10_000 && since >= 10_000
    ? `test ${name}: waiting ${Math.floor(idle / 1000)}s on ${p.name}`
    : undefined

/** Imports have longer to finish than individual cases. Scheduler waits
 * count toward the outer wall deadline, which bounds a runtime that cannot
 * make progress under sustained contention. */
export let stalled = (
  progress: Progress,
  now: number,
  wall: number,
  testLimit = 15_000,
  loadLimit = 30_000,
) => {
  let limit = progress.phase == 'loading' ? loadLimit : testLimit
  return now - progress.at >= limit ||
    wall - progress.wall >= Math.max(60_000, 2 * limit)
}

/// excused(4_000, 20_000, 1_000, 1_000) -> 4_000
/// excused(4_000, 20_000, 7_000, 1_000) -> 11_000
/// excused(18_000, 20_000, 7_000, 1_000) -> 20_000
/** When a step counts as begun, by its runtime's own clock, at a look that
 * came `since` ms after the one before. A look more than a pulse late means
 * the watch itself was held, by the computer or by its own work: what the
 * runtime said meanwhile is unread, and the runtime may have been held too.
 * That span is not counted against the step; the wall deadline of `stalled`
 * still counts it. */
export let excused = (at: number, now: number, since: number, pulse: number) =>
  since > 2 * pulse ? Math.min(now, at + since) : at

/// hung({ phase: 'testing', at: 2_000 }, 5_200) -> true
/// hung({ phase: 'testing', at: 5_000 }, 6_200) -> false
/// hung({ phase: 'loading', at: 5_000 }, 9_000) -> false
/** Whether what a run's deadline ended was a test that would not end, by the
 * runtime's own time: that is a failure to report. A file still loading, or a
 * test that is only slow on a busy computer, is work left to CI. */
export let hung = (
  { phase, at }: Pick<Progress, 'phase' | 'at'>,
  now: number,
  limit = 3_000,
) => phase == 'testing' && now - at >= limit

/** Each chunk `stream` says, a copy kept in `into` as it passes. A process's
 * output arrives as views of 64 KiB read buffers, one for a line or so: kept
 * as they came, a whole run's 30,000 lines held 2 GB. */
export async function* kept(
  stream: AsyncIterable<Uint8Array>,
  into: Uint8Array[],
) {
  for await (let b of stream) {
    into.push(b.slice())
    yield b
  }
}

/// reported('a ... ok (1ms)\n\nok | 1 passed | 0 failed (2ms)\n') -> true
/// reported('a ... ok (1ms)\nb ... ') -> false
/** Whether a runtime said its closing report, the line its runner ends on. */
export let reported = (out: string) =>
  /^(?:ok|FAILED) \| \d+ passed \|/m.test(out.replace(ansi, ''))

/// died({ name: 'b', count: 9, failed: [] }) -> ' during b, after 9 tests'
/// died({ name: 'c', count: 1, failed: [{ name: 'a' }] }) -> ' during c, after 1 test; failed before it: a'
/// died({ name: 'd', count: 9, failed: [{ name: 'a' }, { name: 'b' }] }) -> ' during d, after 9 tests; failed before it: a; b'
/**
 * What a runtime that ended before its closing report was doing, from what
 * it said as it ran: the test or file it was on, how many tests had ended,
 * and each that failed. Their errors are in what it said (./run.ts `file`);
 * the report that would have listed them never came.
 */
export let died = (
  { name, count, failed }: Pick<Progress, 'name' | 'count' | 'failed'>,
) =>
  ` during ${name}, after ${count} test${count == 1 ? '' : 's'}${
    failed.length
      ? `; failed before it: ${failed.map((f) => f.name).join('; ')}`
      : ''
  }`

/// named({ name: 'c', file: 'w/c_test.ts', failed: [{ name: 'a', file: 'w/a_test.ts' }, { name: 'b' }] })
///   -> '\nERRORS\n\na => ./w/a_test.ts\n\nb\n\nc => ./w/c_test.ts\n\nFAILED | ended before its report\n'
/// named({ name: 'c', failed: [{ name: 'a' }] }, true) -> '\nERRORS\n\na\n\nFAILED | ended before its report\n'
/// named({ name: 'c', failed: [] }, true) -> ''
/// named({ name: 'c', failed: [] }, false, 'timed out') -> '\nERRORS\n\nc\ntimed out\n\nFAILED | ended before its report\n'
/** The failures of a runtime that ended before its closing report, in that
 * report's own words: each test that failed, then the one it ended on, each
 * by its file where the runtime said it. A reader of the run's log
 * (bench/ci.ts `failing`) then knows what failed and where, as from a report
 * that came. A runtime the run `stopped`, because another stalled or the run
 * lost its parent, did not fail on the test it was on, so that one is not
 * named: named, it files a bug against whoever pushed last. `why` is the error
 * of the one it ended on, and a closing line keeps what another runtime says
 * next from being read as part of it. */
export let named = (
  { name, file, failed }: Pick<Progress, 'name' | 'file' | 'failed'>,
  stopped = false,
  why = '',
) => {
  let said = [...failed, ...stopped ? [] : [{ name, file }]]
    .map((f) => f.file ? `${f.name} => ./${f.file}` : f.name)
  if (why && !stopped) said.push(`${said.pop()}\n${why}`)
  return said.length
    ? `\nERRORS\n\n${said.join('\n\n')}\n\nFAILED | ended before its report\n`
    : ''
}

/// failures('a ... ok (1ms)\n\nERRORS\n\nb => ./a_test.ts\nError: no\n\n\nFAILED | 1 passed | 1 failed (2ms)\n', '') -> 'ERRORS\n\nb => ./a_test.ts\nError: no\n\n'
/// failures('', 'error: Module not found\n', 'test deno: 1') -> 'test deno: 1\nerror: Module not found\n'
/// failures('a ... FAILED (50s)\nError: the test did not end within 50000ms\n\nb ... ok (1ms)\nc ... ', '', 'test deno: SIGTERM during c', 1)
///   -> 'test deno: SIGTERM during c\na ... FAILED (50s)\nError: the test did not end within 50000ms\nc ...\n'
/**
 * What a run says of a platform that failed, unless `--verbose`: its
 * runner's report of the failures, without the counts that the run's own
 * closing line sums (bin/test-budget.ts); or, from a runner that ended
 * before it reported, `why`, each failure it said as it ran (a test's line
 * and its error, packages/testing/run.ts `file`), and the last `lines` it
 * said. Nothing about a test that passed, nor what a test printed:
 * `--verbose` says those.
 */
export let failures = (out: string, err: string, why = '', lines = 40) => {
  let plain = out.replace(ansi, '')
  let at = plain.lastIndexOf('\nERRORS\n')
  if (at >= 0) {
    return plain.slice(at + 1)
      .replace(/\n+(?:ok|FAILED) \| \d+ passed \|[^\n]*\n*$/, '\n\n')
  }
  let all = (plain + err.replace(ansi, '')).trimEnd().split('\n')
  let last = Math.max(0, all.length - lines)
  let said = [
    ...`${all.slice(0, last).join('\n')}\n`.matchAll(
      /^.+? \.\.\. FAILED \([^)]*\)\n(?:[^\n]+\n)*/gm,
    ),
  ].map((m) => m[0].trimEnd())
  return [why, ...said, ...all.slice(last)].join('\n') + '\n'
}

// Writes to a pipe may be short. Finish one report synchronously so another
// platform cannot splice bytes into its test names and durations.
function report(
  stream: { writeSync(bytes: Uint8Array): number },
  bytes: Uint8Array,
) {
  while (bytes.length) bytes = bytes.subarray(stream.writeSync(bytes))
}

let group = () => {
  let stat = Deno.readTextFileSync('/proc/self/stat')
  return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[2])
}

// A file from the checkout, as keys name it.
let rel = (url: string | URL) => relative(Deno.cwd(), fileURLToPath(url))

/** What every runtime's files depend on beside their own graphs: the config
 * and lock the runner resolves by, and git's config. */
export let ALSO = [
  'deno.json',
  'deno.jsonc',
  'deno.preact.json',
  'deno.lock',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  rel(new URL('./test.gitconfig', import.meta.url)),
]

/** Execution and assertions are shared test dependencies. Selection, loading
 * and pass bookkeeping have their own consumers; editing them does not change
 * the behavior each product test checks. */
export let RUNS = [
  rel(new URL('../packages/testing/run.ts', import.meta.url)),
  rel(new URL('./test-runtime.ts', import.meta.url)),
  rel(new URL('../workers/yak/runtime-resolve.ts', import.meta.url)),
  rel(new URL('../packages/workerd/resolve_testing.ts', import.meta.url)),
]

/** Time for a change's consumers, in milliseconds including test loading, by
 * what each took before. The run's deadline holds whatever they take now. */
export let SECONDS = 4_000

// Starting the runtimes takes the first of what a deadline leaves. The
// nearest tests get a little even when it leaves nothing.
let START_MS = 1_000, LEAST_MS = 500

/// allowance(10_000, 5_000) -> 4_000
/// allowance(10_000, 7_000) -> 2_000
/// allowance(10_000, 9_900) -> 500
/// allowance(undefined, 9_900) -> 4_000
/** What a change's consumers have at `now`, when the run starts no more
 * after `until`: selection takes longer on a busy computer, and tests chosen
 * for time it already spent would only be cut. */
export let allowance = (until: number | undefined, now: number) =>
  until == undefined
    ? SECONDS
    : Math.max(LEAST_MS, Math.min(SECONDS, until - now - START_MS))

/// expected({ 'a_test.ts': { x: 100, y: 5 } })('a_test.ts') -> 125
/// expected({})('a_test.ts') -> 20
/// expected({ 'a_test.ts': { x: 100 } }, { 'a_test.ts': 900 })('a_test.ts') -> 900
/// expected({}, { 'b_test.ts': 10, 'c_test.ts': 290 })('a_test.ts') -> 150
/// expected({ 'a_test.ts': { x: 100 } }, { 'a_test.ts': 900 }, { 'a_test.ts': 200 })('a_test.ts', ['x', 'y']) -> 301
/// expected({}, { 'a_test.ts': 900 })('a_test.ts', ['x']) -> 900
/** What a file is expected to take: what it took whole as it last ran here
 * (@yaks/testing/deps `took`), loading included; else what its tests over the
 * budget last took (bench/test-budget.json) and a short load, or what a file
 * that ran here took on average, if that is more. Most files take a few
 * milliseconds and a few take seconds, so one costed at the typical file's
 * load would let every file not yet timed into a run and overrun its budget.
 * Given only some of its cases, it is its load as last timed (`loads`) and
 * what those take, a case under the budget taking its 1 ms. */
export let expected = (
  list: Record<string, Record<string, number>>,
  took: Record<string, number> = {},
  loads: Record<string, number> = {},
) => {
  let times = Object.values(took)
  let mean = times.reduce((sum, ms) => sum + ms, 0) / (times.length || 1)
  let whole = (file: string) =>
    took[file] ??
      Math.max(
        Object.values(list[file] ?? {}).reduce((sum, ms) => sum + ms, 20),
        mean,
      )
  return (file: string, cases?: string[]) =>
    cases && loads[file] != undefined
      ? Math.min(
        whole(file),
        cases.reduce((sum, c) => sum + (list[file]?.[c] ?? 1), loads[file]),
      )
      : whole(file)
}

/// ahead(['a_test.ts'], () => 59_000, ['a']) -> undefined
/// ahead(['a_test.ts', 'b_test.ts'], () => 240_000, ['w'])
///   -> 'test: 2 files, about 8 min by what they took before. It says how far it has come each minute. A change\'s own run is `deno task test` with no paths.'
/// ahead(['a_test.ts'], () => 90_000, [])
///   -> 'test: 1 file, about 2 min by what they took before. It says how far it has come each minute.'
/** What a run that will take a minute or more says as it starts, so its
 * quiet is not taken for a hang; one naming paths is told of the change's
 * own run. */
export let ahead = (
  run: string[],
  cost: (file: string) => number,
  paths: string[],
): string | undefined => {
  let ms = run.reduce((sum, f) => sum + cost(f), 0)
  if (ms < 60_000) return
  return [
    `test: ${run.length} file${run.length == 1 ? '' : 's'}, about ${
      Math.round(ms / 60_000)
    } min by what they took before. It says how far it has come each minute.`,
    paths.length ? "A change's own run is `deno task test` with no paths." : '',
  ].filter(Boolean).join(' ')
}

/** Relevant files, leaving out sources and observed dependencies already
 * passed, and those past what a change's own run has time for. */
export let chosen = async (
  files: string[],
  all: boolean,
  also: string[] = [],
  changed?: string[],
  sources: string[] = [],
  inspect = survey,
  parsed?: ReadonlyMap<string, Examples>,
  edited?: Record<string, string[]> | Promise<Record<string, string[]>>,
  reached = false,
  entries?: string[],
  changedCases?:
    | Record<string, string[]>
    | Promise<Record<string, string[]>>,
  until?: number,
  ownOnly = false,
) => {
  let left = () => ownOnly ? 0 : allowance(until, Date.now())
  let picked = await choose(files, {
    edits: edited,
    listed: entries,
    budget: reached ? undefined : left,
    consumerBudget: changedCases == undefined ? undefined : left,
    changedCases,
    cost: expected((await budget()).tests, took(), took(LOADS)),
    all,
    changed,
    sources,
    observed: true,
    kind: (f) => tested(f) ? platform(f) : 'deno',
    also: () => [...ALSO, ...also],
    runner: RUNS,
    owner: member,
    inspect,
    parsed,
  })
  keepRenderers()
  return picked
}

/// source('workers/yak/operator-line.ts') -> true
/// source('workers/yak/operator-line_test.ts') -> false
/// source('packages/graph') -> false
/// source('packages/graph/README.md') -> false
/** Whether a path a run is given names a source module: it stands for a
 * change to that module, and the run selects the tests depending on it. */
export let source = (path: string) =>
  /\.[mc]?[jt]sx?$/.test(path) && !tested(path)

/// unrun({ tests: [], types: [], checks: [] }) -> ''
/// unrun({ tests: ['a_test.ts'], types: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'], checks: ['lint'] })
///   -> "out of time for the change's own tests and examples (a_test.ts), types (a.ts, b.ts, c.ts and 2 more), lint. To run them: deno task test --own"
/** What of the change's own a deadline left unrun, the first few files of each
 * kind by name, and the command that runs it. */
export let unrun = (
  { tests, types, checks }: {
    tests: string[]
    types: string[]
    checks: string[]
  },
): string => {
  let some = (kind: string, files: string[]) =>
    files.length
      ? [
        `${kind} (${files.slice(0, 3).join(', ')}${
          files.length > 3 ? ` and ${files.length - 3} more` : ''
        })`,
      ]
      : []
  let left = [
    ...some('tests and examples', tests),
    ...some('types', types),
    ...checks,
  ]
  return left.length
    ? `out of time for the change's own ${
      left.join(', ')
    }. To run them: deno task test --own`
    : ''
}

/** Plan a run before starting runtimes, and start checking its sources: `ok`
 * settles beside the tests, the types of what the change reaches taking
 * seconds of one core. A whole run needs no git history or source checks: the
 * gate has already checked the sources. */
export let prepare = async (
  args: string[],
  sqlite: string,
  effects: {
    changes: typeof changes
    listed?: typeof listed
    edits: typeof edits
    format: typeof format
    find: (paths: string[]) => ReturnType<typeof discover>
    chosen: typeof chosen
    /** The modules the Worker imports, written (./workspace-dependencies.ts). */
    made?: () => Promise<unknown>
    check: (
      changed: string[],
      snapshot?: Promise<Survey | undefined>,
      bodiesOnly?: boolean,
      until?: number,
      left?: Set<string>,
      cut?: Set<string>,
    ) => ReturnType<typeof check>
  } = {
    changes,
    listed,
    edits: import.meta.main && owns(args) ? editsApart() : edits,
    format,
    find: (paths: string[]) => suite(paths, PAGES),
    chosen,
    made: async () => {
      let { generate } = await import('./workspace-dependencies.ts')
      if (await generate()) {
        throw new Error('workers/yak/gen.ts --modules failed')
      }
    },
    check: (
      changed: string[],
      snapshot?: Promise<Survey | undefined>,
      bodiesOnly = false,
      until?: number,
      left?: Set<string>,
      cut?: Set<string>,
    ) =>
      check(
        changed,
        undefined,
        undefined,
        snapshot,
        bodiesOnly,
        until,
        left,
        cut,
      ),
  },
  resolve = sourceSurvey,
  until?: number,
) => {
  // `--reached` runs every test the change reaches, past the budget: main's
  // CI, where the consumers a change's own run leaves out must run.
  let reached = args.includes('--reached')
  let ownOnly = args.includes('--own')
  let flags = args.filter((a) =>
    a.startsWith('--') && !OWN.test(a) && a != '--reached' && a != '--own'
  )
  let paths = args.filter((a) => !a.startsWith('--'))
  let tags = flags.filter((a) => a.startsWith('--tag='))
    .flatMap((a) => a.slice(6).split(','))
  let named = PLATFORMS.filter((p) => tags.includes(p))
  let on = (p: string) => !named.length || named.includes(p)
  // A whole run has no change to find, and main's gate checks out one commit,
  // with no parent for git to compare it with.
  let all = flags.includes('--all')
  let comparison = { at: Deno.env.get('TASKS_TEST_BASE') }
  let changedPaths = all ? [] : await effects.changes(comparison)
  // What the change adds or removes changes its directories' listings; an
  // edit leaves them as they were.
  let entries = all || paths.length
    ? undefined
    : await effects.listed?.(comparison)
  let changedFiles = await effects.format(changedPaths)
  // What a whole change edits, which ranks the files naming it
  // (@yaks/testing/names); a run of named paths is no change's.
  let edited = all || paths.length || !changedPaths.length
    ? undefined
    : effects.edits({ ...comparison, paths: changedPaths })
  void edited?.catch(() => {})
  // Written while the change is read and its tests found, for the survey and
  // the type check that follow them.
  let made = Promise.resolve(effects.made?.())
  void made.catch(() => {})
  let snapshot = Promise.withResolvers<Survey | undefined>()
  void snapshot.promise.catch(() => {})
  let inspected = false
  let inspect = async (paths: string[]) => {
    inspected = true
    await made
    // The type check shares a survey of every source; with nothing changed it
    // checks none, so only the files being chosen among are surveyed.
    let work = all || !changedFiles.length
      ? survey(paths, undefined, FACTS)
      : resolve(paths)
    snapshot.resolve(work)
    return work
  }
  // The modules whose types the deadline left, known once `ok` settles.
  let untyped = new Set<string>()
  // The other source checks it ended, by name, known then too.
  let cut = new Set<string>()
  let ok = all
    ? Promise.resolve(true)
    : Promise.all([edited, made]).then(([compared]) =>
      effects.check(
        changedFiles,
        snapshot.promise,
        ownOnly || changedPaths.every((path) => compared?.[path]?.bodies),
        until,
        untyped,
        cut,
      )
    ).catch((e) => (console.error(e), false))
  try {
    // Source files named are selected from as a change is, among every file;
    // the tests and pages named beside them are their own change, so each
    // reaches itself.
    let modules = paths.filter(source)
    let rest = paths.filter((p) => !source(p))
    let given = modules.length && rest.length
      ? await effects.find(rest)
      : undefined
    let { tests, pages, parsed } = await effects.find(
      paths.length && !modules.length ? paths : ROOTS,
    )
    let only = (found: { tests: string[]; pages: string[] }) => [
      ...found.tests.filter((f) => on(platform(f))),
      ...on('deno') ? found.pages : [],
    ]
    let files = only({ tests, pages })
    // Choose files before starting runtimes; hand each its dependency keys.
    let changed = modules.length
      ? [...modules, ...given ? only(given) : []]
      : !paths.length && !all
      ? changedPaths
      : undefined
    // What the change edits is read while the dependency graph is: selection
    // asks for it only once it has the graph (@yaks/testing/choose).
    let declarations = edited?.then((compared) =>
      Object.fromEntries(
        Object.entries(compared).map(([path, { names }]) => [path, names]),
      )
    )
    let changedCases = !paths.length && !all && !reached
      ? Promise.resolve(edited).then((compared) =>
        Object.fromEntries(
          Object.entries(compared ?? {}).flatMap(([path, { cases }]) =>
            cases ? [[path, cases]] : []
          ),
        )
      )
      : undefined
    let configured = changed?.some((path) => path.endsWith('.toml'))
      ? await declarations
      : undefined
    let runtimeChanges = changed?.filter((path) =>
      !path.endsWith('.toml') || configured?.[path]?.length !== 0
    )
    let { keys, run, own: mine, beyond, cases } = await effects.chosen(
      files,
      all,
      [sqlite],
      runtimeChanges,
      changedFiles.filter((f) => /\.[mc]?[jt]sx?$/.test(f) && !excluded(f)),
      inspect,
      parsed,
      declarations,
      reached,
      entries,
      changedCases,
      until,
      ownOnly,
    )
    if (!inspected) snapshot.resolve(undefined)
    await made
    return {
      flags,
      paths,
      tags,
      files,
      changed,
      keys,
      run,
      mine,
      beyond,
      cases,
      ok,
      untyped,
      cut,
    }
  } catch (error) {
    snapshot.reject(error)
    await ok
    throw error
  }
}

// `--bulk` gives each document environment its selected files and their keys.
if (import.meta.main && Deno.args[0] === '--bulk') {
  // This coordinator and all its children stay in the outer runner's process
  // group: a signal still settles the complete tree, not just a platform's
  // leader.
  let args = Deno.args.slice(1)
  let flags = args.filter((a) => a.startsWith('--'))
  let paths = args.filter((a) => !a.startsWith('--'))
  let verbose = flags.includes('--verbose')
  let timeout = flags.findLast((f) => f.startsWith('--timeout='))?.slice(10)
  let idleLimit = Number(
    Deno.env.get('TASKS_TEST_IDLE_MS') ??
      (timeout == null ? 15_000 : Number(timeout) + 5_000),
  )
  if (!Number.isFinite(idleLimit) || idleLimit < 1) {
    throw new Error('invalid test idle limit')
  }
  // How often the watch looks: at each tick it detects a vanished parent and
  // an idle platform, so its granularity bounds how fast either is caught. A
  // second in a run; a test that provokes one of those sets it small.
  let pulse = Number(Deno.env.get('TASKS_TEST_WATCH_MS') ?? 1_000)
  if (!Number.isFinite(pulse) || pulse < 1) {
    throw new Error('invalid test watch interval')
  }
  // `--jobs=n` runs the deno files on n runtimes at once: main's gate, which
  // has its machine to itself. A run on a shared box takes one core.
  let jobs = Number(
    flags.findLast((f) => f.startsWith('--jobs='))?.slice(7) ?? 1,
  )
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error('invalid test jobs')
  let forwarded = flags.filter((f) => !f.startsWith('--jobs='))
  let runs = dealt(platforms(paths), jobs)
  // Past `until` a runtime loads no more files; the run then ends what is
  // still running.
  let until = Number(
    flags.findLast((f) => f.startsWith('--until='))?.slice(8) ?? Infinity,
  )
  // A platform's runtimes, at once or after one another, each write their
  // times as a part of their own.
  let parts = new Map<string, number>()
  let children = new Set<Deno.ChildProcess>()
  let host = runtime()
  // What a runtime may hold before it hands the files left to a fresh one. The
  // default leaves room in a session's 6 GiB for selection, type checks,
  // temporary files and the other platforms beside one deno runtime.
  let full = flags.findLast((f) => f.startsWith('--full=')) ??
    `--full=${3 * 1024 ** 3}`
  let spawn = (p: string, files: string[], rest: string) => {
    let part = (parts.get(p) ?? 0) + 1
    parts.set(p, part)
    let child = new Deno.Command(Deno.execPath(), {
      args: [
        ...host.args,
        ...p == 'preact'
          ? [
            '--no-lock',
            '--node-modules-dir=manual',
            '--import-map',
            preactImports,
          ]
          : [],
        RUNNER,
        `--platform=${p}`,
        ...forwarded,
        full,
        `--rest=${rest}`,
        `--claims=${claims}/${p}`,
        ...part > 1 ? [`--part=${part}`] : [],
        ...files,
      ],
      env: host.env,
      stdin: 'inherit',
      // Keep each reporter intact: platforms running at once would
      // interleave their half-lines. Drain concurrently below.
      stdout: 'piped',
      stderr: 'piped',
    }).spawn()
    children.add(child)
    return child
  }
  // Which files a runtime has taken, a directory for each platform.
  let claims = await Deno.makeTempDir({ prefix: 'test-claims-' })
  for (let p of PLATFORMS) await Deno.mkdir(`${claims}/${p}`)
  let failed: string[] = []
  // Each platform is idle by its runtime's own time once that runtime starts
  // (@yaks/testing/own): the wall clock less what the box kept it, and every
  // process it started, waiting for a CPU. A runtime that hangs waits for no
  // CPU, so it is ended as soon on a busy box as on an idle one.
  let progress = runs.map(() => {
    let now = own(Deno.pid, { every: pulse / 2 })
    return {
      now,
      name: 'loading tests',
      file: undefined as string | undefined,
      at: now(),
      wall: performance.now(),
      phase: 'loading' as Progress['phase'],
      count: 0,
      failed: [] as Named[],
      ended: [] as NonNullable<Progress['ended']>,
      files: [] as string[],
      said: 0,
      reported: Date.now(),
      done: false,
    }
  })
  // What each platform has said, kept as it comes: one ended before its
  // closing report is said with all of it.
  let heard = runs.map(() => ({
    out: [] as Uint8Array[],
    err: [] as Uint8Array[],
    from: 0,
    after: 0,
  }))
  let bytes = (parts: Uint8Array[]) => {
    let all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    parts.reduce((at, p) => (all.set(p, at), at + p.length), 0)
    return all
  }
  // A platform's report, once: whole when verbose, and otherwise only a red
  // one's failures. `status` is how its runtime ended; none, when it outlived
  // the run's end.
  let recent = (i: number) => {
    let { out, err, from, after } = heard[i]
    let decode = (parts: Uint8Array[]) => new TextDecoder().decode(bytes(parts))
    return [decode(out.slice(from)), decode(err.slice(after))] as const
  }
  let red = (out: string, err: string, why: string) =>
    report(Deno.stdout, new TextEncoder().encode(failures(out, err, why)))
  // A runtime the deadline ended wrote no times. What it said it ran stands in
  // for them, so the closing line counts its tests; a file it did not finish
  // has no load, and is counted as left.
  let recorded = (i: number) => {
    let dir = flags.findLast((f) => f.startsWith('--times='))?.slice(8)
    if (!dir) return
    let { platform } = runs[i], p = progress[i]
    let part = parts.get(platform) ?? 1
    let tests = p.ended.map((t) => ({ ...t, cpu: t.ms }))
    if (stopped.has(i)) {
      let ms = Math.round(p.now() - p.at)
      tests.push({ file: p.file ?? '', name: p.name, ms, cpu: ms, ok: false })
    }
    let times = {
      wall: 0,
      planned: 0,
      loading: 0,
      loads: Object.fromEntries(p.files.map((f) => [f, 0])),
      remembered: {},
      ignored: 0,
      left: 0,
      tests,
    }
    try {
      Deno.mkdirSync(dir, { recursive: true })
      Deno.writeTextFileSync(
        `${dir}/${platform}${part > 1 ? `-${part}` : ''}.json`,
        JSON.stringify(times),
        { createNew: true },
      )
    } catch (e) {
      // It ended after writing its own.
      if (!(e instanceof Deno.errors.AlreadyExists)) throw e
    }
  }
  let say = (i: number, status?: Deno.CommandStatus, reportedPart = false) => {
    if (progress[i].done) return
    progress[i].done = true
    if (late) recorded(i)
    // One the deadline ended has only its failures to say, a test that would
    // not end among them.
    if (late && !progress[i].failed.length && !stopped.has(i)) {
      if (verbose) {
        report(Deno.stdout, bytes(heard[i].out))
        report(Deno.stderr, bytes(heard[i].err))
        console.error(
          `test ${runs[i].name}: out of time on ${progress[i].name}`,
        )
      }
      return
    }
    let ok = status?.success ?? false
    // A runtime that died (out of memory, say) never listed its failures.
    let [out, err] = recent(i)
    let cut = !ok && !reported(out)
    let why = `test ${runs[i].name}: ${
      status ? status.signal ?? status.code : 'still running'
    }${cut ? died(progress[i]) : ''}`
    if (verbose) {
      report(Deno.stdout, bytes(heard[i].out))
      report(Deno.stderr, bytes(heard[i].err))
    } else if (!ok && !reportedPart) red(out, err, why)
    if (cut) {
      let said = named(
        progress[i],
        ending && i != stuck && !stopped.has(i),
        i == stuck ? ended : why,
      )
      report(Deno.stdout, new TextEncoder().encode(said))
    }
    if (!ok) failed.push(why)
  }
  // The closing word on a long run: which platforms were red, after every one
  // of them has printed its own report. A short run said each as it ended.
  // What a deadline left is the driver's to say, which knows the change's own
  // files from its consumers.
  let finish = () => {
    clearInterval(watch)
    Deno.removeSync(claims, { recursive: true })
    if (verbose && failed.length) {
      console.error(`\n─── ${failed.length} failing platform(s) ───`)
      for (let line of failed) console.error(`  ${line}`)
    }
    Deno.exit(failed.length ? 1 : 0)
  }
  // How long ended platforms have to end and say what they said; one still
  // going after it is said as it stands.
  let GRACE = 2_000
  let parent = Deno.ppid
  let ending = false
  let late = false
  // The platforms the deadline ended on a test that would not end.
  let stopped = new Set<number>()
  // The platform that stalled, when that is why the run is ending.
  let stuck: number | undefined
  // What it said as it ended the run.
  let ended = ''
  // Ends the run: every platform ends, then each says what it said, so the
  // failure that came before a hang is in the report.
  let end = (why?: string, stalledAt?: number) => {
    if (ending) return
    ending = true
    stuck = stalledAt
    if (why) {
      ended = why
      console.error(why)
      failed.push(why)
    } else {
      late = true
      for (let [i, p] of progress.entries()) {
        if (!p.done && hung(p, p.now())) stopped.add(i)
      }
    }
    // runTestCommands starts this coordinator as a session leader. End its
    // whole process group, including test-spawned descendants, but this
    // process, which hears its own signal as nothing. A direct `--bulk`
    // invocation only owns its immediate children.
    if (group() == Deno.pid) {
      Deno.addSignalListener('SIGTERM', () => {})
      Deno.kill(-Deno.pid, 'SIGTERM')
    } else for (let child of children) child.kill('SIGTERM')
    setTimeout(() => {
      for (let i of runs.keys()) say(i)
      finish()
    }, late ? GRACE / 4 : GRACE)
  }
  let looked = performance.now()
  let watch = setInterval(() => {
    if (Deno.ppid != parent) {
      end('test bulk: parent exited; ending its platforms')
      return
    }
    let since = performance.now() - looked
    looked += since
    if (verbose && since > 2 * pulse) {
      console.error(
        `test bulk: the watch was held ${(since / 1000).toFixed(1)}s`,
      )
    }
    for (let [i, p] of progress.entries()) {
      if (p.done) continue
      let name = runs[i].name
      let now = p.now()
      p.at = excused(p.at, now, since, pulse)
      let wall = performance.now()
      let idle = wall - p.wall
      let told = news(name, p, idle, Date.now() - p.reported, verbose)
      if (told) {
        console.error(told)
        p.said = p.count
        p.reported = Date.now()
      }
      if (stalled(p, now, wall, idleLimit)) {
        end(
          `test ${name}: timed out after ${
            Math.ceil(idle / 1000)
          }s on ${p.name}`,
          i,
        )
        return
      }
    }
  }, pulse)
  if (until < Infinity) {
    setTimeout(() => end(), Math.max(0, until + END_MS - OWN_MS - Date.now()))
  }
  let run = async (i: number) => {
    let { platform, name, files } = runs[i]
    let p = progress[i]
    let rest = await Deno.makeTempFile({ prefix: 'test-rest-' })
    let status: Deno.CommandStatus | undefined
    let reportedPart = false
    try {
      while (files.length && !ending) {
        let heardPart = heard[i]
        let { out, err } = heardPart
        heardPart.from = out.length
        heardPart.after = err.length
        reportedPart = false
        await Deno.writeTextFile(rest, '')
        if (ending) break
        let child = spawn(platform, files, rest)
        p.now = own(child.pid, { every: pulse / 2 })
        p.at = p.now()
        p.wall = performance.now()
        p.phase = 'loading'
        p.name = `loading ${files[0]}`
        p.file = files[0]
        let [ended] = await Promise.all([
          child.status,
          observe(kept(child.stdout, out), p, p.now),
          Array.fromAsync(kept(child.stderr, err), () => {}),
        ])
        children.delete(child)
        status = ended.success && status ? status : ended
        let next = await Deno.readTextFile(rest)
        if (!next || ended.signal || Date.now() >= until) break
        if (!verbose && !ended.success) {
          red(...recent(i), `test ${name}: ${ended.code}`)
        }
        // Any test failures in this part have already been printed.
        reportedPart = true
        // Another runtime may have taken all that this one left.
        let taken = new Set(
          [...Deno.readDirSync(`${claims}/${platform}`)].map((e) => e.name),
        )
        files = (JSON.parse(next) as string[])
          .filter((f) => !taken.has(encodeURIComponent(f)))
      }
    } finally {
      await Deno.remove(rest)
    }
    say(i, status, reportedPart)
  }
  await Promise.all(runs.map((_, i) => run(i)))
  finish()
} else if (import.meta.main) {
  Deno.env.set(RUN, String(Deno.pid))
  // The one SQLite every runtime of the run opens, on this box as on main's
  // gate (./sqlite.ts). Every file's key holds the library's bytes, so a file
  // that passed on another SQLite runs again. The pinned sqlite3 shell that
  // bin/backup runs is built beside it, once a machine, not inside a test.
  if (owns(Deno.args)) warm()
  let [sqlite] = await Promise.all([library(), shell()])
  Deno.env.set('DENO_SQLITE_PATH', sqlite)
  let b = await budget()
  let from = Deno.args.find((a) => a.startsWith('--from='))?.slice(7)
  if (from) Deno.exit(await say(b, await read(from), Deno.args))
  let until = owns(Deno.args) ? began + OWN_MS : undefined
  let {
    flags,
    paths,
    tags,
    files,
    changed,
    keys,
    run,
    mine,
    beyond,
    cases,
    ok,
    untyped,
    cut,
  } = await prepare(Deno.args, sqlite, undefined, undefined, until)
  let whole = !paths.length && !tags.length && flags.includes('--all')
  let long = whole ? undefined : ahead(run, expected(b.tests, took()), paths)
  if (long) console.error(long)
  let keyed = await Deno.makeTempFile({ prefix: 'test-keys-', suffix: '.json' })
  await Deno.writeTextFile(keyed, JSON.stringify(Object.fromEntries(keys)))
  let picked = await Deno.makeTempFile({
    prefix: 'test-cases-',
    suffix: '.json',
  })
  await Deno.writeTextFile(picked, JSON.stringify(Object.fromEntries(cases)))
  let suite: Suite = async (more) => {
    if (!run.length) return { code: 0 }
    let bulk: TestCommand = {
      command: Deno.execPath(),
      args: [
        'run',
        '-A',
        import.meta.filename!,
        '--bulk',
        ...flags,
        `--keys=${keyed}`,
        `--cases=${picked}`,
        ...until == undefined ? [] : [`--until=${until}`],
        ...more,
        ...run,
      ],
      env: { DENO_DIR: denoDir(), ...GIT },
    }
    return await runTestCommands([bulk])
  }
  let left = files.length - run.length - beyond
  let measured = await measure(suite, whole)
  // What the deadline kept from being checked: such a run is no pass.
  let missed: string[] = []
  let nearest = ''
  if (until != undefined && !measured.code) {
    // A file the deadline stopped short of has no load time.
    let loaded = new Set(
      Object.values(measured.runs).flatMap((r) => Object.keys(r.loads ?? {})),
    )
    let late = run.filter((f) => !loaded.has(f))
    missed = late.filter((f) => mine.includes(f))
    beyond += late.length - missed.length
    if (
      late.length && !Object.values(measured.runs).some((r) => r.tests.length)
    ) {
      nearest =
        `out of time before any test ran. To run the nearest: deno task test ${
          late.slice(0, 3).join(' ')
        }`
    }
  }
  let passed = await ok
  let touched = (path: string) => !!changed?.includes(path)
  let unfinished = unrun({
    tests: missed,
    types: [...untyped].filter(touched),
    checks: [...cut],
  }) || nearest
  // Importers left to CI are said; they do not make the run unfinished.
  let importers = unchecked(
    [...untyped].filter((path) => !touched(path)),
    (changed ?? []).filter(decides),
  )
  if (importers) console.error(importers)
  // The last line is the run's verdict: a failure, or else what was left.
  let incomplete = () => {
    if (unfinished) console.error(`INCOMPLETE | ${unfinished}`)
  }
  let red = measured.code || !passed
  if (red) incomplete()
  let code = await say(b, { ...measured, left, beyond }, Deno.args)
  if (!passed) console.error('FAILED | the source checks above failed')
  if (!red) incomplete()
  Deno.exit(passed ? code : 1)
}
