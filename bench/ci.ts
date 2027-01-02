/** Tells the tracker when a CI workflow is broken on main, so @yaks/heal sends
 * it to an agent like any other bug. Monitoring, not a gate.
 *
 * A red run is broken: a check or a test failed. What a test took fails
 * nothing (bin/test-budget.ts). Its report names what failed, read from the
 * run's log. Rerun each failure at successive main commits from the red run
 * back to its last pass (./first-red.ts). A previously confirmed failure
 * retains its owner unless a pass between runs proves a new break. If the
 * failure does not reproduce or the run machine is unavailable, the tracker
 * gets a lead based on changed files (`culprits`), not a session to wake.
 * Repeat failures add hits to the same bug; a new break gets its own bug.
 * For a reproduced break, the box's `commit{target}` row and `created.via`
 * supply `during{session, entity}`. Heal gives that session the bug first,
 * resuming it if needed, and starts a fixer only if it cannot take the work.
 *
 * What each failure was blamed on is kept between passes, with the newest red
 * run, since a red streak outlasts the runs GitHub lists at once when main
 * lands quickly.
 *
 * A red run on a commit that lacks the fix its bug was resolved with is the
 * failure that fix explains, so it is dropped rather than reopening the bug.
 *
 *   deno run -A bench/ci.ts [--tracker=<url>] [--box=<url>] [workflow ...]
 *
 * Cron runs it every minute through bin/ci-monitor. Each workflow's newest run
 * seen and what it is red with are kept in `~/.cache/yak/ci/monitor.json`. */

import { configPath, read } from '../packages/cli/config.ts'
import { reporter, revision } from '../packages/cli/report.ts'
import { member } from '../bin/test-changes.ts'
import { lanes } from '@yaks/fp'
import {
  type Failed,
  firstRed,
  onMachine,
  type Probe,
  probing,
  READS,
  red as test,
  runnable,
} from './first-red.ts'

/** How long one pass may search for the commits that broke main, within the
 * time bin/ci-monitor gives it. */
let SEARCH = 8 * 60_000

export let WORKFLOWS = ['gate', 'publish', 'native-update']

/** Keep file-based leads separate from confirmed breaks on the same commit. */
let attribution = ({ sha, ran }: Broke) =>
  `${ran ? 'since' : 'possibly since'} ${sha}`
let fault = (workflow: string, by: Broke) =>
  `ci failed: ${workflow} ${attribution(by)}`

export type Run = {
  databaseId: number
  conclusion: string
  displayTitle: string
  headSha: string
  url: string
}

/** Each workflow's newest run seen with a verdict, green or red. */
export type Seen = Record<string, number>

/** What broke a failure: the commit, the session that landed it and the
 * task it was for, when the box recorded them, the run it first failed in,
 * whether running it found the commit, and whether the newest run left the
 * failure out. */
export type Broke = {
  sha: string
  subject: string
  session?: string
  task?: string
  first?: string
  ran?: boolean
  missed?: boolean
}

/** Each failing test or check by name, and what broke it. */
export type Blamed = Record<string, Broke>

/** What a workflow is red with: its newest red run, what each failure since
 * main was last green was blamed on, and that green commit, when known. */
export type Red = { last: Run; blamed: Blamed; green?: string }

/** What the watcher keeps between passes: each workflow's newest run seen,
 * and what it is red with. */
export type State = { seen: Seen; red: Record<string, Red> }

/** Reports a red run, given the run that finished before it (a failure or a
 * success, when known), what the failures up to then were blamed on, and the
 * commit main was last green at, when known, and
 * answers what its own failures are blamed on. */
export type Report = (
  workflow: string,
  run: Run,
  before: Run | undefined,
  blamed: Blamed,
  green?: string,
) => Promise<Blamed>

