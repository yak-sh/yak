import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { type Info, modules } from '@yaks/process/modules'
// Which files a run can leave out: one whose tests all passed, when nothing
// it depends on has changed since. Before it runs, a file depends on its
// module graph, as `deno info` resolves it (a dynamic import of a literal
// specifier included); on every file a module in that graph names beside
// itself (`new URL('./fixture.json', import.meta.url)`); and on what every
// file shares: the runner, the config and lock it runs under, the runtime,
// and whatever the caller adds. A directory a module names is a place (a
// root, a working directory), not what lies in it. That is the file's key.
//
// As it runs, a file reads what no graph can say: a directory it walks, a
// file at a path it computes, a module it asks for by `import()`
// (./reads.ts says how the runner sees them). Each is a dependency too: a
// file's bytes, a directory's listing, a module's whole graph. A pass is kept
// by its proof, the file's key with what each of those holds; a run that
// could not see them keeps the key alone. The passes are kept in a file every
// checkout on the machine shares, so the same sources passing in one worktree
// count in another, and what each file read as it last passed in a file
// beside it.
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from '@yaks/fp'
import { written } from './find.ts'
import {
  append,
  byStatus,
  cache,
  load,
  put,
  seed,
  stores,
  there,
  write,
} from './kept.ts'
import { bare, deciding, exported, member } from './resolves.ts'

export type { Info }

let hex = (data: string | Uint8Array): string =>
  createHash('sha256').update(data).digest('hex')

/** A checkout's paths: its directory, its `file://` base, a path's URL and a
 * specifier's checkout path. */
export type Location = {
  cwd: string
  base: string
  url: (path: string) => string
  rel: (specifier: string) => string
}

// A lookup uses one checkout context; later lookups can use another. Paths
// recur throughout selection and source planning, so normalize each once.
export let location = (cwd: string = system.cwd()): Location => {
  let base = `file://${cwd}/`
  let urls = new Map<string, string>(), paths = new Map<string, string>()
  return {
    cwd,
    base,
    url: (path: string) => {
      if (!urls.has(path)) urls.set(path, new URL(path, base).href)
      return urls.get(path)!
    },
    // A checkout file is relative, an outside file absolute; any other
    // specifier keeps its name.
    rel: (specifier: string) => {
      if (!paths.has(specifier)) {
        paths.set(
          specifier,
          specifier.startsWith(base)
            ? decodeURIComponent(specifier.slice(base.length))
            : specifier.startsWith('file:')
            ? decodeURIComponent(new URL(specifier).pathname)
            : specifier,
        )
      }
      return paths.get(specifier)!
    },
  }
}
let code = (path: string) => /\.[mc]?[jt]sx?$/.test(path)
let data = (path: string) => /\.(?:json|lock|yaml)$/.test(path)

/** The module graph reached from `roots`, checkout paths or URLs, or
 * undefined when deno cannot say (@yaks/process/modules). */
export let graph = (roots: string[]): Promise<Info | undefined> => {
  let { cwd, url } = location()
  return modules(roots.map(url), cwd)
}

/** What a graph's caller can say of a path: what it holds now (`digest`). */
export type Bytes = (path: string) => Promise<string>

