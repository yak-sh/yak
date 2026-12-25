/** Runs the box's bench suites on their own and tells the tracker when the
 * code got slower, so @yaks/heal sends it to an agent like any other bug. It is
 * monitoring, not a gate: nothing waits on it and nothing is refused.
 *
 * A "got slower" bug means the code got slower. Each suite's check measures
 * the code its baseline was banked at beside the code now, at the same moment
 * (bench/paired.ts), and reports the benches that comparison finds slower.
 * The baseline's figures and slack play no part: they are another day's, on a
 * box loaded differently.
 *
 * Checks run on the clone's run machine (bench/away.ts), so the box's own work
 * does not stop them; one that has to run on the box waits for it to be calm.
 *
 * A check that can tell nothing reports nothing: a busy lock, a measurement
 * past its time cap, older code that cannot run today's bench. A suite that
 * fails is checked again at once and reported only when it fails again on a
 * machine that is not loaded, so a bug says the bench is broken, not that the
 * machine was busy; one that fails on a loaded one stays owed. Each suite
 * reports under one fault, so a suite that stays slow adds hits to its
 * open bug, and one that turns slow again after its bug was resolved reopens
 * it.
 *
 * The box runs this from cron: every suite once a day, and `--hourly` every 30
 * minutes for user-facing waits, from a queue that carries what one tick could
 * not measure to the next.
 *
 *   deno run -A bench/monitor.ts [suite ...] [--hourly] */
import { busy, loaded, type Regression, type Run } from '@yaks/benchmark'
import { library } from '../bin/sqlite.ts'
import { answer, away, placed } from './away.ts'
import { diagnostic } from './diagnostic.ts'
import { drain, enqueue, type Queue } from './queue.ts'
import { configPath, read } from '../packages/cli/config.ts'
import { reporter, revision } from '../packages/cli/report.ts'
import type { Judgement } from './paired.ts'

/** Every suite this box measures itself; the CI suites are timed where they
 * run, and yaks.app's own deploys by the deploy catch-up (@yaks/admin). */
export let SUITES = [
  'person-commands',
  'hook-waits',
  'operation-commands',
  'operation-records',
  'operation-sessions',
  'operation-boundaries',
  'web-client',
  'client-frame',
  'client-rules',
  'session-status',
  'graph-activity',
  'relay-admission',
  'harness-startup',
  'harness-steps',
  'harness-streaming',
  'harness-worker',
  'harness-window',
  'harness-switch',
  'throughput',
]

/** User-facing waits are checked every half hour, independent of slow throughput. */
export let HOURLY = [
  'person-commands',
  'hook-waits',
  'operation-commands',
  'operation-records',
  'operation-sessions',
  'operation-boundaries',
]

/** One suite's check: a run, judged; a failure; or a check that could tell
 * nothing: the benchmark lock was busy (`deferred`), its machine was loaded
 * (`loaded`), or the comparison could not be made (`inconclusive`). */
export type Outcome =
  | { verdict: 'passed' | 'measured'; run: Run }
  | {
    verdict: 'regressed'
    run: Run
    /** The commit the current code was measured beside. */
    reference?: string
    references?: Record<string, string>
    evidence: string[]
  }
  | { verdict: 'failed'; error: string }
  | { verdict: 'deferred' | 'loaded' | 'inconclusive' }
export type Monitor = {
  check: (suite: string) => Promise<Outcome>
  /** `began` is when the reported check started. It measured the code of that
   * moment, so a fix that went live while it ran is not in what it found. */
  report: (
    error: Error,
    suite: string,
    kind: 'regressed' | 'failed',
    began: string,
  ) => Promise<void>
  /** Commits after `from` up to the checkout's head, one line each. */
  since: (from: string) => Promise<string[]>
  /** Whether other work has the machine that ran the last check too busy for
   * its failure to mean anything. */
  loaded: () => Promise<boolean>
}

let numbers = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
let figure = (n: number, unit: string) => `${numbers.format(n)} ${unit}`

