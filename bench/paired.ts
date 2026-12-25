/** Whether the code got slower: a suite measured at the revision its baseline
 * was banked at and at the current one, side by side at the same moment. Each
 * round brackets a sitting of the current code between two of the older
 * code's, so a busy box slows both alike, and each round gives one ratio: the
 * current figure over the two beside it. The noise a bench is judged against
 * is what those ratios show here and now, never the slack a baseline banked:
 * at a loaded box's noise that slack is so wide only a doubling clears it. A
 * bench is slower when its median ratio is past `SLOWER` and the rounds lean
 * that way further than chance would (`lean`). The figure is CPU time from
 * every sample (@yaks/benchmark `stopwatch`). Wall time remains diagnostic and
 * is never a fallback for a missing CPU reading.
 *
 * Enough rounds to tell are costly, so a suite is judged in `STAGES`: a short
 * look at every bench, then longer ones at only the benches still past
 * `SLOWER`. Only the last can call a bench slower.
 *
 * Both revisions run this checkout's driver (bench/*.ts and @yaks/benchmark)
 * over their own product code. A module the driver imports that an older
 * revision predates and that reaches no other @yaks package, such as
 * @yaks/file/io, travels with the driver (./driver.ts `boundaries`). When the
 * older code cannot run today's driver
 * the comparison is inconclusive; when the current code's bench fails, it
 * failed. This is evidence for the monitor: it banks nothing and gates
 * nothing.
 *
 *   deno run -A bench/paired.ts SUITE OUTPUT [--reference=REV] [--current=REV]
 *
 * The caller holds the box-wide benchmark lock for the whole bracket. */
import {
  type Baseline,
  type CollectedSuite,
  host,
  insufficient,
  median,
  type Run,
  run,
  type Samples,
} from '@yaks/benchmark'
import { standalone } from './standalone.ts'
import {
  boundaries,
  CARRIED,
  carriedScopes,
  carry,
  configured,
  exported,
  type Manifest,
  scoped,
  type Scopes,
  support,
  unasked,
} from './driver.ts'
import { throughput } from './throughput.ts'
import { combined, grouped, references } from './references.ts'

/** A suite's committed baseline and its collector over the code at `root`. */
export let registered = (suite: string): {
  baseline: string
  file: string
  collector: (root: string, names?: readonly string[]) => CollectedSuite
} => {
  if (suite == 'throughput') {
    return {
      baseline: 'bench/throughput.baseline.json',
      file: 'bench/apply_bench.ts',
      collector: (root, names) => throughput({ root, names }),
    }
  }
  let entry = standalone.find((b) => b.suite().name == suite)
  if (!entry) throw Error(`Unknown suite: ${suite}`)
  return {
    baseline: entry.baseline,
    file: entry.file,
    collector: (root, names) => {
      let suite = entry.suite([], root, names)
      if (!names) return suite
      return {
        ...suite,
        benches: suite.benches.filter((bench) => names.includes(bench.name)),
        collect: async (round) => {
          let samples = await suite.collect(round)
          return Object.fromEntries(names.map((name) => [name, samples[name]]))
        },
      }
    },
  }
}

/** The least slowdown reported, as a fraction of the older code's figure:
 * about the least change in a wait a person notices. Less is real, but nearly
 * every change that adds a feature costs that much somewhere. */
export let SLOWER = .1
/** How far past chance the rounds must lean, in standard deviations of the
 * signed-rank statistic: identical code leans this far about once in ten
 * thousand benches. No bench reaches it under 18 rounds. */
export let LEAN = 3.72
/** The rounds of each stage. */
export let STAGES = [3, 10, 30]
/** The most benches the last stage measures, the slowest of those still past
 * `SLOWER`: enough to report a slowdown, and a suite that slowed all over
 * still finishes inside its time cap. */
export let WORST = 10

