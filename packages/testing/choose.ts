import * as io from '@yaks/file/io'
import { dirname, extname } from 'node:path'
// Which of its files a run runs: each test module and example page is keyed
// by what it depends on (./deps.ts), and one whose pass is kept is left out,
// unless the run asks for all. A page is keyed by a module importing what its
// examples import, written beside it while the keys are made (./load.ts
// `plan`). The caller that chooses before it starts anything (bin/test.ts)
// hands each runtime the keys of the files it runs, so none are made twice.
import {
  key,
  passed,
  proof,
  READS,
  recall,
  shared,
  type Survey,
  survey,
  versions,
} from './deps.ts'
import type { Examples } from './examples.ts'
import { tested } from './find.ts'
import { plan, sweep } from './load.ts'
import { cases, naming } from './names.ts'

/** What a run chose: the key of each runtime consumer of the change, those it runs
 * (a change's own run nearest first, so one cut short has run what matters most),
 * whether those import any of `paths` (true when the graph could not say),
 * and what a file read as this version of it last passed, where that is
 * known: another version's reads are not this one's. */
export type Chosen = {
  keys: Map<string, string>
  run: string[]
  /** Those of `run` that are the change's own: its edited tests and pages, and
   * the test file beside each module it changes. */
  own: string[]
  affected: string[]
  sources: string[]
  beyond: number
  /** The tests to run of a file that runs only some: those naming edited
   * code. */
  cases: Map<string, string[]>
  reaches: (paths: string[]) => boolean
  read: (file: string) => string[] | undefined
}

/// let rank = (f: string) => ({ own: 0, near: 1, slow: 1, far: Infinity })[f]!
/// let cost = (f: string) => ({ own: 1, near: 1, slow: 5, far: 1 })[f]!
/// within(['far', 'slow', 'near', 'own'], rank, cost, 3) -> ['far', 'near', 'own']
/// within(['far', 'slow', 'near', 'own'], rank, cost, 0) -> []
/** Of `files`, what fits `budget`: the lowest rank first, and the cheapest
 * first of a rank. A file that does not fit is passed over for a cheaper one
 * behind it. Their order is kept. */
export let within = (
  files: string[],
  rank: (file: string) => number,
  cost: (file: string) => number,
  budget: number,
): string[] => {
  let left = budget
  let kept = new Set<string>()
  for (let file of ranked(files, rank, cost)) {
    if (file.cost > left) continue
    left -= file.cost
    kept.add(file.path)
  }
  return files.filter((f) => kept.has(f))
}

/** How many files of one extension a file reads before it reads them as a
 * set, and how many files read one path before they read it as common
 * ground. */
export let SET = 8

/// alone(['ui/a.css', 'b.json'], 'ui/a.css') -> true
/// alone(['ui/0.css', 'ui/1.css', 'ui/2.css', 'ui/3.css', 'ui/4.css', 'ui/5.css', 'ui/6.css', 'ui/7.css'], 'ui/0.css') -> false
/// alone(['ui/0.css', 'ui/1.ts', 'ui/2.ts', 'ui/3.ts', 'ui/4.ts', 'ui/5.ts', 'ui/6.ts', 'ui/7.ts'], 'ui/0.css') -> true
/// alone(['a/0.ts', 'a/1.ts', 'b/2.ts', 'b/3.ts', 'c/4.ts', 'c/5.ts', 'd/6.ts', 'd/7.ts'], 'a/0.ts') -> false
/** Whether `reads` takes `path` for itself, as a test reads its fixture:
 * fewer than `SET` files of its extension. A file reading more read them as a
 * set (a bundle's module graph across packages, a kit's stylesheets), and a
 * change to one of them is as far from it as an import behind an index. */
export let alone = (reads: string[], path: string): boolean => {
  let ext = extname(path)
  return reads.filter((p) => extname(p) == ext).length < SET
}

/// readers({ 'a_test.ts': ['x.js', 'x.js'], 'b_test.ts': ['x.js', 'y.js'] })('x.js') -> 2
/// readers({})('x.js') -> 0
/** How many files read each path. A fixture is read by its own few tests; a
 * path or listing `SET` or more read (a served asset, the lockfile, the
 * packages directory) is read by what they share, as every kernel reads the
 * page reporter it serves, and a change to it is as far from each as an
 * import behind an index. */
