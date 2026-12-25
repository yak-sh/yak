#!/usr/bin/env -S deno run -A
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
// The runner: every test module and example page it is given, loaded into
// this one runtime a file at a time, each file's tests run as it loads.
//
//   main.ts [--tag=t]... [--platform=p] [--all] [--also=path]... [--keys=file]
//     [--cases=file] [--timeout=ms] [--times=dir] [--rest=file] [--claims=dir] [--full=bytes] [--part=n]
//     [--until=ms]
//     [--verbose] path...
//
// A path is a test module (`*_test.ts`), a page whose examples run (a module
// or a Markdown page), or a directory holding them. `--tag` keeps the tests
// carrying every tag named, and `--platform` is a tag every test here
// carries. A file whose pass is kept, nothing it depends on changed since
// (./deps.ts), is left out unless `--all` is given; `--also` names what every
// file depends on beside its own graph. `--keys` names a JSON file holding
// the key of each file given, from a caller that chose them already
// (./choose.ts): every file given runs. `--cases` names a JSON file holding,
// for a file that runs only some of its tests, their names (./choose.ts
// `cases`); such a file is not kept as passed, nor timed whole. The runner observes file reads and
// module-loading boundaries as it runs
// (./reads.ts), and keeps a pass by that too.
//
// A test that has not ended within `--timeout` of its own time fails, and the
// run goes on (./run.ts `one`).
// `--times` writes what each test and each file's load took, and the proof
// of each file the run remembered as passed, to `<dir>/<platform>.json`, or
// `<dir>/<platform>-<n>.json` for `--part=n`.
//
// A runtime keeps every module it loaded, and whatever their tests left
// reachable, until it exits. With `--rest`, once it holds more than FULL, or
// the fewer bytes `--full` names (`full` below), it loads no more files and writes those it
// did not reach to that file as a JSON list, for a fresh runtime to run
// (bin/test.ts).
//
// Runtimes given the same files and one `--claims` directory divide them as they
// go: each file is run by the first to make its entry there.
//
// `--until` is the time, in epoch milliseconds, past which it starts no more
// tests. The files then load in the order given, so the caller says which
// matter most.
//
// Each test is said as it runs, a failure's error right after it, and the
// closing report says every failure again; each error is cut short (./run.ts
// `brief`) unless `--verbose`. The exit code is 1 when a test failed.
import { choose } from './choose.ts'
import { drive } from './drive.ts'
import { FACTS, LOADS, note, proof, remember, survey, tally } from './deps.ts'
import { discover, tested } from './find.ts'
import { examples } from './load.ts'
import { inherited, observe } from './reads.ts'
import { among, type Outcome, release, summary, timed } from './run.ts'
import { collect, from, type Test, test } from './suite.ts'
import { tick } from './wait.ts'

// Before anything a test could start inherits it.
system.env.delete('DENO_AUDIT_PERMISSIONS')
let observation = observe()

let FLAGS =
  /^--(tag|platform|also|keys|cases|timeout|times|rest|claims|part|full|until)=(.*)$|^--(all|verbose)$/
let odd = system.args.find((a) => a.startsWith('--') && !FLAGS.test(a))
if (odd) {
  console.error(`main.ts: the runner has no flag ${odd}`)
  system.exit(2)
}
let flag = (name: string) =>
  system.args.map((a) => a.match(FLAGS)).filter((m) => m?.[1] == name)
    .map((m) => m![2])
let platform = flag('platform').at(-1) ?? ''
// Every test here carries the platform's tag, so naming it picks them all.
let tags = flag('tag').flatMap((t) => t.split(','))
  .filter((t) => t && t != platform)
let timeout = Number(flag('timeout').at(-1) ?? 50_000)
if (!Number.isFinite(timeout) || timeout < 1) {
  throw new Error('invalid test timeout')
}
let all = system.args.includes('--all')
let verbose = system.args.includes('--verbose')
let paths = system.args.filter((a) => !a.startsWith('--'))
let given = flag('keys').at(-1)
let listed = flag('cases').at(-1)
let some: Record<string, string[]> = listed
  ? JSON.parse(await io.readTextFile(listed))
  : {}
let rest = flag('rest').at(-1)
let part = flag('part').at(-1)
let claims = flag('claims').at(-1)
// Making a directory succeeds for one process only.
let claim = (path: string) => {
  if (!claims) return true
  try {
    io.mkdirSync(`${claims}/${encodeURIComponent(path)}`)
    return true
  } catch (error) {
    if (io.isAlreadyExists(error)) return false
    throw error
  }
}
let GIB = 1024 ** 3
let until = Number(flag('until').at(-1) ?? Infinity)
let FULL = Number(flag('full').at(-1) ?? GIB)
// Collect when the runtime grows, allow finalizers to close native handles,
// and give back the memory they free (@yaks/process `trim`). Only a runner
// with an explicit handoff releases shared fixtures before the last file.
let sweep = (globalThis as { gc?: () => void }).gc
let releases: Outcome[] = []
let sweepAt = Math.min(GIB, FULL)
let trim = async () => {
  sweep?.()
  await tick()
  system.trim()
  return system.memoryUsage().rss
}
let full = async () => {
  if (system.memoryUsage().rss <= sweepAt) return false
  let kept = await trim()
  if (rest && kept > FULL) {
    releases.push(...await release(timeout, verbose))
    kept = await trim()
  }
  // Native SQLite pages do not count toward JavaScript heap pressure. Give
  // unreachable fixtures a chance to free them, then wait for memory to
  // grow again before collecting.
  sweepAt = rest
    ? Math.min(FULL, kept + GIB / 4)
    : Math.max(GIB, kept + GIB / 4)
  return !!rest && kept > FULL
}
let started = performance.now()
let here = (path: string) => new URL(path, `file://${system.cwd()}/`).href
let code = (path: string) => /\.[mc]?[jt]sx?$/.test(path)