/** How far a bench's rounds lean above no change, in standard deviations:
 * Wilcoxon's signed-rank statistic of their log ratios. A few wild rounds
 * carry no more than their rank.
 *
 * ```ts
 * import { lean } from './paired.ts'
 * import { equal, ok } from '@yaks/testing'
 *
 * equal(lean([.9, 1.1]) < 1, true)
 * ok(lean(Array(30).fill(1.2)) > 4)
 * ```
 */
export let lean = (ratios: readonly number[]): number => {
  let n = ratios.length
  let ranked = ratios.map(Math.log).sort((a, b) => Math.abs(a) - Math.abs(b))
  let sum = ranked.reduce((sum, x, i) => x > 0 ? sum + i + 1 : sum, 0)
  return (sum - n * (n + 1) / 4) / Math.sqrt(n * (n + 1) * (2 * n + 1) / 24)
}

export type Pair = { before: Run; current: Run; after: Run }
export type Comparison = {
  name: string
  unit: string
  /** Every comparison judges CPU time. */
  figure: 'cpu'
  referenceCommit?: string
  before: number[]
  current: number[]
  after: number[]
  /** The medians of the reference's rounds and the current code's. */
  reference: number
  now: number
  /** The median of each round's current figure over the two reference figures
   * beside it, turned so that more than one is worse. */
  ratio: number
}
export type Evidence = {
  verdict: 'slower' | 'same' | 'inconclusive' | 'failed'
  slower: string[]
  comparisons: Comparison[]
  /** What kept the comparison from being made. */
  error?: string
  /** The older code could not run today's bench. */
  unrunnable?: boolean
}

/** What bench/paired.ts writes: the evidence, the runs it judged and the two
 * commits measured. */
export type Judgement = Evidence & Partial<Pair> & {
  reference?: string
  revision?: string
  references?: Record<string, string>
  groups?: Judgement[]
  collection?: Collection
  plan?: Collection[]
  complete?: boolean
}

/** The source and sampling contract that produced one reference group. */
export type Collection = {
  suite: string
  reference: string
  revision: string
  names: string[]
  rounds: number
  driver: string
  runtime: string
  cpu: string
  protocol: 'paired-cpu-1'
}
export type Checkpoint = {
  resume?: Judgement
  checkpoint?: (evidence: Judgement) => Promise<void>
  /** The commit a group is compared with where its own reference cannot run
   * today's bench. The other groups keep theirs: a newer commit may already
   * hold the slowdown they are asked about. */
  fallback?: () => Promise<string>
}
let completeGroup = (group: Judgement, at: Collection) =>
  !group.error && group.verdict != 'failed' &&
  (Object.keys(at) as (keyof Collection)[]).every((field) =>
    JSON.stringify(group.collection?.[field]) == JSON.stringify(at[field])
  ) &&
  [group.before, group.current, group.after].every((run, slot) =>
    run?.rounds == at.rounds && run.metric.endsWith('/cpu') &&
    run.commit == (slot == 1 ? at.revision : at.reference) &&
    run.runtime == at.runtime && run.cpu == at.cpu &&
    JSON.stringify(run.benches.map((b) => b.name)) ==
      JSON.stringify(at.names) &&
    run.benches.every((b) =>
      b.rounds.length == at.rounds && b.samples.length > 0 &&
      b.rounds.every((r) => Number.isFinite(r.cpu)) &&
      b.samples.every((s) => Number.isFinite(s.cpu))
    )
  )

/** Persist observations before advancing to another reference. Resume only
 * complete groups from exactly the same code and sampling contract. */