export let readers = (
  read: Record<string, string[]>,
): (path: string) => number => {
  let count = new Map<string, number>()
  for (let paths of Object.values(read)) {
    for (let p of new Set(paths)) count.set(p, (count.get(p) ?? 0) + 1)
  }
  return (path) => count.get(path) ?? 0
}

let asked = (n: number | (() => number)) => typeof n == 'function' ? n() : n

let ranked = (
  files: string[],
  rank: (file: string) => number,
  cost: (file: string) => number,
) =>
  files.map((path) => ({ path, rank: rank(path), cost: cost(path) }))
    .sort((a, b) => a.rank == b.rank ? a.cost - b.cost : a.rank - b.rank)

/**
 * Chooses among `files`. A file runs in a runtime of some `kind`, whose files
 * share the runtime's version, the kind's name, what `also` names and the
 * modules of the `runner` running them, each with what loads with it
 * (./deps.ts `shared`); when a run is `observed` its runtimes see what each
 * file reads (./reads.ts), and a pass is kept by that too. `changed` first
 * narrows the files to those reached by these paths, even with no cache.
 * A narrowed run with a `budget` keeps changed files, the test file beside a
 * changed module (`a_test.ts` beside `a.ts`), files naming edited
 * code directly or through re-exports, direct consumers of other runtime
 * changes, files that read the changed file for itself (`alone`), and files
 * that list the directory of a path the change adds or removes (`listed`,
 * every changed path unless given): editing a file leaves its listing as it
 * was. A file that read the changed one as part of a set, or that read a
 * file or listing `SET` or more files read (`readers`), ranks nearest instead.
 * A test module kept only for naming edited code runs just the tests saying
 * it (`cases`, ./names.ts), where it can tell them apart.
 * Given a consumer budget, direct consumers share it once changed files
 * have been selected. Nearby consumers share the smaller optional budget.
 * A change to shared runtime dependencies also keeps a sample of their files.
 * A narrowed run with no `budget` (main's CI) keeps every file it reaches.
 * Given each path's package
 * (`owner`), the files of a changed package its distance reaches come first,
 * followed by those importing it.
 * When deno cannot say what a module imports, a narrowed run reports that
 * selection is unavailable; an explicit run has no keys and runs its files.
 */