// The files given, or found under the paths, and the key of each.
let { tests: found, pages: shown, parsed } = given
  ? {
    tests: paths.filter(tested),
    pages: paths.filter((p) => !tested(p)),
    parsed: undefined,
  }
  : await discover(paths)
let chosen = given
  ? {
    keys: new Map(Object.entries(JSON.parse(await io.readTextFile(given)))),
    run: [...found, ...shown],
  }
  : await choose([...found, ...shown], {
    all,
    observed: true,
    parsed,
    kind: () => platform,
    also: () => ['deno.json', 'deno.jsonc', 'deno.lock', ...flag('also')],
    runner: [
      new URL('./run.ts', import.meta.url).pathname.replace(
        `${system.cwd()}/`,
        '',
      ),
    ],
  })
let key = chosen.keys as Map<string, string>
let running = new Set(chosen.run)
let modules = found.filter((m) => running.has(m))
let pages = shown.filter((p) => running.has(p))
let left = found.length + shown.length - running.size

let planned = performance.now() - started
let collected = collect()
let picked = (t: Test) => tags.every((tag) => t.tags.includes(tag))
let load = async (path: string) => {
  let at = collected.length
  observation.mark(path)
  from(path)
  try {
    await (tested(path)
      ? import(here(path))
      : examples(path, parsed?.get(path)))
  } catch (error) {
    test(`${path} loads`, () => {
      throw error
    })
  }
  let tests = collected.splice(at).filter(picked)
  let only = some[path] && among(tests, some[path])
  if (!only) delete some[path]
  return only || tests
}
// Examples load before test modules, while the runtime's import graph is small.
let { outcomes, loading, loads, took, rest: unreached } = await drive(
  until < Infinity ? paths : [...pages, ...modules],
  load,
  { timeout, verbose, full, claim, over: () => Date.now() >= until },
)
// What a file kept for those after it ends with the runtime's files, as it
// would have ended with the runtime's memory.
outcomes.push(...releases, ...await release(timeout, verbose))
console.log('recording test results')

// A file passed when every test it declared ran and passed; a run that
// picked by tag ran only some, as did a file given its cases. Its pass is kept by its proof: its key, and
// what it read as it ran, as that is now.
let failed = new Set(outcomes.filter((o) => !o.ok).map((o) => o.test.file))
let passing = tags.length
  ? []
  : [...modules, ...pages].filter((p) =>
    p in took && !failed.has(p) && key.has(p) && !(p in some)
  )
tally(
  Object.fromEntries(Object.entries(took).filter(([p]) => !(p in some))),
)
tally(
  Object.fromEntries(
    Object.entries(loads).map(([p, ms]) => [p, Math.round(ms)]),
  ),
  LOADS,
)
let seen = observation.reads()
let asks = observation.asks()
observation.close()
let s = await survey(
  [
    ...new Set([
      ...passing,
      ...passing.flatMap((p) => seen.get(p) ?? []),
      ...asks.map((a) => a.to),
    ].filter(code)),
  ],
  undefined,
  FACTS,
)
// What each file depends on: what it read, and what it may have been given by a
// module an earlier file of this runtime loaded it through.
let depends = s && inherited(seen, asks, s.loaders)
let read = new Map(depends ? passing.map((p) => [p, depends(p)]) : [])
let remembered: Record<string, string> = s
  ? Object.fromEntries(
    await Promise.all(
      passing.map(async (p) => [
        p,
        await proof(s, key.get(p)!, read.get(p), true),
      ]),
    ),
  )
  : {}
remember(Object.values(remembered))
if (s) {
  note(
    Object.fromEntries(read),
    undefined,
    Object.fromEntries(passing.map((p) => [p, key.get(p)!])),
  )
}
let wall = performance.now() - started
summary(outcomes, wall, { left, planned, loading }, verbose)
let times = flag('times').at(-1)
if (times) {
  await io.mkdir(times, { recursive: true })
  await io.writeTextFile(
    `${times}/${platform || 'tests'}${part ? `-${part}` : ''}.json`,
    JSON.stringify(
      timed(outcomes, { wall, planned, loading, loads, remembered, left }),
    ),
  )
}
if (rest) await io.writeTextFile(rest, JSON.stringify(unreached))
system.exit(outcomes.some((o) => !o.ok) ? 1 : 0)