// The tokens that can bring a module a dependency: a static, dynamic or
// CommonJS import, a re-export, and the compiler's pragmas. A `from` brings one
// only before its specifier: a property or a comment says the word often.
let IMPORTING =
  /\b(?:import|require)\b|\bfrom(?=\s*['"`])|<reference|@ts-|@jsx/g
let SPECIFIER = /\b(?:import|from|require)\s*\(?\s*(['"`])[^'"`]*\1/g

// Each line holding one of those, found from the word: a pattern anchored at
// every line's start takes twice as long, and a checkout's first run asks of
// every file.
let importLines = (source: string): string[] => {
  let out: string[] = []
  IMPORTING.lastIndex = 0
  while (IMPORTING.test(source)) {
    let from = source.lastIndexOf('\n', IMPORTING.lastIndex - 1) + 1
    let to = source.indexOf('\n', IMPORTING.lastIndex)
    if (to < 0) to = source.length
    out.push(source.slice(from, to))
    IMPORTING.lastIndex = to
  }
  return out
}

/// importing("import a from './a.ts'\nlet x = 1") == importing("import a from './a.ts'\nlet x = 2") -> true
/// importing("import a from './a.ts'") == importing("import a from './b.ts'") -> false
/// importing("// read from disk\nq({ from: 1 })") == importing("// read from RAM\nq({ from: 2 })") -> true
/// importing("await import(\n  './a.ts',\n)") == importing("await import(\n  './b.ts',\n)") -> false
/// importing("import {\n  a,\n} from './a.ts'") == importing("import {\n  a,\n  b,\n} from './a.ts'") -> true
/** What in a module's source decides what deno says it imports: each line
 * holding an import, a re-export, a `require` or a compiler pragma, and each
 * specifier one of those names, however the lines around it break. Two
 * versions of a module alike in these resolve alike. */
export let importing = (source: string): string =>
  [
    ...importLines(source),
    '',
    ...source.match(SPECIFIER)?.map((m) => m.replace(/\s+/g, '')) ?? [],
  ].join('\n')

/** What decides what deno says `path` imports, now: a module's
 * `importing`, any other file's bytes. */
export let said: Bytes = (path) =>
  Promise.try(() => {
    if (!code(path) && !data(path)) return digest(path)
    try {
      if (!code(path)) {
        return hex(deciding(path, io.readTextFileSync(path)))
      }
      return hex(importing(io.readTextFileSync(path)))
    } catch {
      return 'absent'
    }
  })

/** Where what deno said each module imports is kept, by what decides it. */
export let GRAPH: string = `${stores()}/graph-v5.json`

// The configuration a whole graph is resolved under: a change to what it
// decides (./resolves.ts) has every module asked of deno again
// (`remembered`).
let ROOT = [
  'deno.json',
  'deno.lock',
  'package.json',
  'node_modules/.pnpm/lock.yaml',
]

/** What a checkout's graph starts from: the one any checkout under the same
 * root configuration wrote last. A checkout of another revision keeps its
 * own, so checkouts of main and of a branch changing deno.json, run at once,
 * never each find the other's and resolve every module again. */
export let graphSeed = (cwd: string = system.cwd()): string =>
  seed(
    'graphs',
    [
      `v${VERSION}`,
      ...ROOT.map((f) => {
        try {
          return hex(deciding(f, io.readTextFileSync(`${cwd}/${f}`)))
        } catch {
          return 'absent'
        }
      }),
    ].join('\n'),
  )

/** Where what each file of the checkout held, as last read, is kept by the
 * file's status (`survey`). */
export let FACTS: string = `${stores()}/facts-v6.json`

// What the store keeps of a module: what `Info` reads, without the source
// spans and sizes deno says beside it, by what decides its imports (`said`).
let VERSION = 6
type Module = Info['modules'][number]
type Kept = {
  version: number
  deno: string
  configs: Record<string, string>
  modules: Record<string, { digest: string; module: Module }>
  redirects: Record<string, string>
  npmPackages: NonNullable<Info['npmPackages']>
}

let empty = (): Kept => ({
  version: VERSION,
  deno: system.runtimeVersion,
  configs: {},
  modules: {},
  redirects: {},
  npmPackages: {},
})

// The store names each specifier once, and each module by places in that
// list: a graph names a module from every module importing it, and written
// out each time it was four times as long, and as slow to parse.
type Row = [
  specifier: number,
  digest: string,
  local: number,
  kind: string,
  mediaType: string,
  npmPackage: number,
  // Each dependency's specifier, code, type and whether it is dynamic.
  dependencies: number[] | null,
]
type Packed = Omit<Kept, 'modules'> & { ids: string[]; modules: Row[] }

let pack = ({ modules, ...kept }: Kept): Packed => {
  let ids: string[] = [], at = new Map<string, number>()
  let id = (name?: string) => {
    if (name == null) return -1
    let n = at.get(name)
    if (n == null) at.set(name, n = ids.push(name) - 1)
    return n
  }
  let rows = Object.entries(modules).map(([s, { digest, module: m }]): Row => [
    id(s),
    digest,
    id(m.local),
    m.kind ?? '',
    m.mediaType ?? '',
    id(m.npmPackage),
    m.dependencies?.flatMap((d) => [
      id(d.specifier),
      id(d.code?.specifier),
      id(d.type?.specifier),
      d.isDynamic ? 1 : 0,
    ]) ?? null,
  ])
  return { ...kept, ids, modules: rows }
}

let unpack = ({ ids, modules, ...kept }: Packed): Kept => ({
  ...kept,
  modules: Object.fromEntries(
    modules.map(([s, digest, local, kind, mediaType, npm, deps]) => {
      let specifier = ids[s]
      let module = {
        specifier,
        ...local >= 0 && { local: ids[local] },
        ...kind && { kind },
        ...mediaType && { mediaType },
        ...npm >= 0 && { npmPackage: ids[npm] },
      } as Module
      if (deps) {
        module.dependencies = []
        for (let i = 0; i < deps.length; i += 4) {
          let [said, code, type] = [deps[i], deps[i + 1], deps[i + 2]]
          module.dependencies.push({
            ...said >= 0 && { specifier: ids[said] },
            ...code >= 0 && { code: { specifier: ids[code] } },
            ...type >= 0 && { type: { specifier: ids[type] } },
            ...deps[i + 3] && { isDynamic: true },
          })
        }
      }
      return [specifier, { digest, module }]
    }),
  ),
})

let configuration = async (kept: Kept, bytes: Bytes) =>
  (await Promise.all(
    Object.entries(kept.configs).sort().map(
      async ([path, was]) => {
        let now = await bytes(path)
        return now == was ? [] : [[path, now]]
      },
    ),
  )).flat()

let current = (kept: Kept) =>
  kept.version == VERSION && kept.deno == system.runtimeVersion

let slim = (m: Module): Module => ({
  specifier: m.specifier,
  ...m.local && { local: m.local },
  ...m.kind && { kind: m.kind },
  ...m.mediaType && { mediaType: m.mediaType },
  ...m.npmPackage && { npmPackage: m.npmPackage },
  ...m.dependencies && {
    dependencies: m.dependencies.map((d) => ({
      ...d.specifier && { specifier: d.specifier },
      ...d.code?.specifier && { code: { specifier: d.code.specifier } },
      ...d.type?.specifier && { type: { specifier: d.type.specifier } },
      ...d.isDynamic && { isDynamic: true },
    })),
  },
})

// A module without its links to what a process writes beside a page while it
// runs. Deno resolves a template import, as of `./${name}.ts`, to every file
// there it could name, and those are gone once their process ends.
let lasting = (m: Module): Module => {
  let passing = (s?: string) =>
    !!s && !!written(s.slice(s.lastIndexOf('/') + 1))
  return m.dependencies?.some((d) => passing(d.code?.specifier))
    ? {
      ...m,
      dependencies: m.dependencies.filter((d) => !passing(d.code?.specifier)),
    }
    : m
}

let CONFIGS = ['deno.json', 'deno.jsonc', 'package.json']

/** What may resolve the modules at `paths`: the lock, the npm tree's (what
 * pnpm last installed, or absent before it has: a workspace package then
 * resolves outside the checkout), and each config (`deno.json`, `deno.jsonc`,
 * `package.json`) in their directories and those above them, up to the
 * checkout's, whether there or not. */
let configs = (paths: string[]) => {
  let dirs = new Set<string>(['.'])
  for (let p of paths) {
    if (p.startsWith('/')) continue
    for (let at = p.lastIndexOf('/'); at > 0; at = p.lastIndexOf('/', at - 1)) {
      if (dirs.has(p.slice(0, at))) break
      dirs.add(p.slice(0, at))
    }
  }
  return [
    'deno.lock',
    'node_modules/.pnpm/lock.yaml',
    ...[...dirs].flatMap((d) => CONFIGS.map((f) => d == '.' ? f : `${d}/${f}`)),
  ]
}

// Selection and source checks may consult one cache together. A following
// lookup reads after publication, then validates its own context and bytes;
// no resolved graph is kept in process or substituted for that validation.
let refreshing = new Map<string, Promise<void>>()
let refresh = async <T>(key: string, read: () => Promise<T>): Promise<T> => {
  let before = refreshing.get(key)
  let turn = Promise.withResolvers<void>()
  refreshing.set(key, turn.promise)
  try {
    await before
    return await read()
  } finally {
    turn.resolve()
    if (refreshing.get(key) === turn.promise) refreshing.delete(key)
  }
}

// Roots asked of deno at once, and how many asks may run together.
let SHARE = 500, ASKS = 4

/// shares(['a', 'b', 'c'], 2) -> [['a', 'b'], ['c']]
/// shares(['a', 'b', 'c', 'd', 'e'], 1, 2) -> [['a', 'b', 'c'], ['d', 'e']]
/** `all` in order, in as many parts of about `size` as `most` allows. */
export let shares = (all: string[], size = SHARE, most = ASKS): string[][] => {
  let n = Math.min(most, Math.ceil(all.length / size))
  let each = Math.ceil(all.length / n)
  return Array.from(
    { length: n },
    (_, i) => all.slice(i * each, (i + 1) * each),
  )
}

// Drops what a changed `config` may resolve otherwise now: the modules under
// its directory, and those naming its package by a specifier that its exports
// no longer send where it went.
let prune = (kept: Kept, config: string, { url }: Location) => {
  let dir = url(config.slice(0, config.lastIndexOf('/') + 1))
  let pkg: { name?: string } = config.endsWith('/package.json')
    ? json(config) ?? {}
    : {}
  let now = new Map(exported(pkg, dir))
  let names = (s: string) => s == pkg.name || s.startsWith(`${pkg.name}/`)
  for (let [s, { module }] of Object.entries(kept.modules)) {
    let moved = module.dependencies?.some(({ specifier: said, code: to }) =>
      said && bare(said) && (to?.specifier?.startsWith(dir) || names(said)) &&
      now.get(said) != to?.specifier
    )
    if (moved || s.startsWith(dir)) delete kept.modules[s]
  }
}

let json = (path: string) => {
  try {
    return JSON.parse(io.readTextFileSync(path))
  } catch {
    return undefined
  }
}

// A page's plan (./load.ts `plan`): a module of plain imports, one a line.
let PLAN = /\.plan\.\d+\.example\.ts$/

// Says what a page's plan imports from what deno said before: a relative path
// from its directory, a workspace package by its exports, any other name as
// a module under the same manifest resolved it. Nothing when one of them is
// none of these, which is deno's to say.
let planned = (kept: Kept, { url, rel }: Location) => {
  let held = (c: string) => (kept.configs[c] ?? 'absent') != 'absent'
  let homes = new Map<string, string>()
  let home = (path: string): string => {
    let dir = path.slice(0, Math.max(0, path.lastIndexOf('/')))
    if (!homes.has(dir)) {
      homes.set(
        dir,
        !dir || CONFIGS.some((f) => held(`${dir}/${f}`)) ? dir : home(dir),
      )
    }
    return homes.get(dir)!
  }
  let workspaces: string[] = json('package.json')?.workspaces ?? []
  let sent = new Map(
    Object.keys(kept.configs).flatMap((c) => {
      let dir = c.endsWith('/package.json') ? c.slice(0, -13) : ''
      return dir && held(c) && member(workspaces, dir)
        ? exported(json(c) ?? {}, url(`${dir}/`))
        : []
    }),
  )
  // How each manifest's modules resolved a name, and the types of a target.
  let before = new Map<string, string>(), types = new Map<string, string>()
  for (let [s, { module }] of Object.entries(kept.modules)) {
    if (!s.startsWith('file:') || written(s.slice(s.lastIndexOf('/') + 1))) {
      continue
    }
    for (let { specifier, code: to, type } of module.dependencies ?? []) {
      if (!specifier || !to?.specifier) continue
      if (bare(specifier)) {
        before.set(`${home(rel(s))} ${specifier}`, to.specifier)
      }
      if (type?.specifier) types.set(to.specifier, type.specifier)
    }
  }
  return (path: string): Module | undefined => {
    if (configs([path]).some((c) => !(c in kept.configs))) return
    // Deno lists every file a template import could name, so a module can
    // import a plan since removed: a module of nothing, as deno says one.
    if (!there(path)) return { specifier: url(path) }
    let specifiers = [
      ...io.readTextFileSync(path).matchAll(/^import (".*")$/gm),
    ].map((m) => JSON.parse(m[1]) as string)
    let dependencies = specifiers.map((specifier) => {
      let to = /^\.{0,2}\//.test(specifier)
        ? new URL(specifier, url(path)).href
        : sent.get(specifier) ?? before.get(`${home(path)} ${specifier}`)
      let type = to && types.get(to)
      return {
        specifier,
        ...to && { code: { specifier: to } },
        ...type && { type: { specifier: type } },
      }
    })
    if (dependencies.some((d) => !d.code)) return
    return {
      specifier: url(path),
      local: resolve(path),
      kind: 'esm',
      mediaType: 'TypeScript',
      dependencies,
    }
  }
}

/**
 * `info` (`deno info`), asked only of what changed: each module deno said
 * before is kept by what decides what it imports (`said`: its import lines,
 * not the rest of its bytes), and while those and the configs and lock
 * resolving it hold, what it imports is what deno said then. A module whose
 * imports changed, or never seen, is asked again, with what it reaches, and
 * so is one that a package's changed manifest may resolve otherwise; only a
 * change to the root configuration asks of every module. What a page's plan
 * imports is said from the rest (`planned`). A long ask goes in parts, each
 * kept as it comes, so a run its deadline ends leaves the next one less. The
 * store names a checkout's files from the checkout, and the examples a
 * process writes beside a page (./load.ts `beside`) without its pid, so
 * every checkout and run shares it; the checkout's store is written once,
 * and the seed is the same file.
 */
export let remembered = (
  info: (roots: string[]) => Promise<Info | undefined> = graph,
  store = GRAPH,
  seed?: string,
) =>
async (roots: string[], bytes: Bytes = said): Promise<Info | undefined> => {
  let where = location(), { cwd, base, url, rel } = where
  return await refresh(`${base} ${url(store)}`, async () => {
    let here = `${cwd}/`, pid = `.${system.pid}.example.`
    let load = (from: string): Kept | undefined => {
      try {
        return unpack(JSON.parse(
          io.readTextFileSync(from).replaceAll('<checkout>/', here)
            .replaceAll('.<pid>.example.', pid),
        ))
      } catch { /* none kept */ }
    }
    // The configs that changed since a graph was kept, or nothing when it
    // cannot be gone on from: one of those is the root's.
    let moved = async (kept?: Kept) => {
      if (!kept || !current(kept)) return
      let changes = await configuration(kept, bytes)
      return changes.some(([c]) => !c.includes('/') || ROOT.includes(c))
        ? undefined
        : changes
    }
    // The shared graph this checkout goes on from and adds to, and how its
    // configs differ from those it was kept under.
    let sharing = async (seed: string) => {
      let shared = seed, saved = load(seed)
      let changes = await moved(saved)
      // Two worktrees can share lockfiles while a member's package.json
      // differs. Share each resolution separately so they keep their graphs.
      if (changes?.length) {
        shared = `${seed}.${hex(JSON.stringify(changes)).slice(0, 16)}.json`
        let same = load(shared)
        if ((await moved(same))?.length == 0) {
          saved = same
          changes = []
        }
      }
      return { shared, saved, changes }
    }
    let saved = load(store)
    let changes = await moved(saved)
    let shared: string | undefined
    if (!changes && seed) {
      ;({ shared, saved, changes } = await sharing(seed))
    }
    let whole = !changes
    let kept = whole ? empty() : saved!
    let fresh = !!changes?.length
    for (let [c, now] of changes ?? []) {
      prune(kept, c, where)
      kept.configs[c] = now
    }
    let file = (s: string) => s.startsWith('file:')
    let now = (s: string) => file(s) ? bytes(rel(s)) : Promise.resolve('')
    let at = (s: string) => kept.redirects[s] ?? s
    // Walked a wave at a time, each wave's bytes read together.
    let reached = new Map<string, Module>()
    let seen = new Set<string>(), stale = new Set<string>()
    let plans: ReturnType<typeof planned> | undefined
    let wave = whole ? [] : roots.map((r) => at(url(r)))
    while (wave.length) {
      wave = [...new Set(wave)].filter((s) => !seen.has(s))
      for (let s of wave) seen.add(s)
      let digests = await Promise.all(wave.map(now))
      let next: string[] = []
      for (let [i, s] of wave.entries()) {
        let k = kept.modules[s]
        if (!k && !file(s)) whole = true
        if (k?.digest != digests[i] && PLAN.test(s)) {
          let module = (plans ??= planned(kept, where))(rel(s))
          if (module) {
            k = kept.modules[s] = { digest: digests[i], module }
            fresh = true
          }
        }
        if (!k || k.digest != digests[i]) {
          stale.add(rel(s))
          continue
        }
        reached.set(s, k.module)
        for (let d of k.module.dependencies ?? []) {
          for (let to of [d.code?.specifier, d.type?.specifier]) {
            if (to) next.push(at(to))
          }
        }
      }
      wave = next
    }
    if (whole) {
      kept = empty()
      stale = new Set(roots)
    }
    let save = () =>
      put(
        JSON.stringify(pack(kept)).replaceAll(here, '<checkout>/')
          .replaceAll(pid, '.<pid>.example.'),
        store,
        shared,
      )
    let learn = async (said: Info) => {
      let digests = await Promise.all(said.modules.map((m) => now(m.specifier)))
      let local = said.modules.map((m) => m.specifier).filter(file).map(rel)
      let unseen = configs(local).filter((c) => !(c in kept.configs))
      let found = await Promise.all(unseen.map(bytes))
      for (let [i, m] of said.modules.map(lasting).entries()) {
        reached.set(m.specifier, m)
        kept.modules[m.specifier] = { digest: digests[i], module: slim(m) }
      }
      Object.assign(kept.redirects, said.redirects)
      Object.assign(kept.npmPackages, said.npmPackages)
      for (let [i, c] of unseen.entries()) kept.configs[c] = found[i]
      save()
    }
    if (stale.size) {
      // What a warm checkout asks of deno, a new one would ask again.
      if (seed) shared ??= (await sharing(seed)).shared
      let answers = await Promise.all(
        shares([...stale]).map(async (part) => {
          let said = await info(part)
          if (said) await learn(said)
          return !!said
        }),
      )
      if (answers.includes(false)) return undefined
    } else if (fresh) save()
    let modules = new Map<string, Module>()
    let visit = roots.map((r) => at(url(r)))
    while (visit.length) {
      let s = visit.pop()!
      if (modules.has(s)) continue
      let m = reached.get(s)
      if (!m) continue
      modules.set(s, m)
      for (let d of m.dependencies ?? []) {
        for (let to of [d.code?.specifier, d.type?.specifier]) {
          if (to) visit.push(at(to))
        }
      }
    }
    // Deno's npm table is the lock's resolution context, including packages
    // outside these modules. Keep it whole, as Deno reports it.
    return {
      modules: [...modules.values()],
      redirects: kept.redirects,
      npmPackages: kept.npmPackages,
    }
  })
}

/// named("new URL('./a.json', import.meta.url)", 'x/t_test.ts') -> ['x/a.json']
/// named("new URL('../', import.meta.url)", 'x/y/t_test.ts') -> ['x']
/// named("new URL('../..', import.meta.url)", 'x/y/t_test.ts') -> ['.']
/// named("// new URL('./a.json', import.meta.url)", 'x/t_test.ts') -> []
/// named("Deno.readTextFileSync('fixtures/a.json')", 'x/t_test.ts') -> ['fixtures/a.json']
/** Files a module names with a module-relative URL or a literal Deno read
 * path. Computed paths are observed in the runtime. */
export let named = (
  source: string,
  path: string,
  { cwd, url, rel }: Location = location(),
): string[] => {
  // Most files hold neither, and stripping their comments to say so costs more.
  if (!/import\.meta\.url|\bDeno\./.test(source)) return []
  let text = source.replace(/^\s*(\/\/|\/\*|\*).*$/gm, '')
  let urls = text.matchAll(
    /new URL\(\s*(['"])([^'"]+)\1,\s*import\.meta\.url\s*\)/g,
  )
  let reads = text.matchAll(
    /\bDeno\.(?:read(?:Text)?File|open)(?:Sync)?\(\s*(['"])([^'"\\\n]+)\1\s*[,)]/g,
  )
  return [
    ...new Set([
      ...Array.from(urls, ([, , name]) => new URL(name, url(path)).href),
      ...Array.from(
        reads,
        ([, , name]) => pathToFileURL(resolve(cwd, name)).href,
      ),
    ].map((at) => rel(at).replace(/\/$/, '') || '.')),
  ]
}

/** What a path holds now: a file's bytes, a directory's listing (each entry's
 * name, a directory's ending in `/`, but for what the runner writes beside a
 * page while it is keyed or loads), or nothing. A directory a module only
 * names is a `place`, whatever lies in it. */
export let digest = (path: string, place = false): Promise<string> =>
  Promise.try(() => {
    let info
    try {
      info = io.statSync(path)
    } catch {
      return 'absent'
    }
    if (info.isFile) return hex(io.readFileSync(path))
    if (place) return 'place'
    let names: string[] = []
    for (let e of io.readDirSync(path)) {
      if (!written(e.name)) names.push(e.isDirectory ? `${e.name}/` : e.name)
    }
    return hex(names.sort().join('\n'))
  })

/// let next = new Map([['a', ['b']], ['b', ['a']], ['c', ['a']], ['d', []]])
/// let s = seal(next, (n) => n)
/// s.get('a') == s.get('b') -> true
/// s.get('c') == s.get('a') -> false
/// s.get('c') == seal(next, (n) => n == 'b' ? 'B' : n).get('c') -> false
/// s.get('d') == seal(next, (n) => n == 'b' ? 'B' : n).get('d') -> true
/**
 * Each node's seal: a digest of what it is (`own`) and of every node it
 * reaches through `next`, so a change to any of those changes it. Nodes in a
 * cycle reach each other, and share one; a seal is made of the seals of the
 * cycles a node's own reaches (Tarjan's strongly connected components, which
 * come last first), so a graph is sealed in one pass however many roots
 * share it.
 */
export let seal = (
  next: Map<string, string[]>,
  own: (node: string) => string,
): Map<string, string> => {
  let index = new Map<string, number>(), low = new Map<string, number>()
  let stack: string[] = [], on = new Set<string>()
  let sealed = new Map<string, string>()
  let enter = (v: string) => {
    index.set(v, index.size)
    low.set(v, index.get(v)!)
    stack.push(v)
    on.add(v)
  }
  // A cycle closed at `v`: everything above it on the stack.
  let close = (v: string) => {
    let members: string[] = []
    let w
    do {
      w = stack.pop()!
      on.delete(w)
      members.push(w)
    } while (w != v)
    let inside = new Set(members)
    let beyond = new Set(
      members.flatMap((m) => next.get(m) ?? []).filter((n) => !inside.has(n))
        .map((n) => sealed.get(n)!),
    )
    let s = hex([...members.map(own).sort(), '', ...[...beyond].sort()].join(
      '\n',
    ))
    for (let m of members) sealed.set(m, s)
  }
  for (let start of next.keys()) {
    if (index.has(start)) continue
    enter(start)
    let work: [string, number][] = [[start, 0]]
    while (work.length) {
      let top = work.at(-1)!
      let [v, i] = top
      let out = next.get(v) ?? []
      if (i < out.length) {
        top[1]++
        let w = out[i]
        if (!index.has(w)) {
          enter(w)
          work.push([w, 0])
        } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!))
        continue
      }
      work.pop()
      let up = work.at(-1)?.[0]
      if (up) low.set(up, Math.min(low.get(up)!, low.get(v)!))
      if (low.get(v) == index.get(v)) close(v)
    }
  }
  return sealed
}

/** What a run knows of some paths and everything they reach, each file read
 * once: what a path holds now (`of`: a code module's seal, else its `digest`,
 * a directory its listing), what a module is with only what loads with it
 * (`loads`: its seal without what it imports only when it asks, by a literal
 * `import('…')`), and the seals of what a module imports (`next`). A file of
 * data is its bytes whether or not a module there imports it (a config read
 * as JSON), so it holds the same in every survey. A file's `distance` from a
 * change is the imports between them, never through a module wider than
 * `WIDE`; given each path's package (`owner`), a file of a changed package
 * is 0 when changes in that package reach it, and 1 otherwise. A file
 * importing a changed package from another is at most 1. `distance` follows
 * runtime imports by default; `false` includes type-only imports. */
export type Survey = {
  // Exact resolution metadata from this snapshot. Inputs regenerated after
  // it was taken must still hold; unknown roots need a fresh resolution.
  info: (roots: string[], refreshed?: string[]) => Promise<Info | undefined>
  // What a path holds as the survey read it (`digest`), read now if it
  // never did.
  bytes: Bytes
  // What decides what deno says a path imports (`said`), as the survey read
  // it.
  said: Bytes
  of: (path: string, runtime?: boolean) => Promise<string>
  loads: (path: string) => Promise<string>
  // The paths loading a module as they load, itself among them.
  loaders: (module: string) => Set<string>
  next: (path: string, runtime?: boolean) => string[]
  reaches: (
    roots: string[],
    changed: string[],
    loaded?: boolean,
    runtime?: boolean,
  ) => boolean
  distance: (
    changed: string[],
    owner?: (path: string) => string | undefined,
    runtime?: boolean,
  ) => (root: string) => number
}

/** How many modules a module may load and still say something about what its
 * importers depend on. Past it, a module composes a whole platform (a kernel,
 * a test fixture over one): nearly every change reaches its importers, so that
 * path does not make them relevant to the change. */
export const WIDE = 200

// What `survey` keeps of a file: its digest, the files it names, what it
// and what decides its imports (`said`).
type Fact = {
  digest: string
  names: string[]
  imports: string
}

/** The survey of `paths`, their modules' graph from `info` (`deno info`), or
 * undefined when it cannot say what they import. Given a `store`, what each
 * file among them and their modules held is kept there by the file's status
 * (./kept.ts `byStatus`). */
export let survey = async (
  paths: string[],
  info: (roots: string[], bytes: Bytes) => Promise<Info | undefined> =
    remembered(graph, GRAPH, graphSeed()),
  store?: string,
): Promise<Survey | undefined> => {
  let where = location(), { url, rel } = where
  let known = byStatus<Fact>(store)
  let aliases = new Map<string, string[]>()
  let link = (path: string) => {
    let target = rel(
      pathToFileURL(resolve(dirname(path), io.readLinkSync(path))).href,
    )
    let names = aliases.get(target) ?? []
    names.push(path)
    aliases.set(target, names)
  }
  // A file that is no module of code: it names and imports nothing.
  let bare = (digest: string, imports = digest): Fact => ({
    digest,
    names: [],
    imports,
  })
  let look = (path: string): Promise<Fact> => {
    let s
    try {
      s = io.lstatSync(path)
      if (s.isSymlink) {
        link(path)
        s = io.statSync(path)
      }
    } catch {
      return Promise.resolve(bare('absent'))
    }
    if (!s.isFile) return Promise.resolve(bare('place'))
    return Promise.resolve(known.of(path, s, () => {
      let bytes = io.readFileSync(path)
      let digest = hex(bytes)
      if (!code(path) && !data(path)) {
        return bare(digest)
      }
      let text = new TextDecoder().decode(bytes)
      if (!code(path)) return bare(digest, hex(deciding(path, text)))
      return {
        digest,
        names: named(text, path, where),
        imports: hex(importing(text)),
      }
    }))
  }
  // What each file is and names: read once for the lot.
  let facts = new Map<string, Promise<Fact>>()
  let fact = (path: string) => {
    if (!facts.has(path)) facts.set(path, look(path))
    return facts.get(path)!
  }
  await Promise.all(paths.map(fact))
  let roots = [...new Set(paths.filter(code))]
  let found = roots.length
    ? await info(roots, async (p) => (await fact(p)).imports)
    : { modules: [], redirects: {} }
  if (!found) return undefined
  let { redirects } = found
  let at = (s: string) => redirects[s] ?? s
  let modules = new Map(found.modules.map((m) => [m.specifier, m]))
  let local = found.modules.filter((m) => m.specifier.startsWith('file:'))
  await Promise.all(local.map((m) => fact(rel(m.specifier))))
  // A node is a module, by its specifier, or a file a module names that is
  // none, by its path. A remote module is its versioned specifier.
  let next = new Map<string, string[]>()
  let still = new Map<string, string[]>()
  let runtime = new Map<string, string[]>()
  // The modules naming files, and the files each names.
  let naming = new Map<string, string[]>()
  let own = new Map<string, string>()
  for (let m of local) {
    let path = rel(m.specifier)
    let { digest: d, names } = await fact(path)
    own.set(m.specifier, `${path} ${d}`)
    let deps = (m.dependencies ?? []).flatMap((d) =>
      [d.code?.specifier, d.type?.specifier].flatMap((specifier) =>
        specifier
          ? [{
            to: at(specifier),
            asked: d.isDynamic,
            typed: specifier != d.code?.specifier,
          }]
          : []
      )
    )
    // A literal file reference depends on the named bytes. Keep this edge
    // even when another root imports that same file as a module.
    for (let n of names) {
      own.set(n, `${n} ${(await fact(n)).digest}`)
      next.set(n, [])
    }
    if (names.length) naming.set(m.specifier, names)
    next.set(m.specifier, [...deps.map((d) => d.to), ...names])
    runtime.set(m.specifier, [
      ...deps.flatMap((d) => d.typed ? [] : [d.to]),
      ...names,
    ])
    still.set(m.specifier, [
      ...deps.flatMap((d) => d.asked || d.typed ? [] : [d.to]),
      ...names,
    ])
  }
  for (let m of found.modules) {
    if (!next.has(m.specifier)) next.set(m.specifier, [])
  }
  for (let targets of [...next.values()]) {
    for (let t of targets) if (!next.has(t)) next.set(t, [])
  }
  // Reads and imports may name a symlink while Git names the changed target.
  let changedNodes = (changed: string[]) => {
    let paths = new Set(changed)
    for (let p of paths) {
      for (let alias of aliases.get(p) ?? []) paths.add(alias)
    }
    return [...paths].flatMap((p) => [p, at(url(p))])
  }
  known.save((path) => !facts.has(path))
  let mine = (n: string) => own.get(n) ?? n
  // Sealed when first asked: a survey asked only what reaches what never is.
  let seals = once(() => seal(next, mine))
  let executed = once(() =>
    seal(new Map([...next].map(([n]) => [n, runtime.get(n) ?? []])), mine)
  )
  let held = new Map<string, Promise<string>>()
  let reverse = new Map<Map<string, string[]>, Map<string, string[]>>()
  let incoming = (edges: Map<string, string[]>) => {
    if (!reverse.has(edges)) {
      let back = new Map<string, string[]>()
      for (let [from, targets] of edges) {
        for (let to of targets) {
          let parents = back.get(to) ?? []
          parents.push(from)
          back.set(to, parents)
        }
      }
      reverse.set(edges, back)
    }
    return reverse.get(edges)!
  }
  let closures = new Map<string, Set<string>>()
  // Whether a module loads more than `WIDE` others. The walk stops past
  // `WIDE`: a whole platform is thousands of modules, and its importers are
  // hundreds, each asking.
  let wides = new Map<string, boolean>()
  let wide = (node: string, run: boolean) => {
    let key = `${run} ${node}`, edges = run ? runtime : next
    if (!wides.has(key)) {
      let seen = new Set([node])
      let go = [node]
      while (go.length && seen.size <= WIDE) {
        for (let n of edges.get(go.pop()!) ?? []) {
          if (seen.has(n)) continue
          seen.add(n)
          go.push(n)
        }
      }
      wides.set(key, seen.size > WIDE)
    }
    return wides.get(key)!
  }
  // Every node that reaches a changed one. A file a module names may run
  // where no record of its `import()`s is kept, as a subprocess or a worker
  // does, so what loads with a module still counts all a named file imports.
  let closure = (
    changed: string[],
    loaded: boolean,
    run: boolean,
  ): Set<string> => {
    let cache = JSON.stringify([loaded, run, changed])
    let held = closures.get(cache)
    if (held) return held
    let edges = incoming(loaded ? still : run ? runtime : next)
    let seen = new Set<string>()
    let visit = changedNodes(changed)
    if (loaded && run) {
      let ran = closure(changed, false, true)
      for (let [m, names] of naming) {
        if (names.some((n) => ran.has(n) || ran.has(at(url(n))))) visit.push(m)
      }
    }
    while (visit.length) {
      let node = visit.pop()!
      if (seen.has(node)) continue
      seen.add(node)
      visit.push(...edges.get(node) ?? [])
    }
    closures.set(cache, seen)
    return seen
  }
  return {
    info: async (roots, refreshed = []) => {
      let reached = new Map<string, Module>()
      let visit = roots.map((r) => at(url(r)))
      while (visit.length) {
        let s = visit.pop()!
        if (reached.has(s)) continue
        let m = modules.get(s)
        if (!m) return undefined
        reached.set(s, m)
        for (let d of m.dependencies ?? []) {
          for (let to of [d.code?.specifier, d.type?.specifier]) {
            if (to) visit.push(at(to))
          }
        }
      }
      for (let path of refreshed) {
        if (!reached.has(url(path))) continue
        if (
          await facts.get(path)?.then((f) => f.digest) !=
            await digest(path, true)
        ) {
          return undefined
        }
      }
      return {
        modules: [...reached.values()],
        redirects,
        npmPackages: found.npmPackages,
      }
    },
    bytes: (path) =>
      fact(path).then((f) => f.digest == 'place' ? digest(path) : f.digest),
    said: (path) =>
      fact(path).then((f) => f.digest == 'place' ? digest(path) : f.imports),
    of: (path, run = false) => {
      let key = `${run} ${path}`
      if (!held.has(key)) {
        let s = code(path) && next.has(at(url(path))) &&
          (run ? executed : seals)().get(at(url(path)))
        // A file surveyed is as it was read; a directory, its listing now.
        held.set(
          key,
          s ? Promise.resolve(s) : (facts.get(path) ?? Promise.resolve())
            .then((f) => f && f.digest != 'place' ? f.digest : digest(path)),
        )
      }
      return held.get(key)!
    },
    loads: (path) => {
      let root = at(url(path))
      if (!code(path) || !next.has(root)) return digest(path)
      let reached = new Set<string>()
      let go = [root]
      while (go.length) {
        let n = go.pop()!
        if (reached.has(n)) continue
        reached.add(n)
        go.push(...still.get(n) ?? [])
      }
      return Promise.resolve(hex([...reached].map(mine).sort().join('\n')))
    },
    loaders: (module) => {
      let edges = incoming(still)
      let reached = new Set<string>()
      let visit = changedNodes([module])
      while (visit.length) {
        let node = visit.pop()!
        if (reached.has(node)) continue
        reached.add(node)
        visit.push(...edges.get(node) ?? [])
      }
      return new Set(
        [...reached].map((n) => n.startsWith('file:') ? rel(n) : n),
      )
    },
    reaches: (roots, changed, loaded = false, run = false) => {
      let reached = closure(changed, loaded, run)
      return roots.some((p) => reached.has(p) || reached.has(at(url(p))))
    },
    distance: (changed, owner = () => undefined, run = true) => {
      let deps = run ? runtime : next, edges = incoming(deps)
      let walk = (paths: string[]) => {
        let far = new Map<string, number>()
        for (let p of changedNodes(paths)) far.set(p, 0)
        for (let node of far.keys()) {
          let d = far.get(node)!
          if (d && wide(node, run)) continue
          for (let from of edges.get(node) ?? []) {
            if (!far.has(from)) far.set(from, d + 1)
          }
        }
        return far
      }
      let far = walk(changed)
      let homes = [...new Set(changed.map(owner).filter(Boolean))]
      let mine = new Map(
        homes.map((
          home,
        ) => [home, walk(changed.filter((p) => owner(p) == home))]),
      )
      return (root) => {
        let d = Math.min(
          far.get(root) ?? Infinity,
          far.get(at(url(root))) ?? Infinity,
        )
        let home = owner(root)
        let own = home && mine.get(home)
        if (own) return own.has(root) || own.has(at(url(root))) ? 0 : 1
        let uses = (deps.get(at(url(root))) ?? []).some((n) => {
          let to = owner(rel(n))
          return to && to != home && mine.has(to)
        })
        return uses ? Math.min(d, 1) : d
      }
    },
    next: (
      path,
      run = false,
    ) => (((run ? runtime : next).get(at(url(path))) ?? []).map((n) =>
      (run ? executed : seals)().get(n)!
    )),
  }
}

/** What every file of a kind shares: `salt`, the runtime's version, what
 * each of `also` holds, and the modules of the `runner` running them, each
 * with what loads with it: the modules it imports only when it asks, for
 * some other file's sake, are that file's to depend on. */
export let shared = async (
  s: Survey,
  also: string[],
  salt = '',
  runner: string[] = [],
): Promise<string> =>
  hex(
    [
      `${system.runtimeVersion} ${salt}`,
      ...(await Promise.all([
        ...also.map(async (p) => `${p} ${await s.of(p)}`),
        ...runner.map(async (p) => `${p} loads ${await s.loads(p)}`),
      ])).sort(),
    ].join('\n'),
  )

/** A file's key: `common` (what it shares with its kind), its name, and what
 * it is and reaches. A root standing for another file, `name` (an example
 * page's plan module stands for the page), is that file's: what the root
 * imports, and the page, not the root itself. */
export let key = async (
  s: Survey,
  common: string,
  root: string,
  name = root,
  runtime = false,
): Promise<string> =>
  hex(
    [
      common,
      name,
      ...name == root
        ? [await s.of(root, runtime)]
        : [...s.next(root, runtime), await s.of(name, runtime)].sort(),
    ].join('\n'),
  )

/** The pass a file is kept by: its key, and what each path it read as it ran
 * holds now. A run that could not see what it read keeps the key alone,
 * which no proof of a run that could ever matches. */
export let proof = async (
  s: Survey,
  key: string,
  reads?: string[],
  runtime = false,
): Promise<string> =>
  reads
    ? hex(
      [
        key,
        ...(await Promise.all(
          reads.map(async (p) => `${p} ${await s.of(p, runtime)}`),
        )).sort(),
      ].join('\n'),
    )
    : key

/** Where passes are kept, by proof, for every checkout on this machine: a
 * proof a line, the newest last. */
export let STORE: string = `${cache}/yak/tests-passed.log`

/** Where what each file read as it last passed is kept, beside them. */
export let READS: string = `${cache}/yak/tests-reads-v3.json`

// Enough passes for every file of many checkouts; the oldest go first.
let KEEP = 100_000
// A proof's line: a digest in hex, and its end.
let LINE = 65

let held = (store: string): string => {
  try {
    return io.readTextFileSync(store)
  } catch {
    return ''
  }
}
let proofs = (store: string): string[] =>
  held(store).split('\n').filter(Boolean)

// A set of the store's lines costs as much as about a hundred searches of its
// text, and a run of a few files asks only a few.
let SEARCHES = 32

/** The passes kept, asked one proof at a time. */
export let passed = (store = STORE): { has: (proof: string) => boolean } => {
  let text = held(store), asked = 0
  let all: Set<string> | undefined
  return {
    has: (proof) =>
      !all && ++asked <= SEARCHES
        // A whole line: the first, or one after another's end.
        ? text.startsWith(`${proof}\n`) || text.includes(`\n${proof}\n`)
        : (all ??= new Set(text.split('\n'))).has(proof),
  }
}

/** Adds passes made now to what the store holds. A run appends only its
 * own, so runs adding at once keep each other's; a store grown past twice
 * `keep` lines is cut to the newest `keep`. */
export let remember = (
  made: string[],
  store = STORE,
  keep = KEEP,
): void => {
  if (!made.length) return
  append(made.map((k) => `${k}\n`).join(''), store)
  if (io.statSync(store).size > 2 * keep * LINE) {
    save([...new Set(proofs(store).reverse())].slice(0, keep).reverse(), store)
  }
}

// The reads store names each path once, and each file's reads by their
// place in that list: files share most of what they read. A file's key as it
// passed is kept beside its reads, where its run knew it.
type Reads = {
  paths?: string[]
  files?: Record<string, number[]>
  keys?: Record<string, string>
}

/** What each file read as it last passed, in any checkout. A proof holds
 * the file's key, so reads kept from another version of it match only a
 * pass of that version that read the same. */
export let recall = (store = READS): Record<string, string[]> =>
  listed(load(store) as Reads)

let listed = ({ paths = [], files = {} }: Reads): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(files).map(([f, at]) => [f, at.map((i) => paths[i])]),
  )

/** The key each file had as it last passed, where its run knew it: the
 * version of it its reads (`recall`) are what. */
export let versions = (store = READS): Record<string, string> =>
  (load(store) as Reads).keys ?? {}

/** Adds what each file read as it passed now, nothing included: a file kept
 * as reading nothing is known to, where one with no entry is unknown. `keys`
 * says which version of each file read it. */
export let note = (
  reads: Record<string, string[]>,
  store = READS,
  keys: Record<string, string> = {},
): void => {
  if (!Object.keys(reads).length) return
  let was = load(store) as Reads
  let all = listed(was)
  let known = was.keys ?? {}
  // A file that passed again having read the same is already kept.
  if (
    Object.entries(reads).every(([f, paths]) =>
      known[f] == keys[f] && all[f]?.join('\n') == paths.join('\n')
    )
  ) return
  for (let [f, paths] of Object.entries(reads)) {
    delete all[f]
    all[f] = paths
    if (keys[f]) known[f] = keys[f]
    else delete known[f]
  }
  let index = new Map<string, number>()
  let at = (p: string) => index.get(p) ?? index.set(p, index.size).get(p)!
  let kept = Object.entries(all).slice(-KEEP)
  let files = Object.fromEntries(kept.map(([f, paths]) => [f, paths.map(at)]))
  let had = kept.flatMap(([f]) => known[f] ? [[f, known[f]]] : [])
  write(
    { paths: [...index.keys()], files, keys: Object.fromEntries(had) },
    store,
  )
}

/** Where what each file last took to load and run is kept, beside them. */
export let TOOK: string = `${cache}/yak/tests-took.json`

/** Where what each file last took to load alone is kept: what a run of only
 * some of its cases pays before the first. */
export let LOADS: string = `${cache}/yak/tests-loads.json`

/** What each file last took to load and run here, in milliseconds. */
export let took = (store = TOOK): Record<string, number> => load(store)

/** Adds what files took now to what the store holds. */
export let tally = (times: Record<string, number>, store = TOOK): void => {
  if (Object.keys(times).length) write({ ...took(store), ...times }, store)
}

/** Takes passes back out of what the store holds: those that a caller
 * holding the run to more than passing (bin/test-budget.ts) does not grant. */
export let forget = (taken: string[], store = STORE): void => {
  if (!taken.length) return
  let gone = new Set(taken)
  save(proofs(store).filter((k) => !gone.has(k)), store)
}

// The store holding `all`, oldest first, written whole.
let save = (all: string[], store: string) =>
  put(all.map((k) => `${k}\n`).join(''), store)