export let choose = async (
  files: string[],
  {
    all = false,
    observed = false,
    reads: store = READS,
    kind = () => '',
    also = () => [],
    runner = [],
    sources = [],
    changed,
    listed = changed,
    budget: allowed,
    consumerBudget: consumersAllowed,
    cost = () => 0,
    owner,
    edits: editing,
    changedCases: editedCases = {},
    source = text,
    inspect = survey,
    parsed,
  }: {
    all?: boolean
    observed?: boolean
    /** Where what files read as they passed is kept (deps.ts `note`). */
    reads?: string
    kind?: (file: string) => string
    also?: (kind: string) => string[]
    runner?: string[]
    sources?: string[]
    changed?: string[]
    /** The changed paths added or removed, which change a directory's
     * listing. */
    listed?: string[]
    /** Time for the run, asked for once the graph is read, when given as a
     * function: what a deadline then leaves. */
    budget?: number | (() => number)
    consumerBudget?: number | (() => number)
    /** What a file takes to run: whole, or only the `cases` given. */
    cost?: (file: string, cases?: string[]) => number
    owner?: (path: string) => string | undefined
    /** What the change edits in each module, and the cases it edits in each
     * test file: read once the graph is, so a caller can still be finding
     * them while it is surveyed. */
    edits?: Record<string, string[]> | Promise<Record<string, string[]>>
    changedCases?:
      | Record<string, string[]>
      | Promise<Record<string, string[]>>
    source?: (path: string) => string | undefined
    inspect?: (paths: string[]) => Promise<Survey | undefined>
    parsed?: ReadonlyMap<string, Examples>
  } = {},
): Promise<Chosen> => {
  if (changed && !changed.length) {
    return {
      keys: new Map(),
      run: [],
      own: [],
      affected: [],
      sources: [],
      beyond: 0,
      cases: new Map(),
      reaches: () => false,
      read: () => undefined,
    }
  }
  let pages = files.filter((f) => !tested(f))
  await sweep(pages)
  let plans = new Map(await plan(pages, parsed))
  try {
    let kinds = [...new Set(files.map(kind))]
    // What each file read as it last passed, surveyed with the rest: the
    // modules among them were imported by a computed specifier.
    let read = observed ? recall(store) : {}
    let known = observed ? versions(store) : {}
    let reads = (f: string) => observed ? read[f] ?? [] : undefined
    let s = await inspect([
      ...files.filter(tested),
      ...plans.values(),
      ...kinds.flatMap(also),
      ...runner,
      ...sources,
      ...new Set(files.flatMap((f) => reads(f) ?? [])),
    ])
    if (!s) {
      if (changed) {
        throw new Error(
          'Cannot select relevant tests: dependency graph unavailable',
        )
      }
      return {
        keys: new Map(),
        run: files,
        own: [],
        affected: files,
        sources,
        beyond: 0,
        cases: new Map(),
        reaches: () => true,
        read: () => undefined,
      }
    }
    let keys = new Map<string, string>()
    let common = new Map<string, Promise<string>>()
    let basis = (k: string) => {
      if (!common.has(k)) common.set(k, shared(s, also(k), k, runner))
      return common.get(k)!
    }
    let before = all ? new Set<string>() : passed()
    let candidates: string[] = []
    let reached: string[] = []
    for (let f of files) {
      if (
        changed &&
        !affected(
          s,
          [f, plans.get(f) ?? f, ...also(kind(f))],
          runner,
          changed,
          read[f],
        )
      ) continue
      reached.push(f)
      if (
        changed && !affected(
          s,
          [f, plans.get(f) ?? f, ...also(kind(f))],
          runner,
          changed,
          read[f],
          s,
          true,
        )
      ) continue
      candidates.push(f)
    }
    let unpassed = async (f: string) => {
      let digest = await key(
        s,
        await basis(kind(f)),
        plans.get(f) ?? f,
        f,
        true,
      )
      keys.set(f, digest)
      return all || !before.has(await proof(s, digest, reads(f), true))
    }
    let root = (f: string) => plans.get(f) ?? f
    let kept = new Set<string>()
    let some = new Map<string, string[]>()
    let beyond = 0
    let owned: string[] = []
    if (changed && allowed != null) {
      let [edits, changedCases] = await Promise.all([editing, editedCases])
      let budget = asked(allowed)
      let consumerBudget = consumersAllowed == null
        ? undefined
        : asked(consumersAllowed)
      let info = edits ? await s.info(candidates.map(root)) : undefined
      let { near: named, words } = info && edits
        ? naming(info, candidates, edits, source, root)
        : {
          near: new Map<string, number>(),
          words: new Map<string, Set<string>>(),
        }
      // A module edited only inside its declarations reaches the tests
      // naming them (`named`); any other change reaches every importer.
      let wideEdits = changed.filter((p) =>
        !edits?.[p] || edits[p].includes('*')
      )
      let direct = s.distance(wideEdits)
      let directSources = s.distance(wideEdits.filter((p) => !tested(p)))
      let dependency = s.distance(changed)
      let far = s.distance(changed, owner)
      let touched = new Set(changed)
      let count = readers(read)
      let directories = new Set((listed ?? []).map((file) => dirname(file)))
      let whole = (f: string) =>
        (touched.has(f) ? directSources : direct)(root(f)) <= 1 ||
        reads(f)?.some((p, _, all) =>
          count(p) < SET &&
          (dependency(p) == 0 && alone(all, p) || directories.has(p))
        )
      let rank = (f: string) =>
        named.has(f) ? -1 / (1 + named.get(f)!) : (reads(f) ?? []).reduce(
          (nearest, path) => Math.min(nearest, dependency(path)),
          Math.min(far(f), far(root(f))),
        )
      // The cases a file runs when it need not run whole.
      let pick = (f: string): string[] | undefined => {
        if (!tested(f) || whole(f)) return
        let edited = changedCases[f]
        let namedCases = named.get(f) == 0
          ? cases(source(f) ?? '', words.get(f) ?? [])
          : undefined
        // Unknown setup or uses of changed code need the whole file.
        if (touched.has(f) && !edited || named.get(f) == 0 && !namedCases) {
          return
        }
        let selected = [...new Set([...(edited ?? []), ...(namedCases ?? [])])]
        return selected.length ? selected : undefined
      }
      let picks = new Map<string, string[] | undefined>()
      let picked = (f: string) => {
        if (!picks.has(f)) picks.set(f, pick(f))
        return picks.get(f)
      }
      // A file is charged for what it will run.
      let price = (f: string) => cost(f, picked(f))
      let use = (f: string) => {
        kept.add(f)
        let only = picked(f)
        if (only) some.set(f, only)
      }
      // The test file beside a changed module is the change's own, as an
      // edited test is: it runs whatever it costs.
      let stem = (f: string) => f.replace(/(?:_test)?\.[mc]?[jt]sx?$/, '')
      let beside = new Set(changed.filter((p) => !tested(p)).map(stem))
      let mine = (f: string) =>
        touched.has(f) || tested(f) && beside.has(stem(f))
      let own = candidates.filter(mine)
      owned = own
      let consumers = candidates.filter((f) =>
        !mine(f) && (named.get(f) == 0 || whole(f))
      )
      let run = new Set([...own, ...consumers])
      let spent = 0
      // Edited tests first, and the cheapest first, so a run cut short has
      // reached as many as it could.
      let edited = (f: string) => touched.has(f) && tested(f) ? 0 : 1
      for (let file of ranked(own, edited, price)) {
        if (!await unpassed(file.path)) continue
        use(file.path)
        spent += file.cost
      }
      let remaining = consumerBudget == undefined
        ? Infinity
        : Math.max(budget, consumerBudget - spent)
      for (let file of ranked(consumers, rank, price)) {
        if (!await unpassed(file.path)) continue
        if (file.cost > remaining) {
          beyond++
          continue
        }
        use(file.path)
        remaining -= file.cost
        spent += file.cost
      }
      let left = budget - spent
      let rest = candidates.filter((f) => !run.has(f))
      let sharedChanges = new Set(
        kinds.filter((k) =>
          s.reaches(also(k), changed, false, true) ||
          s.reaches(runner, changed, true)
        ),
      )
      for (let file of ranked(rest, rank, cost)) {
        // A whole platform can load edited code without exercising it.
        // Keep tests reaching that code by name or a nearby import.
        if (
          file.cost > Math.max(0, left) ||
          file.rank == Infinity && !sharedChanges.has(kind(file.path))
        ) {
          beyond++
          continue
        }
        if (!await unpassed(file.path)) continue
        kept.add(file.path)
        left -= file.cost
      }
    } else {
      for (let f of candidates) if (await unpassed(f)) kept.add(f)
    }
    // Kept in the order chosen: changed files, then consumers by rank.
    let run = [...kept]
    let typed = sources.filter((f) => !changed || s.reaches([f], changed))
    let roots = [...run.map(root), ...typed]
    return {
      keys,
      run,
      own: owned.filter((f) => kept.has(f)),
      affected: reached,
      sources: typed,
      beyond,
      cases: new Map([...some].filter(([f]) => kept.has(f))),
      reaches: (paths) => s.reaches(roots, paths),
      read: (f) => observed && known[f] == keys.get(f) ? read[f] : undefined,
    }
  } finally {
    await Promise.all(
      [...plans.values()].map((p) => io.remove(p).catch(() => {})),
    )
  }
}