/** The letter a regression sends: its first line is the bug's title, the
 * rest what a fixer reads first. */
export let regressed = (
  suite: string,
  outcome: Extract<Outcome, { verdict: 'regressed' }>,
  commits: string[],
): string => {
  let { run } = outcome
  let references = [
    ...new Set(
      run.regressions.map((r) => r.reference ?? outcome.reference)
        .filter((reference): reference is string => !!reference),
    ),
  ]
  let reference = references.map((value) => value.slice(0, 9)).join(', ')
  let describe = (r: Regression) =>
    `${r.name} ${figure(r.current, r.unit)}, ${
      figure(r.baseline, r.unit)
    } for the code before it${
      r.reference ? ` at ${r.reference.slice(0, 9)}` : ''
    }${
      r.change == null
        ? ''
        : ` (${Math.round(r.change * 100)}% more in the median round)`
    }`
  return [
    `${suite} got slower: ${describe(run.regressions[0])}`,
    ...run.regressions.slice(1).map((r) => `also ${describe(r)}`),
    `measured side by side at ${
      run.commit?.slice(0, 9)
    } and ${reference} on ${run.at}, over ${run.rounds} rounds`,
    references.length > 1
      ? 'commits since each benchmark reference:'
      : `commits since ${reference}:`,
    ...commits.length ? commits : ['(none)'],
    ...outcome.evidence,
    `re-run: deno run -A bench/paired.ts ${suite} <evidence.json>`,
  ].join('\n')
}

/** Check each suite and report a slowdown or a suite that fails twice running
 * on a box that is not loaded.
 * A check that could tell nothing reports nothing; it is owed to a later tick. */