export let collectGroups = async (
  plan: Collection[],
  measure: (collection: Collection) => Promise<Judgement>,
  options: Checkpoint = {},
): Promise<Judgement> => {
  plan = [...plan]
  let groups: Judgement[] = []
  let names = plan.flatMap((group) => group.names)
  let observe = async (at: Collection): Promise<Judgement> => ({
    ...await measure(at),
    collection: at,
    references: Object.fromEntries(at.names.map((name) => [
      name,
      at.reference,
    ])),
  })
  let previous = options.resume?.groups ??
    (options.resume ? [options.resume] : [])
  let result = (error?: unknown): Judgement => {
    let complete = groups.length == plan.length &&
      groups.every((group, index) => completeGroup(group, plan[index]))
    let evidence = groups.length
      ? combined(groups, names)
      : { verdict: 'inconclusive' as const, slower: [], comparisons: [] }
    return {
      ...evidence,
      groups: [...groups],
      plan,
      complete,
      ...!complete ? { error: evidence.error ?? 'Collection incomplete' } : {},
      ...error
        ? {
          verdict: 'failed',
          error: error instanceof Error
            ? error.stack ?? error.message
            : `${error}`,
        }
        : {},
    }
  }
  for (let [i, at] of plan.entries()) {
    let retained = previous.find((group) =>
      completeGroup(group, at) &&
      ![group.before!, group.current!, group.after!].some(insufficient)
    )
    let group: Judgement
    try {
      group = retained ?? await observe(at)
      if (group.unrunnable && options.fallback) {
        plan[i] = { ...at, reference: await options.fallback() }
        group = await observe(plan[i])
      }
    } catch (error) {
      let evidence = result(error)
      await options.checkpoint?.(evidence)
      return evidence
    }
    groups.push(group)
    await options.checkpoint?.(result())
  }
  return result()
}

/** Judge one bracketed comparison.
 *
 * ```ts
 * import type { Run } from '@yaks/benchmark'
 * import { compare } from './paired.ts'
 * import { equal } from '@yaks/testing'
 *
 * let at = (times: number) => ({
 *   suite: 's', metric: 'm', workload: 1, runtime: 'r', cpu: 'c', busy: 0,
 *   benches: [{
 *     name: 'b', unit: 'ms', better: 'lower',
 *     rounds: Array.from({ length: 30 }, (_, index) => {
 *       let median = times * (100 + index % 7)
 *       return { index, median, cpu: median, spans: null }
 *     }),
 *   }],
 * }) as unknown as Run
 * let verdict = (times: number) =>
 *   compare({ before: at(1), current: at(times), after: at(1) }).verdict
 * equal(verdict(1.05), 'same')
 * equal(verdict(1.3), 'slower')
 * ```
 */
export let compare = ({ before, current, after }: Pair): Evidence => {
  for (let run of [before, after]) {
    for (
      let field of ['suite', 'metric', 'workload', 'runtime', 'cpu'] as const
    ) {
      if (run[field] != current[field]) throw Error(`Paired ${field} differs`)
    }
    if (
      JSON.stringify(run.benches.map((b) => [b.name, b.unit, b.better])) !=
        JSON.stringify(current.benches.map((b) => [b.name, b.unit, b.better]))
    ) {
      throw Error('Paired workloads differ')
    }
  }
  let judged = current.benches.map((b, i) => {
    let runs = [before, current, after].map((r) => r.benches[i].rounds)
    let [x, y, z] = runs.map((rounds) => rounds.map((r) => r.cpu ?? NaN))
    let measured = y.length > 0 && x.length == y.length &&
      z.length == y.length && [...x, ...y, ...z].every((n) => n > 0)
    let worse = (now: number, then: number) =>
      b.better == 'lower' ? now / then : then / now
    let ratios = measured
      ? y.map((n, round) => worse(n, Math.sqrt(x[round] * z[round])))
      : []
    // Worse than the pair's middle is not enough where the two reference
    // sittings drifted apart: it must be worse than each of them.
    let beside = measured &&
      [x, z].every((ref) =>
        median(y.map((n, round) => worse(n, ref[round]))) > 1
      )
    return {
      comparison: {
        name: b.name,
        unit: b.unit,
        figure: 'cpu' as const,
        ...before.commit ? { referenceCommit: before.commit } : {},
        before: x,
        current: y,
        after: z,
        reference: measured ? median([...x, ...z]) : NaN,
        now: measured ? median(y) : NaN,
        ratio: measured ? median(ratios) : NaN,
      },
      measured,
      slower: beside && median(ratios) > 1 + SLOWER && lean(ratios) > LEAN,
    }
  })
  let comparisons = judged.map((b) => b.comparison)
  if ([before, current, after].some(insufficient)) {
    return { verdict: 'inconclusive', slower: [], comparisons }
  }
  let slower = judged.filter((b) => b.slower).map((b) => b.comparison.name)
  return {
    verdict: slower.length
      ? 'slower'
      : judged.length && judged.every((b) => b.measured)
      ? 'same'
      : 'inconclusive',
    slower,
    comparisons,
  }
}