let text = (path: string) => {
  try {
    return io.readTextFileSync(path)
  } catch {
    return undefined
  }
}

/** Whether a change reaches a file, its shared dependencies or its observed
 * reads. Runner dependencies count only when they load unconditionally.
 * `runtime` asks what running the file loads, so type-only imports do not
 * count; and where what it read as it ran is on record (`reads`, empty when
 * it read nothing), neither does an `import()` the record leaves out. A file
 * with no record follows every `import()`. */
export let affected = (
  s: Survey,
  roots: string[],
  runner: string[],
  changed: string[],
  reads?: string[],
  observed: Survey = s,
  runtime = false,
): boolean => {
  let loaded = runtime && !!reads
  return s.reaches(roots, changed, loaded, runtime) ||
    s.reaches(runner, changed, true) ||
    readChange(observed, reads ?? [], changed, loaded, runtime)
}

let inDir = (dir: string, file: string) =>
  dir == '.' ? !file.includes('/') : file.startsWith(`${dir}/`)

let readChange = (
  s: Survey,
  reads: string[],
  changed: string[],
  loaded: boolean,
  runtime: boolean,
): boolean =>
  reads.length > 0 &&
  (s.reaches(reads, changed, loaded, runtime) ||
    reads.some((path) => changed.some((file) => inDir(path, file))))