export let watch = async (
  suites: string[],
  m: Monitor,
): Promise<Record<string, Outcome['verdict']>> => {
  let out: Record<string, Outcome['verdict']> = {}
  for (let suite of suites) {
    let began = ''
    let safe = async (): Promise<Outcome> => {
      began = new Date().toISOString()
      try {
        return await m.check(suite)
      } catch (error) {
        return {
          verdict: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    let outcome = await safe()
    if (outcome.verdict == 'failed') outcome = await safe()
    if (outcome.verdict == 'failed' && await m.loaded()) {
      outcome = { verdict: 'loaded' }
    }
    out[suite] = outcome.verdict
    if (outcome.verdict == 'failed') {
      await m.report(
        new Error(`${suite} could not be measured: ${outcome.error}`),
        suite,
        'failed',
        began,
      )
    } else if (outcome.verdict == 'regressed') {
      let references = [
        ...new Set(
          outcome.run.regressions
            .map((regression) => regression.reference ?? outcome.reference)
            .filter((reference): reference is string => !!reference),
        ),
      ]
      let histories = await Promise.all(references.map(async (reference) => {
        let commits = await m.since(reference)
        return references.length > 1
          ? [`since ${reference.slice(0, 9)}:`, ...commits]
          : commits
      }))
      await m.report(
        new Error(regressed(suite, outcome, histories.flat())),
        suite,
        'regressed',
        began,
      )
    }
  }
  return out
}

/** The regressions a comparison found, as a judged run of the current code. */
export let judged = (evidence: Judgement): Run => ({
  ...evidence.current!,
  verdict: 'regressed',
  regressions: evidence.comparisons.filter((b) =>
    evidence.slower.includes(b.name)
  ).map((b) => ({
    name: `${b.name} (CPU)`,
    unit: b.unit,
    baseline: b.reference,
    reference: b.referenceCommit ?? evidence.references?.[b.name] ??
      evidence.reference,
    limit: b.reference,
    current: b.now,
    change: b.ratio - 1,
  })),
})

// Each slower bench's rounds, since the evidence file stays on the machine
// that measured it: whether every round was slower, or a few, or the
// reference drifted, is what tells a step in the code from noise.
let rounds = (evidence: Judgement): string[] =>
  evidence.comparisons.filter((b) => evidence.slower.includes(b.name)).map(
    (b) =>
      `rounds of ${b.name}, ${b.unit} CPU, reference/current/reference: ${
        b.current.map((now, i) =>
          [b.before[i], now, b.after[i]].map((n) => n.toFixed(2)).join('/')
        ).join(' ')
      }`,
  )

/** Only a completed comparison can report a slowdown. */
export let assessed = (evidence: Judgement, path: string): Outcome => {
  if (evidence.verdict == 'failed') {
    return { verdict: 'failed', error: `${evidence.error}\nevidence: ${path}` }
  }
  if (evidence.complete !== true || evidence.error) {
    return { verdict: 'inconclusive' }
  }
  if (evidence.verdict == 'same') {
    return {
      verdict: 'passed',
      run: { ...evidence.current!, verdict: 'passed' },
    }
  }
  if (evidence.verdict != 'slower') return { verdict: 'inconclusive' }
  return {
    verdict: 'regressed',
    run: judged(evidence),
    reference: evidence.reference,
    references: evidence.references,
    evidence: [`evidence: ${path}`, ...rounds(evidence)],
  }
}

let root = new URL('../', import.meta.url).pathname
let git = async (...args: string[]) => {
  let { stdout, success } = await new Deno.Command('git', {
    args,
    cwd: root,
    stdout: 'piped',
    stderr: 'null',
  }).output()
  return success ? new TextDecoder().decode(stdout).trim() : ''
}
let home = Deno.env.get('HOME') ?? '/tmp'
let CACHE = `${home}/.cache/yak/bench`
/** A half-hour tick admits work for 25 minutes; what it could not reach is
 * owed to the next. */
export let WINDOW = 25 * 60_000

/** Command prefix at the process seam: a busy box-wide lock exits 75 at once,
 * leaving the check owed, and a measurement over its cap is killed. A
 * comparison runs its suite dozens of times, so a user-facing one has an hour.
 * The flock parent keeps the descriptor; detached collectors cannot inherit
 * it. */
export let measurement = (suite: string): string[] => [
  'flock',
  '--close',
  '--nonblock',
  '--conflict-exit-code=75',
  '/tmp/yaks-throughput-bench.lock',
  'timeout',
  '--kill-after=10',
  HOURLY.includes(suite) ? '3600' : '10800',
]

/** One step of a check under the benchmark lock and its time cap: what it
 * printed to stderr, or why it said nothing. */
let measured = async (suite: string, args: string[]) => {
  let prefix = measurement(suite)
  let child = await new Deno.Command(prefix[0], {
    args: [...prefix.slice(1), Deno.execPath(), 'run', '-A', ...args],
    cwd: root,
    stdout: 'inherit',
    stderr: 'piped',
  }).output()
  await Deno.stderr.write(child.stderr)
  // Never spread the output: its stdout getter throws when stdout is not piped.
  return {
    code: child.code,
    said: new TextDecoder().decode(child.stderr),
    // A busy lock leaves the check owed; a run past its cap tells nothing.
    unjudged: child.code == 75
      ? 'deferred' as const
      : child.code == 124 || child.code == 137
      ? 'inconclusive' as const
      : undefined,
  }
}

/** Judge a suite by measuring the code beside the code before it. */
let check = async (suite: string): Promise<Outcome> => {
  let path = `${CACHE}/${suite}.${Deno.pid}.paired.json`
  await Deno.mkdir(CACHE, { recursive: true })
  await Deno.remove(path).catch(() => {})
  let paired = await measured(suite, ['bench/paired.ts', suite, path])
  if (paired.unjudged) return { verdict: paired.unjudged }
  let evidence: Judgement
  try {
    evidence = JSON.parse(await Deno.readTextFile(path))
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error
    return { verdict: 'failed', error: diagnostic(paired.said, paired.code) }
  }
  let outcome = assessed(evidence, path)
  if (outcome.verdict == 'passed' || outcome.verdict == 'inconclusive') {
    await Deno.remove(path)
  }
  return outcome
}

// Sampled while the monitor sleeps, past its own start-up.
let crowded = async () => loaded({ busy: await busy(2000) ?? null })

let print = async (bytes: Uint8Array) => {
  while (bytes.length) bytes = bytes.subarray(await Deno.stdout.write(bytes))
}

/** A suite's check on the run machine, naming it beside what stayed there. */
let remote = async (suite: string): Promise<Outcome | undefined> => {
  let { elsewhere, git: bytes, machine } = await import('../bin/elsewhere.ts')
  let { CHECKED } = await import('../bin/check-work.ts')
  let address = await machine()
  if (!address) return
  let found = await away(
    suite,
    (argv, write) =>
      elsewhere(argv, {
        ...CHECKED,
        named: () => Promise.resolve(address),
        run: (args, env) => bytes(['-C', root, ...args], env),
        from: () => git('rev-parse', 'HEAD'),
        // The commit as it landed, which is what a report names.
        diff: () => Promise.resolve(new Uint8Array()),
        write,
      }),
    print,
  )
  if (found?.verdict == 'failed') {
    return { ...found, error: `${found.error}\non ${address}` }
  }
  if (found?.verdict == 'regressed') {
    return {
      ...found,
      evidence: found.evidence.map((line) =>
        line.startsWith('evidence: ') ? `${line} on ${address}` : line
      ),
    }
  }
  return found
}

if (import.meta.main) {
  // The one SQLite every machine measures on.
  Deno.env.set('DENO_SQLITE_PATH', await library())
  // `--check=SUITE` is this monitor on the run machine: one check, answered.
  let asked = Deno.args.find((a) => a.startsWith('--check='))?.slice(8)
  if (asked) {
    await Deno.mkdir(CACHE, { recursive: true })
    let found: Outcome = await check(asked).catch((error) => ({
      verdict: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }))
    if (found.verdict == 'failed' && await crowded()) {
      found = { verdict: 'loaded' }
    }
    console.log(answer(found))
    Deno.exit(0)
  }
  let started = Date.now()
  let hourly = Deno.args.includes('--hourly')
  let named = Deno.args.filter((a) => !a.startsWith('--'))
  let suites = named.length ? named : hourly ? HOURLY : SUITES
  let path = configPath()
  let send = reporter(path ? read(path) : {}, undefined, revision(), {
    command: 'bench',
  })
  let monitor: Monitor = {
    ...placed({ away: remote, here: check, loaded: crowded }),
    report: (error, suite, kind, began) =>
      send(error, {
        windowStart: began,
        fault: `bench ${kind}: ${suite}`,
        during: { kind: 'bench' },
        tags: { job: 'bench', suite },
      }),
    since: async (from) => {
      let lines = (await git('log', '--format=%h %s', `${from}..HEAD`))
        .split('\n').filter(Boolean)
      return lines.length > 40
        ? [...lines.slice(0, 40), `… ${lines.length - 40} more`]
        : lines
    },
  }
  let verdicts: Record<string, Outcome['verdict']> = {}
  if (hourly) {
    let queuePath = `${CACHE}/hourly-queue.json`
    let queue: Queue = { jobs: [], screened: {} }
    try {
      queue = JSON.parse(await Deno.readTextFile(queuePath))
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error
    }
    enqueue(queue, suites, Date.now())
    await drain(queue, {
      now: Date.now,
      deadline: started + WINDOW,
      save: async () => {
        let temporary = queuePath + '.' + Deno.pid + '.tmp'
        await Deno.mkdir(CACHE, { recursive: true })
        await Deno.writeTextFile(
          temporary,
          JSON.stringify(queue, null, 2) + '\n',
        )
        await Deno.rename(temporary, queuePath)
      },
      check: async (job) => {
        let found = await watch([job.suite], monitor)
        Object.assign(verdicts, found)
        return found[job.suite]
      },
    })
    console.log(
      `hourly queue: ${queue.jobs.length} pending; unfinished work carries to the next tick`,
    )
  } else verdicts = await watch(suites, monitor)
  await send.close()
  for (let [suite, verdict] of Object.entries(verdicts)) {
    console.log(`${suite}: ${verdict}`)
  }
}