/** Reports each red run since the latest success once, oldest first, so a
 * bug's hits count the red runs it failed in, never the passes that saw
 * them. `runs` answers a workflow's newest
 * finished runs. A listing whose newest verdict is older than the newest seen is
 * not main's present (GitHub answers so at times) and reports nothing. A
 * workflow whose runs or logs cannot be read this pass keeps its state, so
 * the next pass reads them again. */
export let watch = async (
  workflows: string[],
  state: State,
  runs: (workflow: string) => Promise<Run[]>,
  report: Report,
): Promise<State> => {
  let seen = { ...state.seen }, red = { ...state.red }
  for (let workflow of workflows) {
    try {
      let rows = (await runs(workflow)).toSorted((a, b) =>
        b.databaseId - a.databaseId
      )
      let since = seen[workflow] ?? 0
      // A cancelled or skipped run says nothing either way, and one waiting
      // behind a gate is cancelled before that gate ends, so only a verdict
      // moves what was seen: the older gate's is still to come.
      let said = rows.filter((r) =>
        ['success', 'failure'].includes(r.conclusion)
      )
      if (!said.length || said[0].databaseId < since) continue
      let green = rows.findIndex((r) => r.conclusion == 'success')
      let failures = rows.slice(0, green < 0 ? rows.length : green)
        .filter((r) => r.conclusion == 'failure')
      let fresh = failures.filter((r) => r.databaseId > since)
      let kept = red[workflow]
      let current = kept &&
        (green < 0 || kept.last.databaseId > rows[green].databaseId)
      let blamed = current ? kept.blamed : {}
      let passed = rows[green]?.headSha ?? (current ? kept.green : undefined)
      let before = (run: Run) =>
        said.find((r) => r.databaseId < run.databaseId) ??
          (current && kept.last.databaseId < run.databaseId
            ? kept.last
            : undefined)
      for (let run of fresh.reverse()) {
        blamed = await report(workflow, run, before(run), blamed, passed)
      }
      seen[workflow] = said[0].databaseId
      if (failures.length) {
        red[workflow] = {
          last: failures[0],
          blamed,
          ...passed ? { green: passed } : {},
        }
      } else delete red[workflow]
    } catch (e) {
      console.error(`${workflow} is read again next pass: ${e}`)
    }
  }
  return { seen, red }
}