/** Judge in `STAGES`, each measuring only the benches the one before found
 * past `SLOWER`, against the same current revision. */
export let staged = async (
  measure: (
    rounds: number,
    names?: string[],
    current?: string,
  ) => Promise<Judgement>,
): Promise<Judgement> => {
  let evidence = await measure(STAGES[0])
  for (let rounds of STAGES.slice(1)) {
    let past = evidence.comparisons.filter((b) => b.ratio > 1 + SLOWER)
    if (rounds == STAGES.at(-1)) {
      past = past.toSorted((a, b) => b.ratio - a.ratio).slice(0, WORST)
    }
    let names = past.map((b) => b.name)
    if (!names.length || evidence.error || evidence.verdict == 'failed') break
    evidence = await measure(rounds, names, evidence.revision)
  }
  return evidence
}

/** The commit that last changed the suite's benches, which ran them then: what
 * a bench that outgrew its banked reference is judged against, over a shorter
 * reach. */
export let changed = async (root: string, suite: string): Promise<string> =>
  text.decode(
    await command(root, 'git', [
      'log',
      '-1',
      '--format=%H',
      '--',
      registered(suite).file,
    ]),
  ).trim()

/** The bracket keeps code selection and cleanup independent of the host clock. */
export let bracket = async <T>(
  measure: (revision: 'reference' | 'current') => Promise<T>,
  close: () => Promise<void>,
) => {
  try {
    let before = await measure('reference')
    let current = await measure('current')
    let after = await measure('reference')
    return { before, current, after }
  } finally {
    await close()
  }
}

/** Why a bracket stopped short: the older code could not run today's
 * driver, which says nothing about the current code. */
class Unjudged extends Error {}

let text = new TextDecoder()
let command = async (cwd: string, cmd: string, args: string[]) => {
  let out = await new Deno.Command(cmd, {
    cwd,
    args,
    stdout: 'piped',
    stderr: 'piped',
  }).output()
  if (!out.success) {
    throw Error(`${cmd}: ${text.decode(out.stderr).slice(-16000)}`)
  }
  return out.stdout
}