let gh = async (...args: string[]) => {
  let { stdout, success } = await new Deno.Command('gh', {
    args,
    stdout: 'piped',
  }).output()
  if (!success) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed`)
  return new TextDecoder().decode(stdout)
}

export let recent = async (workflow: string): Promise<Run[]> =>
  JSON.parse(
    await gh(
      'run',
      'list',
      '--workflow',
      workflow,
      '--branch',
      'main',
      '--status',
      'completed',
      '--limit',
      '30',
      '--json',
      'databaseId,conclusion,displayTitle,headSha,url',
    ),
  )

// The rows a graph at `url` answers `q` with; none when it is out of reach.
// A row as a graph's query door answers it: components by name.
type Row = Record<string, Record<string, unknown> | undefined>
let asked = async (url: string, q: string): Promise<Row[]> => {
  try {
    let response = await fetch(`${url}/query?q=${encodeURIComponent(q)}`, {
      signal: AbortSignal.timeout(5_000),
    })
    return response.ok ? await response.json() : []
  } catch {
    return []
  }
}

/** The commit the bug of `fault` was resolved with, from the tracker at `url`;
 * none while the bug is open, resolved without a commit, or out of reach. */
export let resolvedFix = async (
  url: string,
  fault: string,
): Promise<string | undefined> => {
  let [bug] = await asked(url, `.bug.fault=${JSON.stringify(fault)} .resolved`)
  return (bug?.resolved?.fix as string | undefined) || undefined
}

/** Who landed `commit` and for what, from the box at `url`: its `commit` row's
 * task and the session it was created through. */
export let landed = async (
  url: string,
  commit: string,
): Promise<{ session?: string; task?: string }> => {
  let [row] = await asked(url, `.commit .entity.eid=${commit} ?created`)
  let session = row?.created?.via, task = row?.commit?.target
  return {
    ...session ? { session: String(session) } : {},
    ...task ? { task: String(task) } : {},
  }
}

/** Whether `commit` contains `fix`; a commit Git cannot place counts as
 * containing it, so its failure is still reported. */
export let contains = async (commit: string, fix: string): Promise<boolean> => {
  let { code } = await new Deno.Command('git', {
    args: ['merge-base', '--is-ancestor', fix, commit],
    stdout: 'null',
    stderr: 'null',
  }).output()
  return code != 1
}

/** Whether `commit` has `file`. */
let holds = async (commit: string, file: string): Promise<boolean> => {
  let { success } = await new Deno.Command('git', {
    args: ['cat-file', '-e', `${commit}:${file}`],
    stdout: 'null',
    stderr: 'null',
  }).output()
  return success
}

/** A failure its fault's resolution explains: its commit predates the fix.
 * Each fault's fix is read once per pass. */
export let predates = (
  fixOf: (fault: string) => Promise<string | undefined>,
  has: (commit: string, fix: string) => Promise<boolean>,
) => {
  let fixes = new Map<string, Promise<string | undefined>>()
  return async (fault: string, run: Run): Promise<boolean> => {
    if (!fixes.has(fault)) fixes.set(fault, fixOf(fault))
    let fix = await fixes.get(fault)
    return !!fix && !(await has(run.headSha, fix))
  }
}

/** A run's job as GitHub's REST API lists it: its id, how it and each of its
 * steps concluded. */
export type Job = {
  id: number
  conclusion: string | null
  steps?: { name: string; conclusion: string | null }[]
}

// A line of a job's log: a timestamp, then what a step printed.
let LINE = /^\uFEFF?\d{4}-\S+Z ?(.*?)\r?$/
// deno-lint-ignore no-control-regex -- ESC starts the reporter's color codes
let ANSI = /\x1b\[[0-9;]*m/g
// What ends the last error of the runner's list: its next heading, or its
// closing line.
let END = /^(?:ERRORS|FAILURES|(?:ok|FAILED) \|.*)$/
// The most of one error a report carries.
let ERROR = 4_000

/// failing('2026-11-06T10:58:20Z a test => ./w/a_test.ts:4:1\n2026-11-06T10:58:21Z a test => ./w/a_test.ts:4:1', ['tests'])
///   -> [{ name: 'a test', file: 'w/a_test.ts' }]
/// failing('2026-11-06T10:58:20Z FAILED | 8 passed | 2 failed: check:fmt, check:lint (3.1s)', ['check'])
///   -> [{ name: 'check:fmt' }, { name: 'check:lint' }]
/// failing('2026-11-06T10:58:20Z check:types: a.ts(1,2): error TS1: no\n2026-11-06T10:58:20Z FAILED | 8 passed | 1 failed: check:types (3.1s)', ['check'])
///   -> [{ name: 'check:types', error: 'a.ts(1,2): error TS1: no' }]
/// failing('2026-11-06T10:58:20Z FAILED | 0 passed | 1 failed: a (w/a_test.ts) | 0 over budget (2.0s)', ['tests'])
///   -> [{ name: 'tests' }]
/// failing('2026-11-06T10:58:20Z a => ./w/a_test.ts\n2026-11-06T10:58:20Z Error: no\n2026-11-06T10:58:20Z FAILURES\n2026-11-06T10:58:20Z a => ./w/a_test.ts', ['tests'])
///   -> [{ name: 'a', file: 'w/a_test.ts', error: 'Error: no' }]
/// failing('', ['build']) -> [{ name: 'build' }]
/// failing('', []) -> []
/// failing('2026-11-06T10:58:20Z test deno: timed out after 31s on loading w/a_test.ts\n2026-11-06T10:58:20Z ERRORS\n2026-11-06T10:58:20Z loading w/a_test.ts => ./w/a_test.ts', ['tests'])
///   -> [{ name: 'loading w/a_test.ts', file: 'w/a_test.ts' }]
/** What failed in a job, from its log and the names of its failed steps: each
 * test the runner's errors name (a runtime ended for hanging names the test it
 * hung on, and each that failed before it: bin/test.ts `named`) with the
 * error printed under it, each check the checks' closing line names with the end
 * of what it said (bin/check.ts `led`), where its errors are, else each step that
 * failed. */
export let failing = (log: string, steps: string[]): Failed[] => {
  let tests = new Map<string, Failed>()
  let errors = new Map<string, string[]>()
  let under: string[] | undefined
  let checking = new Map<string, string[]>()
  for (let line of log.split('\n')) {
    let said = line.match(LINE)?.[1].replace(ANSI, '')
    if (said == undefined) continue
    let led = said.match(/^(check:[\w:-]+): (.*)$/)
    if (led) {
      let lines = checking.get(led[1])
      if (lines) lines.push(led[2])
      else checking.set(led[1], [led[2]])
      continue
    }
    let named = test(said)
    // The runner names a failure again after its error; the first is kept.
    if (named) {
      under = errors.has(said) ? undefined : []
      if (under) errors.set(said, under)
    } else if (END.test(said)) under = undefined
    else under?.push(said)
    // The checks' closing line ends at the names; the tests' goes on.
    let checks = said.match(
      /^FAILED \| \d+ passed \| \d+ failed: ([^|]+) \(\S+\)$/,
    )
    if (named) tests.set(said, named)
    else if (checks) {
      for (let name of checks[1].split(', ')) {
        let error = checking.get(name)?.join('\n').trim().slice(-ERROR)
        tests.set(name, error ? { name, error } : { name })
      }
    }
  }
  if (!tests.size) return steps.map((name) => ({ name }))
  return [...tests].map(([said, f]) => {
    let error = errors.get(said)?.join('\n').trim().slice(0, ERROR)
    return error ? { ...f, error } : f
  })
}

/** A commit on main and the paths it changed. */
export type Change = { sha: string; subject: string; paths: string[] }

/// changed('\0aaa\tFirst\n\nx/a.ts\nx/b.ts\n\0bbb\tSecond\n\ny/c.ts\n')
///   -> [{ sha: 'aaa', subject: 'First', paths: ['x/a.ts', 'x/b.ts'] }, { sha: 'bbb', subject: 'Second', paths: ['y/c.ts'] }]
/** Commits from `git log --format=%x00%H%x09%s --name-only`, newest first. */
export let changed = (log: string): Change[] =>
  log.split('\0').filter((c) => c.trim()).map((c) => {
    let [head, ...paths] = c.split('\n').filter(Boolean)
    let [sha, ...subject] = head.split('\t')
    return { sha, subject: subject.join('\t'), paths }
  })

let dir = (path: string) => path.replace(/\/?[^/]*$/, '')

/// let a = { sha: 'a', subject: '', paths: ['w/x.ts'] }, b = { sha: 'b', subject: '', paths: ['p/y.ts'] }
/// let both = { sha: 'c', subject: '', paths: ['w/y.ts', 'p/z.ts'] }
/// culprits([b, a], [{ name: 't', file: 'w/x_test.ts' }]).get('t')?.sha -> 'a'
/// culprits([b, a], [{ name: 'check:fmt' }]).get('check:fmt')?.sha -> 'b'
/// [...culprits([b, both, a], [{ name: 't', file: 'w/t_test.ts' }, { name: 'u', file: 'p/u_test.ts' }]).values()].map((c) => c.sha) -> ['c', 'c']
/// let two = culprits([b, a], [{ name: 't', file: 'w/t_test.ts' }, { name: 'u', file: 'p/u_test.ts' }])
/// [two.get('t')?.sha, two.get('u')?.sha] -> ['a', 'b']
/// let near = { sha: 'd', subject: '', paths: ['w/y.ts'] }
/// culprits([near, a], [{ name: 't', file: 'w/t_test.ts', imports: ['w/x.ts'] }]).get('t')?.sha -> 'a'
/// culprits([], [{ name: 't' }]).size -> 0
/** The suspected commit for each of `failed`, among `changes` newest first. A
 * commit reaches a failing test where it changed the test or a file the test
 * imports; where no commit did (a stylesheet, a fixture), where the test lives
 * (its package, by `owner`). The commit that reaches the most failing tests
 * broke those, the newer winning a tie; the rest are blamed the same way, so
 * two breakages in one run are two commits. A failure no commit reaches is the
 * newest's. One commit breaking several tests is likelier than several each
 * breaking one, and a newer commit beside code another one broke does not take
 * the blame for it. */
export let culprits = (
  changes: Change[],
  failed: Failed[],
  owner: (path: string) => string | undefined = dir,
): Map<string, Change> => {
  let area = (f: Failed) => f.file && (owner(f.file) ?? dir(f.file))
  let near = (c: Change, f: Failed) => {
    let a = area(f)
    return !!a && c.paths.some((p) => p == a || p.startsWith(`${a}/`))
  }
  let imported = (c: Change, f: Failed) =>
    c.paths.some((p) => p == f.file || f.imports?.includes(p))
  let narrow = new Set(
    failed.filter((f) => changes.some((c) => imported(c, f))),
  )
  let touches = (c: Change, f: Failed) =>
    narrow.has(f) ? imported(c, f) : near(c, f)
  let blamed = new Map<string, Change>()
  let left = failed
  while (left.length && changes.length) {
    let reach = changes.map((c) => left.filter((f) => touches(c, f)))
    let most = reach.reduce((m, r, i) => r.length > reach[m].length ? i : m, 0)
    let them = reach[most].length ? reach[most] : left
    for (let f of them) blamed.set(f.name, changes[most])
    left = left.filter((f) => !them.includes(f))
  }
  return blamed
}

let MOST = 5

/// said('gate', { url: 'u' } as Run, { sha: 'abcdef0123', subject: 'Land it' }, [{ name: 't', file: 'a_test.ts' }])
///   -> 'gate failed on main: t (a_test.ts); possibly since abcdef012 (Land it) u'
/// said('gate', { url: 'u2' } as Run, { sha: 'abcdef0123', subject: 'Land it', first: 'u1' }, [{ name: 't' }])
///   -> 'gate failed on main: t; possibly since abcdef012 (Land it) u2; it first failed in u1'
/** A red run's report: what failed, the commit blamed or suspected, the run it first
 * failed in when that was an earlier one, and whether running it at the commit
 * before showed it passing. */
export let said = (
  workflow: string,
  run: Run,
  broke: Broke,
  failed: Failed[],
) => {
  let names = failed.slice(0, MOST)
    .map((f) => f.file ? `${f.name} (${f.file})` : f.name)
  let more = failed.length - names.length
  let what = names.length
    ? `${names.join('; ')}${more ? `; and ${more} more` : ''}`
    : 'see its log'
  let first = broke.first && broke.first != run.url
    ? `; it first failed in ${broke.first}`
    : ''
  let ran = broke.ran ? '; it passes on the commit before' : ''
  return `${workflow} failed on main: ${what}; ${
    broke.ran ? 'since' : 'possibly since'
  } ${broke.sha.slice(0, 9)} (${broke.subject}) ${run.url}${first}${ran}`
}

/// why([{ name: 't', error: 'Error: no' }, { name: 'u' }]) -> 't\nError: no'
/// why([{ name: 'u' }]) -> undefined
/** The errors of the failures a report names, each under its test. */
export let why = (failed: Failed[]): string | undefined =>
  failed.slice(0, MOST).flatMap((f) => f.error ? [`${f.name}\n${f.error}`] : [])
    .join('\n\n') || undefined

/// stopped(['success', 'cancelled', 'skipped']) -> true
/// stopped(['success', 'failure', 'cancelled']) -> false
/// stopped(['success']) -> false
/** Whether a run's steps, by conclusion, say it was stopped: one was
 * cancelled and none failed. */
export let stopped = (steps: string[]): boolean =>
  steps.includes('cancelled') && !steps.includes('failure')

/** What reporting a red run reads, and where it sends the report. */
export type Doors = {
  /** a run's jobs and how each step of them concluded */
  jobs: (run: Run) => Promise<Job[]>
  /** the whole log of a job */
  log: (job: Job) => Promise<string>
  /** Main's first-parent commits after `from` up to `to`, newest first. */
  history: (from: string | undefined, to: string) => Promise<string>
  /** Runs failures at a commit, compared with `base` as the gate was. */
  probe?: (base: string) => Probe
  /** the files a test file imports, as paths from the repository's root */
  imports: (file: string) => Promise<string[]>
  /** who landed a commit and for what */
  landed: (commit: string) => Promise<{ session?: string; task?: string }>
  /** the commit the bug of a fault was resolved with */
  fixOf: (fault: string) => Promise<string | undefined>
  /** whether a commit contains another */
  has: (commit: string, fix: string) => Promise<boolean>
  send: (error: Error, context: Record<string, unknown>) => Promise<void>
}

/** A pass's `report` for `watch`. Each run's jobs, and the log of each that
 * failed, are read once. When no step of them failed, report the workflow
 * failure without attributing a cause to a commit, unless the run was stopped
 * rather than failed (a cancelled step, which GitHub concludes as failure):
 * nothing failed, so nothing is reported. A log that cannot be read is not one
 * without details: the report throws, and `watch` reads it again next pass. A
 * failure on a commit that predates its fix is already explained by that
 * fix. */
export let reporting = (doors: Doors) => {
  type Read = { failed: Failed[]; cancelled: boolean }
  let runs = new Map<number, Promise<Read>>()
  let concluded = (job: Job, how: string) =>
    (job.steps ?? []).filter((s) => s.conclusion == how).map((s) => s.name)
  let look = async (run: Run): Promise<Read> => {
    let jobs = await doors.jobs(run)
    let red = jobs.filter((j) => concluded(j, 'failure').length)
    let failed = await Promise.all(
      red.map(async (j) =>
        failing(await doors.log(j), concluded(j, 'failure'))
      ),
    )
    return {
      failed: failed.flat(),
      cancelled: stopped(
        jobs.flatMap((j) => (j.steps ?? []).map((s) => s.conclusion ?? '')),
      ),
    }
  }
  let reading = (run: Run) => {
    if (!runs.has(run.databaseId)) {
      runs.set(
        run.databaseId,
        look(run).catch((e) => {
          runs.delete(run.databaseId)
          throw e
        }),
      )
    }
    return runs.get(run.databaseId)!
  }
  // What each failing test file imports, read once; a door that fails reads
  // none, and its test is blamed by where it lives.
  let reads = new Map<string, Promise<string[] | undefined>>()
  let imports = (file: string) => {
    if (!reads.has(file)) {
      reads.set(file, doors.imports(file).catch(() => undefined))
    }
    return reads.get(file)!
  }
  // The commit that first turned each of `now` red, where running it says.
  let turned = async (
    run: Run,
    before: Run | undefined,
    green: string | undefined,
    now: Failed[],
    known: Blamed,
  ) => {
    let from = green ?? before?.headSha, able = now.filter(runnable)
    if (!doors.probe || !from || !able.length) return new Map<string, Change>()
    let changes = changed(await doors.history(from, run.headSha))
    let line = [from, ...changes.map((c) => c.sha).reverse()]
    // A failure confirmed in the previous run already has an owner. Rerun
    // only the intervening landings to see whether a pass changed that owner.
    let ongoing = (f: Failed) => known[f.name]?.ran && !known[f.name].missed
    let fresh = able.filter((f) => !ongoing(f))
    let probe = doors.probe(from)
    let last = Math.max(0, line.indexOf(before?.headSha ?? from))
    let first = await firstRed(line.slice(last), able.filter(ongoing), probe)
    for (let [name, sha] of await firstRed(line, fresh, probe)) {
      first.set(name, sha)
    }
    return new Map(
      [...first].map(([name, sha]) =>
        [name, changes.find((c) => c.sha == sha)!] as const
      ),
    )
  }
  // What broke each of `now`, each commit's lander read once. One blamed
  // before keeps that blame unless running it finds another commit.
  let blame = async (
    run: Run,
    before: Run | undefined,
    green: string | undefined,
    now: Failed[],
    known: Blamed,
  ) => {
    let ran = await turned(run, before, green, now, known).catch((e) => {
      console.error(`what broke ${run.url} is told by its files: ${e}`)
      return new Map<string, Change>()
    })
    let changes = await doors.history(before?.headSha, run.headSha)
      .then(changed, () => [])
    let owed = now.filter((f) => !ran.has(f.name) && !known[f.name])
    await lanes(READS)([...new Set(owed.flatMap((f) => f.file ?? []))], imports)
    let read = await Promise.all(
      owed.map(async (f) => {
        let them = f.file ? await imports(f.file) : undefined
        return them ? { ...f, imports: them } : f
      }),
    )
    let by = culprits(changes, read, member)
    let own = { sha: run.headSha, subject: run.displayTitle }
    let broke = new Map<string, Promise<Broke>>()
    let of = async (
      { sha, subject }: { sha: string; subject: string },
      confirmed: boolean,
    ) => ({
      sha,
      subject,
      first: run.url,
      ...confirmed
        ? { ran: true, ...await doors.landed(sha).catch(() => ({})) }
        : {},
    })
    let blamed: Blamed = {}
    for (let f of now) {
      let found = ran.get(f.name), old = known[f.name]
      if (old && (!found || (old.ran && found.sha == old.sha))) {
        let { missed: _, ...kept } = old
        blamed[f.name] = kept
        continue
      }
      let c = found ?? by.get(f.name) ?? own
      let key = attribution({ ...c, ran: !!found })
      if (!broke.has(key)) broke.set(key, of(c, !!found))
      blamed[f.name] = await broke.get(key)!
    }
    return blamed
  }
  let fixed = predates(doors.fixOf, doors.has)
  return async (
    workflow: string,
    run: Run,
    before: Run | undefined,
    blamed: Blamed,
    green?: string,
  ): Promise<Blamed> => {
    let { failed: all, cancelled } = await reading(run)
    let next = { ...blamed }
    // Older monitors recorded every missing log under the same empty name.
    delete next['']
    if (!all.length) {
      if (cancelled) return next
      await doors.send(
        new Error(
          `${workflow} failed on main without failure details ${run.url}`,
        ),
        {
          fault: `ci failed: ${workflow} without failure details`,
          commit: run.headSha,
          during: { kind: 'ci' },
          tags: { job: 'ci', workflow },
        },
      )
      return next
    }
    Object.assign(next, await blame(run, before, green, all, next))
    let here = new Set(all.map((f) => f.name))
    for (let name in next) {
      if (!here.has(name)) next[name] = { ...next[name], missed: true }
    }
    let groups = Map.groupBy(all, (f) => fault(workflow, next[f.name]))
    for (let [key, them] of groups) {
      if (await fixed(key, run)) continue
      let by = next[them[0].name], cause = why(them)
      await doors.send(
        new Error(said(workflow, run, by, them), cause ? { cause } : undefined),
        {
          fault: key,
          // The code that failed is the run's, not this checkout's.
          commit: run.headSha,
          during: {
            kind: 'ci',
            ...by.ran && by.session ? { session: by.session } : {},
            ...by.ran && by.task ? { entity: by.task } : {},
          },
          tags: { job: 'ci', workflow, since: by.sha },
        },
      )
    }
    return next
  }
}

let output = async (command: string, args: string[]) => {
  let { stdout, stderr, success } = await new Deno.Command(command, {
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  let text = new TextDecoder()
  if (!success) {
    throw new Error(
      `${command} ${args.join(' ')} failed: ${text.decode(stderr).trim()}`,
    )
  }
  return text.decode(stdout)
}

/// stored({ seen: { gate: 9 }, red: {} }) -> { seen: { gate: 9 }, red: {} }
/// stored({ gate: 9, publish: 7 }) -> { seen: { gate: 9, publish: 7 }, red: {} }
/// stored({ seen: { gate: 9 }, held: {} }) -> { seen: { gate: 9 }, red: {} }
/// stored(null) -> { seen: {}, red: {} }
/** The watcher's state as kept, or as it was kept before it held streaks:
 * the runs seen alone, or beside the runs it held for a test's time. */
export let stored = (kept: unknown): State => {
  let o = kept && typeof kept == 'object' ? kept as Record<string, unknown> : {}
  return {
    seen: ('seen' in o ? o.seen : o) as Seen,
    red: ('red' in o ? o.red : {}) as State['red'],
  }
}

if (import.meta.main) {
  let file = `${Deno.env.get('HOME') ?? '/tmp'}/.cache/yak/ci/monitor.json`
  let state = stored(
    await Deno.readTextFile(file).then((t) => JSON.parse(t)).catch(() => null),
  )
  let path = configPath()
  let config = path ? read(path) : {}
  let send = reporter(config, undefined, revision(), { command: 'ci' })
  let named = Deno.args.filter((a) => !a.startsWith('--'))
  let flag = (name: string) =>
    Deno.args.find((a) => a.startsWith(`--${name}=`))
      ?.slice(`--${name}=`.length)
  let tracker = flag('tracker') ?? 'http://127.0.0.1:5175'
  let box = flag('box') ?? `http://127.0.0.1:${config.port ?? 5173}`
  let until = Date.now() + SEARCH
  let report = reporting({
    probe: (base) => probing(onMachine(base, until), holds),
    // From the API, never `gh run view --log-failed`, which drops the rest of
    // a step from a very long line on (102 KB, a page a test compared), and
    // with it the closing report that names what failed.
    jobs: async (run) =>
      JSON.parse(
        await output('gh', [
          'api',
          `repos/{owner}/{repo}/actions/runs/${run.databaseId}/jobs?per_page=100`,
        ]),
      ).jobs,
    log: (job) =>
      output('gh', ['api', `repos/{owner}/{repo}/actions/jobs/${job.id}/logs`]),
    imports: async (file) => {
      let root = `${Deno.cwd()}/`
      let { modules } = JSON.parse(
        await output('deno', ['info', '--json', file]),
      ) as { modules: { specifier: string }[] }
      return modules.flatMap(({ specifier }) => {
        let path = specifier.startsWith('file://')
          ? decodeURIComponent(new URL(specifier).pathname)
          : ''
        return path.startsWith(root) ? [path.slice(root.length)] : []
      })
    },
    history: (from, to) =>
      output('git', [
        'log',
        '--first-parent',
        '--format=%x00%H%x09%s',
        '--name-only',
        ...from ? [`${from}..${to}`] : ['-1', to],
      ]),
    landed: (commit) => landed(box, commit),
    fixOf: (fault) => resolvedFix(tracker, fault),
    has: contains,
    send: (error, context) => send(error, context),
  })
  let next = await watch(
    named.length ? named : WORKFLOWS,
    state,
    recent,
    report,
  )
  await send.close()
  await Deno.mkdir(file.replace(/\/[^/]+$/, ''), { recursive: true })
  await Deno.writeTextFile(file, JSON.stringify(next, null, 2) + '\n')
}