let archive = async (root: string, target: string, revision: string) => {
  let source = new Deno.Command('git', {
    args: ['archive', revision],
    cwd: root,
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  let unpack = new Deno.Command('tar', {
    args: ['-xf', '-', '-C', target],
    stdin: 'piped',
    stdout: 'null',
    stderr: 'piped',
  }).spawn()
  let [, from, into, sourceError, unpackError] = await Promise.all([
    source.stdout.pipeTo(unpack.stdin),
    source.status,
    unpack.status,
    new Response(source.stderr).text(),
    new Response(unpack.stderr).text(),
  ])
  if (!from.success || !into.success) {
    throw Error(`Cannot extract ${revision}: ${sourceError}${unpackError}`)
  }
}

/** Both revisions run the identical present-day driver and fixture. No live
 * database is opened or copied; each probe owns and cleans its seeded graph. */
export type Revisions = Checkpoint & {
  reference?: string
  current?: string
  rounds?: number
  names?: readonly string[]
  references?: Record<string, string>
}

export let collect = async (
  suite: string,
  root: string,
  revisions: Revisions = {},
): Promise<Judgement> => {
  let { baseline: path, collector } = registered(suite)
  let base: Baseline = JSON.parse(await Deno.readTextFile(`${root}/${path}`))
  let names = collector(root, revisions.names).benches.map((bench) =>
    bench.name
  )
  let fallback = revisions.reference ?? base.reference ?? text.decode(
    await command(root, 'git', ['log', '-1', '--format=%H', '--', path]),
  ).trim()
  let overrides = revisions.reference
    ? Object.fromEntries(names.map((name) => [name, revisions.reference!]))
    : revisions.references
  let source = references(base, names, fallback, overrides)
  let rounds = revisions.rounds ?? STAGES[1]
  let git = async (...args: string[]) =>
    text.decode(await command(root, 'git', args)).trim()
  let revision = await git('rev-parse', revisions.current ?? 'HEAD')
  let driver = await captureDriver(root)
  try {
    let context = await host()
    let plan: Collection[] = []
    for (let [reference, selected] of grouped(source)) {
      plan.push({
        suite,
        reference: await git('rev-parse', reference),
        revision,
        names: selected,
        rounds,
        driver: driver.identity,
        runtime: context.runtime,
        cpu: context.cpu,
        protocol: 'paired-cpu-1',
      })
    }
    return await collectGroups(plan, (at) =>
      collectAt(suite, root, driver, {
        reference: at.reference,
        current: at.revision,
        names: at.names,
        rounds,
      }), revisions)
  } finally {
    await Deno.remove(driver.root, { recursive: true })
  }
}

type Driver = {
  root: string
  files: string[]
  /** The driver's modules an older revision may lack, with their files. */
  boundaries: Record<string, string[]>
  /** What the `#` names of the driver's packages are. */
  scopes: Scopes
  identity: string
}

let copy = async (from: string, to: string) => {
  await Deno.mkdir(to.slice(0, to.lastIndexOf('/')), { recursive: true })
  await Deno.copyFile(from, to)
}

/** The TypeScript modules of the driver snapshot at `root`, by path. */
let walked = async (root: string, dir = ''): Promise<string[]> => {
  let files: string[] = []
  for await (let entry of Deno.readDir(`${root}/${dir}`)) {
    let path = dir ? `${dir}/${entry.name}` : entry.name
    if (entry.isDirectory && entry.name != 'node_modules') {
      files.push(...await walked(root, path))
    } else if (/\.tsx?$/.test(entry.name)) files.push(path)
  }
  return files
}

/** Every export the packages at `root` declare, in deno.json or
 * package.json, mapped to its file. */
let listed = async (dir: string): Promise<Deno.DirEntry[]> => {
  try {
    return await Array.fromAsync(Deno.readDir(dir))
  } catch (error) {
    if (
      error instanceof Deno.errors.NotFound ||
      error instanceof Deno.errors.NotADirectory
    ) return []
    throw error
  }
}

/** pnpm installs a package's own dependencies beside it, so a copy of an older
 * revision needs them linked in under each package it has. Workspace packages
 * (`@yaks`) are left out: the copy's import map names its own source. */
export let linkDependencies = async (root: string, target: string) => {
  for (let parent of ['packages', 'workers']) {
    let theirs = new Set(
      (await listed(`${target}/${parent}`)).map((e) => e.name),
    )
    for (let entry of await listed(`${root}/${parent}`)) {
      let { name } = entry
      if (!entry.isDirectory || !theirs.has(name)) continue
      let from = `${root}/${parent}/${name}/node_modules`
      let to = `${target}/${parent}/${name}/node_modules`
      let installed = (await listed(from)).filter((e) =>
        e.name != '@yaks' && !e.name.startsWith('.')
      )
      if (installed.length) await Deno.mkdir(to, { recursive: true })
      for (let e of installed) {
        await Deno.symlink(`${from}/${e.name}`, `${to}/${e.name}`).catch(
          (error) => {
            if (!(error instanceof Deno.errors.AlreadyExists)) throw error
          },
        )
      }
    }
  }
}

/** Give the archive at `target` the installed modules of `root`, with each
 * `@yaks` package the archive's own: a revision asking for a module its
 * package does not export finds nothing, never the driver checkout's copy. */
export let linkModules = async (root: string, target: string) => {
  let to = `${target}/node_modules`
  await Deno.mkdir(`${to}/@yaks`, { recursive: true })
  for (let { name } of await listed(`${root}/node_modules`)) {
    if (name != '@yaks') {
      await Deno.symlink(`${root}/node_modules/${name}`, `${to}/${name}`)
    }
  }
  for (let entry of await listed(`${target}/packages`)) {
    if (!entry.isDirectory) continue
    await Deno.symlink(
      `${target}/packages/${entry.name}`,
      `${to}/@yaks/${entry.name}`,
    )
  }
}

let manifests = async (
  root: string,
): Promise<{ exports: Record<string, string>; scopes: Scopes }> => {
  let exports: Record<string, string> = {}
  let found: [string, Manifest][] = []
  for (let parent of ['packages', 'workers']) {
    let dirs: string[] = []
    try {
      for await (let entry of Deno.readDir(`${root}/${parent}`)) {
        if (entry.isDirectory) dirs.push(`${parent}/${entry.name}`)
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error
    }
    for (let dir of dirs) {
      for (let name of ['package.json', 'deno.json']) {
        try {
          let manifest = JSON.parse(
            await Deno.readTextFile(`${root}/${dir}/${name}`),
          )
          exports = { ...exported(dir, manifest), ...exports }
          found.push([dir, manifest])
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error
        }
      }
    }
  }
  let scopes: Scopes = Object.assign(
    {},
    ...found.map(([dir, manifest]) => scoped(dir, manifest, exports)),
  )
  return { exports, scopes }
}

let captureDriver = async (root: string): Promise<Driver> => {
  let target = await Deno.makeTempDir({ prefix: 'bench-driver-' })
  try {
    await command(root, 'cp', ['-R', 'bench', target + '/bench'])
    await Deno.copyFile(`${root}/deno.json`, `${target}/deno.json`)
    await Deno.mkdir(target + '/packages')
    await command(root, 'cp', [
      '-R',
      'packages/benchmark',
      target + '/packages/benchmark',
    ])
    let files = text.decode(
      await command(root, 'git', [
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
      ]),
    ).trim().split('\n').filter((file) =>
      file.endsWith('_bench.ts') || file.endsWith('.baseline.json') ||
      support(file)
    )
    for (let file of files) await copy(`${root}/${file}`, `${target}/${file}`)
    let read = (file: string) => {
      try {
        return Deno.readTextFileSync(`${root}/${file}`)
      } catch (error) {
        if (error instanceof Deno.errors.NotFound) return undefined
        throw error
      }
    }
    let sources = (await walked(target)).map((file) => read(file) ?? '')
    let { exports, scopes } = await manifests(root)
    let carried = boundaries(sources, exports, read, scopes)
    let travelling = [...new Set(Object.values(carried).flat())]
    for (let file of travelling) {
      await copy(`${root}/${file}`, `${target}/${file}`)
    }
    return {
      root: target,
      files,
      boundaries: carried,
      scopes,
      identity: await driverIdentity(root, target, travelling),
    }
  } catch (error) {
    await Deno.remove(target, { recursive: true })
    throw error
  }
}

let driverIdentity = async (
  root: string,
  snapshot: string,
  carried: string[],
) => {
  let files = text.decode(
    await command(root, 'git', [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'deno.json',
      'bench',
      'packages',
      'workers',
    ]),
  ).split('\0').filter((file) =>
    file == 'deno.json' || support(file) || carried.includes(file) ||
    ((file.startsWith('bench/') || file.startsWith('packages/benchmark/') ||
      file.endsWith('_bench.ts')) &&
      ((/\.tsx?$/.test(file) && !/_test\.tsx?$/.test(file)) ||
        file == 'packages/benchmark/deno.json'))
  ).sort()
  let sources = await Promise.all(files.map(async (file) => {
    try {
      return [file, await Deno.readTextFile(`${snapshot}/${file}`)]
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error
      return [file, null]
    }
  }))
  let bytes = new TextEncoder().encode(JSON.stringify(sources))
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  )
    .map((b) => b.toString(16).padStart(2, '0')).join('')
}

let collectAt = async (
  suite: string,
  root: string,
  driver: Driver,
  revisions: Revisions = {},
): Promise<Judgement> => {
  let { baseline: path, collector: registeredCollector } = registered(suite)
  let collector = (root: string) => registeredCollector(root, revisions.names)
  let git = async (...args: string[]) =>
    text.decode(await command(root, 'git', args)).trim()
  let base: Baseline = JSON.parse(
    await Deno.readTextFile(`${driver.root}/${path}`),
  )
  let reference = await git(
    'rev-parse',
    revisions.reference ?? base.reference ??
      await git('log', '-1', '--format=%H', '--', path),
  )
  let revision = await git('rev-parse', revisions.current ?? 'HEAD')
  let common = await git(
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  )
  let context = await host()
  let scratch = await Deno.makeTempDir({ prefix: 'bench-paired-' })
  let collectors: CollectedSuite[] = []
  try {
    let roots: string[] = []
    for (let [i, commit] of [reference, revision].entries()) {
      let target = `${scratch}/${i}`
      await Deno.mkdir(target)
      await archive(root, target, commit)
      // The current driver includes its test runtime and fixtures. The
      // product imported through those fixtures is the revision's own.
      await command(driver.root, 'cp', ['-R', 'bench/.', `${target}/bench/`])
      await command(driver.root, 'cp', [
        '-R',
        'packages/benchmark/.',
        `${target}/packages/benchmark/`,
      ])
      // The timing library is part of the driver overlay, including on
      // revisions whose workspace predates the benchmark package.
      for (let file of driver.files) {
        await copy(`${driver.root}/${file}`, `${target}/${file}`)
      }
      if (
        await Deno.stat(`${target}/pnpm-workspace.yaml`).then(
          () => false,
          () => true,
        )
      ) {
        for (
          let file of ['packages/benchmark/package.json', ...driver.files]
            .filter((file) => file.endsWith('/package.json'))
        ) {
          let manifest = JSON.parse(
            await Deno.readTextFile(`${target}/${file}`),
          )
          await Deno.writeTextFile(
            `${target}/${file}`,
            JSON.stringify(unasked(manifest)),
          )
        }
      }
      // The modules the driver reaches that this revision predates travel
      // with it, beside the revision's own tree rather than over it.
      let config = JSON.parse(await Deno.readTextFile(`${target}/deno.json`))
      let driverConfig = JSON.parse(
        await Deno.readTextFile(`${driver.root}/deno.json`),
      )
      let { exports: modules } = await manifests(target)
      let carried = carry(
        driver.boundaries,
        new Set([
          ...Object.keys(config.imports ?? {}),
          ...Object.keys(modules),
        ]),
      )
      let travelled = [
        ...new Set(Object.keys(carried).flatMap((s) => driver.boundaries[s])),
      ]
      for (let file of travelled) {
        await copy(`${driver.root}/${file}`, `${target}/${CARRIED}/${file}`)
      }
      await Deno.writeTextFile(
        `${target}/deno.json`,
        JSON.stringify(configured(
          config,
          driverConfig,
          modules,
          carried,
          carriedScopes(driver.scopes, travelled),
        )),
      )
      await linkModules(root, target)
      await linkDependencies(root, target)
      // Generators enumerate tracked sources. A private index makes this
      // archive self-contained without a managed worktree or a live checkout.
      await command(target, 'git', ['init', '-q'])
      await Deno.writeTextFile(
        `${target}/.git/objects/info/alternates`,
        `${common}/objects\n`,
      )
      await command(target, 'git', ['read-tree', commit])
      await command(target, 'git', ['update-ref', 'HEAD', commit])
      roots.push(target)
    }
    collectors = [collector(roots[0]), collector(roots[1]), collector(roots[0])]
    let observations: Record<string, Samples>[][] = [[], [], []]
    let names = JSON.stringify(
      collectors[1].benches.map((b) => b.name).sort(),
    )
    let measure = async (at: number, round: number) => {
      try {
        let samples = await collectors[at].collect(round)
        let got = JSON.stringify(Object.keys(samples).sort())
        if (got != names) throw Error(`measured ${got}, banked ${names}`)
        return samples
      } catch (error) {
        if (at == 1) throw error
        throw new Unjudged(
          `the code at ${reference.slice(0, 9)} cannot run today's bench: ${
            error instanceof Error ? error.message : error
          }`,
        )
      }
    }
    // Each tree runs once unmeasured, so no round times one tree's cold
    // compile caches against the other's warm ones. The current code goes
    // first: its broken bench is a failure whether or not the older code runs.
    for (let at of [1, 0, 2]) await measure(at, 0)
    let rounds = revisions.rounds ?? STAGES[1]
    if (!Number.isInteger(rounds) || rounds < 3) {
      throw Error('A paired comparison needs at least three rounds')
    }
    for (let round = 0; round < rounds; round++) {
      console.error(`${suite}: paired round ${round + 1}/${rounds}`)
      let reference = 0
      let pair = await bracket(
        (revision) =>
          measure(revision == 'current' ? 1 : reference++ ? 2 : 0, round),
        async () => {},
      )
      observations[0].push(pair.before)
      observations[1].push(pair.current)
      observations[2].push(pair.after)
    }
    let suiteOf = collectors[1]
    let aggregate = (slot: number): Promise<Run> =>
      run({
        ...suiteOf,
        close: undefined,
        collect: (round: number) => observations[slot][round],
      }, {
        rounds,
        figure: 'cpu',
        output: `${scratch}/run.json`,
        reporters: () => [],
        host: () => ({ ...context, commit: slot == 1 ? revision : reference }),
      }).then((r) => ({
        ...r,
        busy: null,
      }))
    let pair = {
      before: await aggregate(0),
      current: await aggregate(1),
      after: await aggregate(2),
    }
    return { ...pair, ...compare(pair), reference, revision }
  } catch (error) {
    if (!(error instanceof Unjudged)) throw error
    return {
      verdict: 'inconclusive',
      slower: [],
      comparisons: [],
      error: error.message,
      unrunnable: true,
      reference,
      revision,
    }
  } finally {
    await Promise.all(collectors.map((suite) => suite.close?.()))
    await Deno.remove(scratch, { recursive: true })
  }
}

if (import.meta.main) {
  let [suite, output] = Deno.args.filter((a) => !a.startsWith('--'))
  let flag = (name: string) =>
    Deno.args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  if (!output) {
    throw Error(
      'usage: paired.ts SUITE OUTPUT [--reference=REV] [--current=REV]',
    )
  }
  let evidence: Judgement
  try {
    let root = new URL('..', import.meta.url).pathname
    evidence = await staged((rounds, names, current) => {
      let reference = flag('reference')
      return collect(suite, root, {
        reference,
        current: current ?? flag('current'),
        rounds,
        names,
        fallback: reference ? undefined : () => changed(root, suite),
      })
    })
  } catch (error) {
    // The current code's bench failed, or the judge itself did.
    evidence = {
      verdict: 'failed',
      slower: [],
      comparisons: [],
      error: error instanceof Error ? error.stack ?? error.message : `${error}`,
    }
  }
  await Deno.writeTextFile(output, JSON.stringify(evidence, null, 2) + '\n')
  console.log(`${suite}: paired ${evidence.verdict}; evidence ${output}`)
  for (let b of evidence.comparisons) {
    console.log(
      `${b.name} (${b.figure}): ${b.now.toFixed(1)} vs ${
        b.reference.toFixed(1)
      } ${b.unit}${evidence.slower.includes(b.name) ? ', slower' : ''}`,
    )
  }
}
