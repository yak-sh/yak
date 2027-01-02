// `deno task check:types [--all] [paths…]` checks source and doc examples
// with the native TypeScript compiler, using Deno's resolution (tsconfig.ts).
// A scoped run checks changed modules, direct importers, and their package's
// transitive importers up to a module composing a whole platform. Type-only
// imports participate too; each host's entries follow the same scope.
//
// The native program API checks diagnostics only in those sources. Imports
// still supply their complete inferred types, without checking thousands of
// unrelated dependency bodies merely because a root imports a kernel fixture
// or a barrel. Main CI's `--all` checks every source through the compiler's
// incremental command line; build info is shared across checkouts.
//
// Importers are checked because a module's types can change theirs: those
// naming a declaration whose type moved, or one whose signature says it
// (check-names.ts). Where names cannot say what moved, the importers above are.
// Named modules whose types are as at the base (unchanged, or changed only inside
// bodies of declared types) are checked alone, here, in each program loading
// them.
//
// A change's own check, `deno task check:types` with no paths or the one inside
// `deno task test`, has a deadline. It runs on this computer and checks the
// changed modules first, then up to NEAR of those importing them, in Deno's
// program; it checks a host's program only for the changed modules the host
// loads. What it did not reach it names on an `INCOMPLETE` line, and with no
// error found it then exits 2: an unfinished check is not a pass. Naming the
// changed files checks all they reach, with no deadline. Main's CI, which names
// the commit it compares with (TASKS_TEST_BASE), checks all a push reaches.
//
// Deno, browser and Workers programs keep their globals separate. Each run's
// project and examples are private; resolution, dependency digests and proven
// roots are shared across checkouts. A root whose source, dependencies,
// examples, compiler, options and globals all match a passing proof is skipped.
// Raycast's Node/React host has its own tsconfig and check:raycast command.
import { dirname } from 'node:path'
import config from '../deno.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import { once } from '@yaks/fp'
import {
  digest,
  FACTS,
  GRAPH,
  graphSeed,
  passed,
  remember,
  remembered,
  seal,
  type Survey,
  survey,
} from '@yaks/testing/deps'
import { seed, stores } from '@yaks/testing/kept'
import { exported, fences, typed } from '@yaks/testing/examples'
import { base, changes, editsApart, git, member } from './test-changes.ts'
import { tested } from '@yaks/testing/find'
import { doors, loads } from './check-loads.ts'
import { generate, MODULES } from './workspace-dependencies.ts'
import { browserDom } from './browser-dom.ts'
import { type Info, type Project, project, relative } from './tsconfig.ts'
import { type Boundary, platformConfig } from './check-platform.ts'
import { incremental } from './check-incremental.ts'
import { compiler, GO } from './check-compiler.ts'
import { check as compiled, format, pooled } from './check-source.ts'
import { diagnostic, running, unavailable } from './check-imports.ts'
import { backgroundCheck, onRunner } from './check-work.ts'
import { appRun } from './app-only.ts'
import { preactImports, usesPreact } from './app-renderer.ts'

/** Where the checked modules live. */
export const DIRS = ['apps', 'bench', 'bin', 'packages', 'plugins', 'workers']

/** What a generator makes, gitignored, and the modules importing it: the
 * kernel's tests import the workspace source catalog, and the public client
 * the browser assets. */
export const MADE: Record<string, string[]> = {
  'bin/compiler-packages.ts': ['packages.json', 'toolkit.json']
    .map((name) => `workers/yak/public/_compiler/${name}`),
  'workers/yak/assets.ts': [
    '_draft.js',
    '_outbox.js',
    '_wire.js',
    '_talk.js',
  ]
    .map((name) => `workers/yak/public/${name}`),
}

/** The compiler, pinned, and its build for this machine: the platform
 * package whose native binary its launcher would start. */
export const TSC = 'npm:typescript@7.0.2/tsc'
let NATIVE = `npm:@typescript/typescript-${
  Deno.build.os == 'windows' ? 'win32' : Deno.build.os
}-${
  ({ x86_64: 'x64', aarch64: 'arm64' } as Record<string, string>)[
    Deno.build.arch
  ] ?? Deno.build.arch
}@${TSC.match(/@([^/]+)\//)![1]}`

/** How many modules a check with a deadline takes on: past the changed ones,
 * each importer brings its own dependencies into the program to parse. */
export let NEAR = 40

/** What `deno task check:types` with no paths has, in milliseconds. */
let OWN_MS = 7_000

/// nearest(['a.ts', 'b.ts', 'c.ts', 'd.ts'], ['c.ts'], 2) -> ['c.ts', 'a.ts']
/// nearest(['a.ts', 'b.ts', 'c.ts'], ['a.ts', 'c.ts'], 1) -> ['a.ts', 'c.ts']
/** Of the `roots` a change reaches, every changed one, then others while there
 * are fewer than `most`. */
export let nearest = (roots: string[], changed: string[], most = NEAR) => {
  let own = roots.filter((r) => changed.includes(r))
  let rest = roots.filter((r) => !changed.includes(r))
  return [...own, ...rest.slice(0, Math.max(0, most - own.length))]
}

/// unreached('unchecked /c/a.ts\nunchecked /c/.b.ts.deno.t3.42.example.ts\n', ['a.ts', 'b.ts', 'c.ts'], false, '/c') -> ['a.ts', 'b.ts']
/// unreached('', ['a.ts', 'b.ts'], true, '/c') -> ['a.ts', 'b.ts']
/// unreached('', ['a.ts', 'b.ts'], false, '/c') -> []
/** The `roots` a compiler with a deadline left, or whose examples it left, by
 * what it printed: all of them when it was `ended` before it could say. */
export let unreached = (
  out: string,
  roots: string[],
  ended: boolean,
  checkout = CHECKOUT,
) =>
  ended && !out ? roots : [
    ...new Set(
      [...out.matchAll(/^unchecked (.+)$/gm)]
        .map((m) => paged(m[1].slice(checkout.length + 1))),
    ),
  ]

/// unfinished([], ['a.ts']) -> ''
/// unfinished(['a.ts', 'b.ts'], ['a.ts']) -> "types not checked: the change's own a.ts; 1 importing it: b.ts. To check them: deno task check:types a.ts"
/// unfinished(['b.ts', 'c.ts'], ['a.ts'], 1) -> 'types not checked: 2 importing it: b.ts and 1 more. To check them: deno task check:types a.ts'
/** What a check of `changed` did not reach, the change's own modules first and
 * by name, then its importers, `most` of them by name. */
export let unfinished = (left: string[], changed: string[], most = 10) => {
  if (!left.length) return ''
  let own = left.filter((p) => changed.includes(p))
  let rest = left.filter((p) => !changed.includes(p))
  let more = rest.length - most
  return `types not checked: ${
    [
      ...own.length ? [`the change's own ${own.join(', ')}`] : [],
      ...rest.length
        ? [
          `${rest.length} importing it: ${rest.slice(0, most).join(', ')}${
            more > 0 ? ` and ${more} more` : ''
          }`,
        ]
        : [],
    ].join('; ')
  }. To check them: deno task check:types ${changed.join(' ')}`
}

/** The checkout, and the project directory in it. */
let CHECKOUT = dirname(dirname(new URL(import.meta.url).pathname))
let DIR = `${CHECKOUT}/.types`

let CACHE = `${
  Deno.env.get('XDG_CACHE_HOME') ?? `${Deno.env.get('HOME')}/.cache`
}/yak`

/** Where the roots that passed are kept, by proof (`proofs`), for every
 * checkout on this machine. */
export let TYPED = `${CACHE}/types-passed.log`

let hex = (text: string) => createHash('sha256').update(text).digest('hex')

/// anonymous(`a/.b.ts.deno.t3.${Deno.pid}.example.ts`) -> 'a/.b.ts.deno.t3.example.ts'
/// anonymous('a/b.ts') -> 'a/b.ts'
/** A path as every run names it: an example written `beside` its page
 * without the process that wrote it. */
export let anonymous = (path: string) =>
  path.replace(/(\.t\d+)\.\d+\.example\.([jt]sx?)$/, '$1.example.$2')

/**
 * Each root's proof: `platform` (what the compiler, its options and its
 * globals are), the root, and the seal of everything it and its examples
 * reach in the program `info` describes, a file in the checkout by what it
 * holds (`held`), any other module by its versioned specifier. A root's
 * diagnostics follow from those alone, so one that passed by a proof passes
 * by it again.
 */
export let proofs = async (
  info: Info,
  roots: string[],
  docs: string[],
  platform: string,
  held: (path: string) => Promise<string>,
  base = `file://${CHECKOUT}/`,
): Promise<Map<string, string>> => {
  let at = (s: string) => info.redirects[s] ?? s
  let next = new Map<string, string[]>(), own = new Map<string, string>()
  await Promise.all(info.modules.map(async (m) => {
    next.set(
      m.specifier,
      (m.dependencies ?? []).flatMap((d) =>
        [d.code?.specifier, d.type?.specifier].flatMap((s) => s ? [at(s)] : [])
      ),
    )
    let path = m.specifier.startsWith(base)
      ? decodeURIComponent(m.specifier.slice(base.length))
      : undefined
    own.set(
      m.specifier,
      path ? `${anonymous(path)} ${await held(path)}` : m.specifier,
    )
  }))
  for (let targets of [...next.values()]) {
    for (let t of targets) if (!next.has(t)) next.set(t, [])
  }
  let seals = seal(next, (n) => own.get(n) ?? n)
  let of = (path: string) =>
    seals.get(at(new URL(path, base).href)) ?? `unresolved ${path}`
  return new Map(roots.map((root) => [
    root,
    hex([
      platform,
      root,
      of(root),
      ...docs.filter((d) => paged(d) == root).map(of).sort(),
    ].join('\n')),
  ]))
}

/// failed(['a.ts(1,2): error TS1: no', 'b/c.ts(3,4): error TS2: x']) -> ['a.ts', 'b/c.ts']
/// failed(['error TS5023: Unknown compiler option']) -> undefined
/** The files diagnostics were reported in, or none when one names no file. */
export let failed = (diagnostics: string[]) => {
  let files = diagnostics.map((d) => /^([^(\s]+)\(\d+,\d+\): /.exec(d)?.[1])
  return files.every(Boolean) ? [...new Set(files as string[])] : undefined
}

/// let info = { redirects: {}, npmPackages: {}, modules: [
///   { specifier: 'file:///c/a.ts', dependencies: [{ specifier: './b.ts', code: { specifier: 'file:///c/b.ts' } }] },
///   { specifier: 'file:///c/b.ts' }, { specifier: 'file:///c/d.ts' },
/// ] }
/// clear(info, ['a.ts', 'd.ts'], ['b.ts'], 'file:///c/') -> ['d.ts']
/// clear(info, ['a.ts', 'd.ts'], ['d.ts'], 'file:///c/') -> ['a.ts']
/** Of `roots`, those reaching none of the files diagnostics were reported in:
 * a root importing a file that failed failed with it. */
export let clear = (
  info: Info,
  roots: string[],
  red: string[],
  base = `file://${CHECKOUT}/`,
) => {
  let at = (s: string) => info.redirects[s] ?? s
  let deps = new Map(info.modules.map((m) => [
    m.specifier,
    (m.dependencies ?? []).flatMap((d) =>
      [d.code?.specifier, d.type?.specifier].flatMap((s) => s ? [at(s)] : [])
    ),
  ]))
  let bad = new Set(red.map((f) => new URL(f, base).href))
  let reaches = (root: string) => {
    let seen = new Set<string>(), todo = [at(new URL(root, base).href)]
    for (let s; (s = todo.pop());) {
      if (bad.has(s)) return true
      if (seen.has(s)) continue
      seen.add(s)
      todo.push(...deps.get(s) ?? [])
    }
    return false
  }
  return roots.filter((r) => !reaches(r))
}

// The config's excludes, each compiled once: `matchesGlob` compiles its glob
// on every call, and every module in the checkout is asked of each.
let EXCLUDES = config.exclude.map((p) =>
  new RegExp(
    `^${
      p.split(/(\*\*\/|\*)/).map((part) =>
        part == '**/'
          ? '(?:[^/]*/)*'
          : part == '*'
          ? '[^/]*'
          : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      ).join('')
    }(?:/|$)`,
  )
)

/// excluded('workers/yak/conform.ts') -> true
/// excluded('workers/yak/fixtures/a.ts') -> true
/// excluded('packages/web/.wrangler') -> true
/// excluded('packages/sql/.README.md.12.345.example.ts') -> true
/// excluded('workers/yak/conformed.ts') -> false
/// excluded('packages/sql/render.ts') -> false
/** Whether the config excludes a path: one it names or matches, or one under
 * it. */
export let excluded = (path: string) => EXCLUDES.some((x) => x.test(path))

/// checked('packages/sql/render.ts') -> true
/// checked('raycast/src/index.tsx') -> false
/// checked('workers/yak/conform.ts') -> false
/// checked('packages/sql/README.md') -> false
/** Whether a path is a module the check checks. */
export let checked = (path: string) =>
  /\.[mc]?[jt]sx?$/.test(path) &&
  DIRS.some((d) => path.startsWith(`${d}/`)) && !excluded(path)

// A test only its app's runner runs takes globals no program here declares.
let ours = (path: string) =>
  checked(path) &&
  !appRun(path, (p) => Deno.readTextFileSync(`${CHECKOUT}/${p}`))

/** Every module the check checks, listed once a process: a run's survey and
 * its check share the listing. Git's index still names a file deleted from
 * the working tree, which is no module to check. */
let every = once(async () => {
  let [listed, deleted] = await Promise.all([
    git(['ls-files', '-co', '--exclude-standard', ...DIRS]),
    git(['ls-files', '-d', ...DIRS]),
  ])
  let gone = new Set(deleted.split('\n'))
  return listed.split('\n').filter((p) => !gone.has(p) && ours(p))
})

/** Where every checkout of this repository shares a platform's pool of build
 * info (./check-incremental.ts); outside one, the project's own. */
let pool = async (on: Platform) => {
  try {
    let common = await git([
      '-C',
      CHECKOUT,
      'rev-parse',
      '--path-format=absolute',
      '--git-common-dir',
    ])
    return `${common.trim()}/types/${on.name}`
  } catch {
    return `${on.dir}/builds`
  }
}

/** A platform's program: its name, where its project lies, the Deno
 * configuration resolving it (the checkout's when none), its compiler
 * options, its globals by file name, whether its types declare the modules
 * Deno leaves to the host, and whether its roots' doc comment examples are
 * checked. */
type Platform = {
  name: string
  dir: string
  config?: string
  importMap?: string
  options: Record<string, unknown>
  globals: () => Promise<Record<string, string>>
  /** TypeScript's own libs this platform declares otherwise, by name. */
  libs?: () => Promise<Record<string, string>>
  hosted: boolean
  examples: boolean
  boundaries?: Boundary[]
}

/// namespace('/// <reference no-default-lib="true" />\ndeclare namespace Deno { a }\n/// <reference no-default-lib="true" />\ninterface Console {}\n/// <reference no-default-lib="true" />\n/// <reference lib="deno.ns" />\ndeclare namespace Deno { b }\n') -> '/// <reference no-default-lib="true" />\ndeclare namespace Deno { a }\n'
/**
 * Of every lib `deno types` prints, those `deno.ns` names: Deno's namespace
 * and the `deno.net` it references, each declaring `namespace Deno` without
 * building on `deno.ns` as `deno.unstable` does. Deno's own web globals are
 * left to the config's `dom` libs, as Deno's check leaves them; both at once
 * merge into wider signatures than Deno's check allows.
 */
export let namespace = (types: string) =>
  types.split(/^(?=\/\/\/ <reference no-default-lib="true" \/>$)/m)
    .filter((lib) =>
      /^declare namespace Deno \{/m.test(lib) &&
      !lib.includes('/// <reference lib="deno.ns" />')
    ).join('')

// An asset imported `with { type: 'text' }` is its text, as Deno's
// `raw-imports` and the app compiler (@yaks/esbuild) both load it.
let TEXT = ['css', 'md'].map((ext) =>
  `declare module '*.${ext}' {
  const text: string
  export default text
}
`
).join('')

let deno = (name: 'deno' | 'preact' = 'deno'): Platform => {
  let { lib, ...options } = config.compilerOptions
  let other = lib.filter((l) => l.startsWith('deno.') && l != 'deno.ns')
  if (other.length) throw new Error(`deno.json: no program for ${other}`)
  return {
    name,
    dir: name == 'preact' ? `${DIR}/preact` : DIR,
    importMap: name == 'preact' ? preactImports : undefined,
    options: {
      ...options,
      lib: [...lib.filter((l) => !l.startsWith('deno.')), 'esnext'],
    },
    globals: async () => ({
      'deno.d.ts': namespace((await output(['types'])).out),
      'text.d.ts': TEXT,
    }),
    hosted: false,
    examples: true,
  }
}

/** The DOM the oldest browsers a page supports have (browser-dom.ts). */
let dom = once(async () => {
  let [lib, data] = await Promise.all([
    Deno.readTextFile(`${CHECKOUT}/node_modules/typescript/lib/lib.dom.d.ts`),
    Deno.readTextFile(
      `${CHECKOUT}/node_modules/@mdn/browser-compat-data/data.json`,
    ),
  ])
  return browserDom(lib, JSON.parse(data).api)
})

/** A host's program and entries. Workers globals are supplied for every entry,
 * including shipped entries without a conformance file's type reference.
 * `bounds` are entries it is only asked whether it can load. */
type Host = { platform: Platform; entries: string[]; bounds?: string[] }

let host = (name: 'workers' | 'browser') =>
  once(async (): Promise<Host> => {
    let { config, entries, boundaries } = await platformConfig(
      new URL(`file://${CHECKOUT}/`),
      name,
    )
    let dir = `${DIR}/${name}`
    put(`${dir}/config.json`, JSON.stringify(config))
    return {
      platform: {
        name,
        dir,
        config: `${dir}/config.json`,
        options: config.compilerOptions,
        globals: async (): Promise<Record<string, string>> =>
          name == 'workers'
            ? {
              'workers.d.ts': await Deno.readTextFile(
                `${CHECKOUT}/node_modules/@cloudflare/workers-types/latest/index.d.ts`,
              ),
              // SSR imports shared views that use DOM types for their effects.
              'view.d.ts': '/// <reference lib="dom" />\n' +
                '/// <reference lib="dom.iterable" />\n',
              // Encoding creates a new ordinary buffer, as DOM's declaration does.
              'utf8.d.ts':
                'interface TextEncoder { encode(input?: string): Uint8Array<ArrayBuffer> }',
              'text.d.ts': TEXT,
              'wasm.d.ts': `declare module '*.wasm' {
  const module: WebAssembly.Module
  export default module
}
`,
            }
            : { 'text.d.ts': TEXT },
        libs: name == 'browser'
          ? async () => ({ dom: await dom() })
          : undefined,
        hosted: name == 'workers',
        examples: false,
        boundaries,
      },
      entries: entries.map((e) => e.slice(`file://${CHECKOUT}/`.length)),
    }
  })

/** The host programs, each made once a process: a run's survey, its scope and
 * its check share them. */
let HOSTS = [host('workers'), host('browser')]
let hosts = () => Promise.all(HOSTS.map((h) => h()))

/** Starts listing the modules and reading the host programs `sourceSurvey`
 * asks for, so git lists them while a run finds its change. A failure is
 * the survey's to say. */
export let warm = (): void => {
  void Promise.all([every(), hosts()]).catch(() => {})
}

/** One command's resolution snapshot, including source roots and hosted entries. */
export let sourceSurvey = async (
  paths: string[],
): Promise<Survey | undefined> => {
  let [all, on] = await Promise.all([every(), hosts()])
  return await survey(
    [...paths, ...all, ...on.flatMap((h) => h.entries)],
    undefined,
    FACTS,
  )
}

/** Of `all`, the modules whose types `changed` can change: each changed, each
 * importing one, and each of a changed one's package (`owner`) importing one
 * however far, past a module loading a whole platform, where `distance` stops.
 * A type leaves a package only by what it exports, which an importer checks. */
export let scope = (
  s: Survey,
  all: string[],
  changed: string[],
  owner: (path: string) => string | undefined = member,
) => {
  let far = s.distance(changed, undefined, false)
  let homes = new Set(changed.map(owner).filter(Boolean))
  return all.filter((f) =>
    far(f) <= 1 || homes.has(owner(f)) && far(f) < Infinity
  )
}

/** A host boundary covers the whole import chain, even past a package or
 * platform composition where checking source bodies deliberately stops. */
export let hostEntries = (
  s: Survey,
  entries: string[],
  changed: string[],
  platform?: string,
) => {
  if (platform == 'workers' && changed.some(workerConfig)) return entries
  let packages = changed.filter(packageConfig).map((p) => dirname(p) + '/')
  return entries.filter((entry) =>
    packages.some((p) => entry.startsWith(p)) ||
    s.reaches([entry], changed, false, false)
  )
}

let packageConfig = (p: string) => p.endsWith('/package.json')
let workerConfig = (p: string) => p.endsWith('/workers.json')

/** Whether a changed path is one the types of modules follow from. */
export let decides = (p: string) =>
  checked(p) || packageConfig(p) || workerConfig(p)

/** Of a change's `roots`, those a host's `entries` load. The host's program
 * checks them too, under its globals: a native program reports only its
 * roots, and `--all` reports every file its entries load, so a scoped run
 * that checked the entries alone passed what main's then failed. Resources a
 * module names with new URL are data, not imports checked under its globals.
 * A page's module may take its types from a server's, which no page runs, so
 * the browser's are those its entries run. */
export let hostRoots = async (
  s: Survey,
  entries: string[],
  roots: string[],
  platform?: string,
) => {
  if (!entries.length) return []
  let info = await s.info(entries)
  if (!info) throw new Error('Cannot resolve host source imports')
  let modules = platform == 'browser'
    ? running(info, entries.map((e) => new URL(e, `file://${CHECKOUT}/`).href))
    : new Set(info.modules.map((m) => m.specifier))
  return roots.filter((r) => {
    let url = new URL(r, `file://${CHECKOUT}/`).href
    return !entries.includes(r) && modules.has(info.redirects[url] ?? url)
  })
}

/** The changed modules a host loads, its entries and those of `roots` among
 * them: what a check with a deadline has time for in the host's program. A
 * shared module can pass under Deno's globals and fail under the host's. */
export let hostOwn = async (
  s: Survey,
  entries: string[],
  changed: string[],
  roots: string[],
  platform?: string,
) => [
  ...entries.filter((e) => changed.includes(e)),
  ...await hostRoots(
    s,
    hostEntries(s, entries, changed, platform),
    roots.filter((r) => changed.includes(r)),
    platform,
  ),
]

/// unmoved(['a.ts', 'a_test.ts'], { 'a.ts': { bodies: true } }) -> true
/// unmoved(['a.ts'], { 'a.ts': { bodies: false } }) -> false
/** Whether what importers see of each of `paths` is as at the base, as `said`
 * of the change says (./test-changes.ts `edits`). A test has no importers. */
export let unmoved = (
  paths: string[],
  said: Record<string, { bodies: boolean }>,
) => paths.every((p) => tested(p) || !!said[p]?.bodies)

// Names a Preact app's import map sends elsewhere: a module reaching none of
// them checks the same under either renderer.
let rendered = () => {
  let { imports } = JSON.parse(Deno.readTextFileSync(preactImports))
  let deno: Record<string, string> = config.imports
  return new Set(
    Object.keys(imports).filter((name) => imports[name] != deno[name]),
  )
}

// The Worker's generated modules, which a check reading them writes first.
let made = async () => {
  if (await generate()) throw new Error('workers/yak/gen.ts --modules failed')
}

/** Modules whose importers need no check: each in Deno's program, and in that
 * of each host and renderer loading it. A host also says whether it can load
 * the whole of each entry reaching one of `added` (`bounds`). */
let alone = async (
  changed: string[],
  snapshot?: Survey,
  added: string[] = [],
) => {
  let roots = changed.filter(ours)
  let resolve = async (held?: Survey) => {
    let s = held ?? await survey(roots, undefined, FACTS)
    if (!s) throw new Error('Cannot say what these modules import')
    return s
  }
  let [on, s] = await Promise.all([hosts(), resolve(snapshot)])
  // What a host loads is said through the generated modules, so they are
  // written where a checkout has none yet.
  let missing = MODULES.some((path) => !exists(`${CHECKOUT}/${path}`))
  if (missing || s.reaches(roots, MODULES)) {
    await made()
    s = await resolve()
  }
  let among = async (name: string, entries: string[]) => {
    let loaded = await loads(entries, doors(CHECKOUT, name, name == 'browser'))
    return roots.filter((r) => loaded.has(r))
  }
  // An entry among them may be one Deno's program leaves out, as a
  // conform.ts is.
  let hosted = await Promise.all(on.map(async (h) => ({
    ...h,
    bounds: added.length
      ? hostEntries(s, h.entries, added, h.platform.name)
      : [],
    entries: [
      ...new Set([
        ...h.entries.filter((e) => changed.includes(e)),
        ...await among(h.platform.name, h.entries),
      ]),
    ],
  })))
  let names = rendered()
  let renders = (await s.info(roots))?.modules.some((m) =>
    m.dependencies?.some((d) => names.has(d.specifier ?? ''))
  )
  let preact = renders
    ? await among('preact', (await every()).filter(usesPreact))
    : []
  return { roots, hosted, survey: s, preact }
}

/** Of the modules a change reaches (`scope`, `hostEntries`), those naming a
 * declaration it retypes since the base, directly or through the signatures
 * saying it (./check-names.ts), and the changed modules that now run a module
 * they did not (`added`). Undefined where names cannot say that: then all of
 * them are checked. */
export let narrowed = async (changed: string[], s: Survey, all: string[]) => {
  if (changed.some((p) => packageConfig(p) || workerConfig(p))) return
  let at = Deno.env.get('TASKS_TEST_BASE') ?? await base()
  let { adds, retyped, users } = await import('./check-names.ts')
  let text = (path: string) => Deno.readTextFileSync(`${CHECKOUT}/${path}`)
  let moved: Record<string, string[]> = {}
  let added: string[] = []
  for (let path of changed.filter((p) => /\.([mc]?[jt]sx?|json)$/.test(p))) {
    if (!exists(`${CHECKOUT}/${path}`)) return
    // A module of data is one value, its shape the data's.
    if (path.endsWith('.json')) {
      moved[path] = ['default']
      continue
    }
    let was = await git(['show', `${at}:${path}`]).catch(() => '')
    let names = retyped(path, was, text(path))
    if (!names) return
    moved[path] = names
    if (adds(path, was, text(path))) added.push(path)
  }
  let entries = (await hosts()).flatMap((h) =>
    hostEntries(s, h.entries, changed, h.platform.name)
  )
  let reach = [...new Set([...scope(s, all, changed), ...entries])]
  // A host's entry can be one Deno's program leaves out, as a conform.ts is.
  let info = await s.info([...new Set([...all, ...entries])])
  let within = new Set(reach)
  let found = info && users(
    moved,
    info,
    text,
    `file://${CHECKOUT}/`,
    NEAR,
    (f) => within.has(f),
  )
  return found && { roots: reach.filter((f) => found.has(f)), added }
}

/** The modules a change reaches: those changed, the rest of their package
 * that imports one, each module importing one, and each host's entries
 * reaching one, with the modules among those that the entries load. */
let reached = async (
  changed: string[],
  on: Host[],
  snapshot?: Promise<Survey | undefined>,
  bodiesOnly = false,
  near = false,
  named?: string[],
) => {
  let all = await every()
  let s = snapshot
    ? await snapshot
    : await survey([...all, ...on.flatMap((h) => h.entries)], undefined, FACTS)
  if (!s) {
    throw new Error(
      'Cannot say what the change reaches: dependency graph unavailable. ' +
        '`deno task check:types --all` checks every module.',
    )
  }
  let roots = bodiesOnly
    ? all.filter((path) => changed.includes(path))
    : named?.filter((f) => all.includes(f)) ?? scope(s, all, changed)
  if (near) {
    let some = nearest(roots, changed)
    return {
      roots: some,
      hosted: await Promise.all(on.map(async (h) => ({
        ...h,
        entries: await hostOwn(s, h.entries, changed, some, h.platform.name),
      }))),
      survey: s,
      preact: [],
      farther: roots.filter((r) => !some.includes(r)),
    }
  }
  let hosted = await Promise.all(on.map(async (h) => {
    let entries = hostEntries(s, h.entries, changed, h.platform.name)
    return {
      ...h,
      entries: [
        ...entries,
        ...await hostRoots(s, entries, roots, h.platform.name),
      ],
    }
  }))
  // Shared source a Preact app loads is checked under Preact too, as a host's
  // is under its globals: `--all` reports it from the Preact program.
  let preact = await hostRoots(
    s,
    hostEntries(s, all.filter(usesPreact), changed),
    roots,
  )
  return { roots, hosted, survey: s, preact, farther: [] }
}

/// beside('a/b.ts', 3, 'tsx', 'deno') -> `a/.b.ts.deno.t3.${Deno.pid}.example.tsx`
/// beside('a/b.ts', 3, 'tsx', 'preact') -> `a/.b.ts.preact.t3.${Deno.pid}.example.tsx`
/** Where a page's example at `line` is written while the program `on` checks
 * it: hidden beside the page, so its imports resolve as the page's do, named so
 * the test runner sweeps one a dead process left (@yaks/testing's `written`).
 * Two programs check a page at once and each removes its own when it ends. */
export let beside = (page: string, line: number, lang: string, on: string) =>
  page.replace(
    /[^/]*$/,
    (base) => `.${base}.${on}.t${line}.${Deno.pid}.example.`,
  ) +
  (/^(tsx|jsx)$/.test(lang)
    ? lang
    : /^(js|javascript|mjs)$/.test(lang)
    ? 'js'
    : 'ts')

/// paged('a/.b.ts.deno.t3.42.example.ts') -> 'a/b.ts'
/// paged('a/b.ts') -> 'a/b.ts'
/** The page an example written `beside` it belongs to. */
export let paged = (path: string) =>
  path.replace(/(^|\/)\.([^/]+)\.\w+\.t\d+\.\d+\.example\.[jt]sx?$/, '$1$2')

/// reported('a.ts(1,2): error TS1: no\n  because\n.types/jsr/j.ts(3,4): error TS2: x\n') -> ['a.ts(1,2): error TS1: no\n  because']
/// reported('error TS5023: Unknown compiler option') -> ['error TS5023: Unknown compiler option']
/// reported("b.ts(1,1): error TS2726: Cannot find lib definition for 'deno.ns'.\n") -> []
/// reported("b.ts(1,1): error TS7016: Could not find a declaration file for module 'x'. '/c/.types/node_modules/x/i.js' implicitly has an 'any' type.") -> []
/// reported('a/.b.ts.deno.t3.42.example.ts(4,1): error TS2: x\n') -> ['a/b.ts(4,1): error TS2: x']
/// reported('.types/workers/node_modules/x/i.d.ts(1,1): error TS2: x\n') -> []
/**
 * The diagnostics tsc printed (`--pretty false`) that are the checkout's: not
 * those in Deno's modules or packages, which Deno does not report either, and
 * not the `/// <reference lib="deno.ns" />` tsc cannot find, since the
 * project holds Deno's types itself. An example's is reported at its page.
 */
export let reported = (output: string) =>
  output.split(/\n(?=\S)/).map((d) => d.trimEnd()).filter((d) =>
    /error TS\d+/.test(d) &&
    !/^(\.types\/([^/]+\/)?(jsr|node_modules)\/|\.types\/deno\.d\.ts|\.\.\/|\/)/
      .test(d) &&
    !/error TS2726: Cannot find lib definition for 'deno\./.test(d) &&
    !/error TS7016: .*\/\.types\/([^/]+\/)?node_modules\//.test(d)
  ).map((d) => d.replace(/^[^(]+/, paged))

/** Runs `deno` with these arguments, and says whether it succeeded. */
export type Run = (args: string[]) => Promise<boolean>

let spawn: Run = async (args) =>
  (await new Deno.Command(Deno.execPath(), { args }).spawn().status).success

let execute = async (
  command: string,
  args: string[],
  env?: Record<string, string>,
) => {
  let { success, stdout, stderr, signal } = await new Deno.Command(
    command,
    {
      args,
      env,
      cwd: CHECKOUT,
      stdout: 'piped',
      stderr: 'piped',
    },
  ).output()
  if (signal) {
    throw new Error(`${command} ${args.join(' ')} stopped by ${signal}`)
  }
  let text = new TextDecoder()
  return { success, out: text.decode(stdout), err: text.decode(stderr) }
}

let output = (args: string[], env?: Record<string, string>) =>
  execute(Deno.execPath(), args, env)

/** The compiler's native binary, as Deno's npm cache holds it: asked of Deno
 * once per machine and kept, so a check starts the binary itself rather than
 * a Deno process running its launcher. None when Deno cannot say. */
let native = async () => {
  let kept = `${CACHE}/tsgo-${hex(NATIVE).slice(0, 16)}`
  try {
    let path = Deno.readTextFileSync(kept)
    if (Deno.statSync(path).isFile) return path
  } catch { /* not kept, or gone */ }
  let info = await output([
    'info',
    '--json',
    '--no-lock',
    '--no-config',
    NATIVE,
  ])
  let at = info.success
    ? Object.values(
      (JSON.parse(info.out) as Info).npmPackages ?? {},
    )[0]?.localPath
    : undefined
  let path = at && `${at}/lib/tsc${Deno.build.os == 'windows' ? '.exe' : ''}`
  if (!path || !there(dirname(path))) return undefined
  put(kept, path)
  return path
}
let tsgo: Promise<string | undefined> | undefined

let compile = compiler(async (args, env) => {
  tsgo ??= native()
  let exe = await tsgo
  return exe
    ? await execute(exe, args, env)
    : await output(['run', '-A', TSC, ...args], env)
}, Deno.env.toObject())

// Starts a compiler that collects as `GO` says: it takes this process's
// environment, and the API has no other way to tell it. What was unset is unset
// again, for the processes started after. It keeps Go's own threads, since one
// would check the programs in turn.
let collecting = async <T>(start: () => Promise<T>) => {
  let unset = (['GOGC', 'GOMEMLIMIT'] as const).filter((n) => !Deno.env.has(n))
  for (let name of unset) Deno.env.set(name, GO[name])
  try {
    return await start()
  } finally {
    for (let name of unset) Deno.env.delete(name)
  }
}

// A check in this process. The programs a change reaches share one compiler,
// since most of what each parses the others do too, and check at once on its
// threads.
let api = once(async () => {
  let { API } = await import('typescript-native/unstable/async')
  return pooled(() => new API({ cwd: CHECKOUT }), collecting)
})
let here = async ([config, ...roots]: string[]) => {
  let { found } = await compiled((await api())(), config, roots)
  return {
    success: !found.length,
    out: found.map((d) => format(d, undefined, CHECKOUT)).join('\n'),
    err: '',
  }
}

// Asks a native program for diagnostics only in the selected sources.
let source = (args: string[], until?: number) => {
  // A compiler with a deadline runs in a process that can be ended with it.
  if (until == undefined) return here(args)
  let host = [
    'run',
    '--no-lock',
    '-A',
    `${CHECKOUT}/bin/check-source.ts`,
    `--until=${until}`,
  ]
  // Such a check is short, and takes more of the computer for it.
  return compiler(
    (args, env) => bounded([...host, ...args], env, until),
    { GOMAXPROCS: '4', ...Deno.env.toObject() },
  )(args)
}

/** Runs `deno` until shortly past `until`, in a process group of its own that
 * ends when it does: a busy compiler outlives the host that started it, and
 * holds its output open. */
let bounded = async (
  args: string[],
  env: Record<string, string>,
  until: number,
) => {
  let child = new Deno.Command(Deno.execPath(), {
    args,
    env,
    cwd: CHECKOUT,
    detached: true,
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  let end = () => {
    try {
      Deno.kill(-child.pid, 'SIGKILL')
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) throw e
    }
  }
  let timer = setTimeout(end, Math.max(0, until + 500 - Date.now()))
  let said = Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  let { success } = await child.status
  clearTimeout(timer)
  end()
  let [out, err] = await said
  return { success, out, err }
}

/** Writes each example of `roots` beside its page for the program `on`, and
 * names them. */
let examples = async (roots: string[], on: string) =>
  (await Promise.all(roots.map(async (page) => {
    let source = await Deno.readTextFile(`${CHECKOUT}/${page}`)
    let names = exported(source)
    return await Promise.all(
      fences(source, page).filter((f) => !f.skip).map(async (f) => {
        let path = beside(page, f.line, f.lang, on)
        await Deno.writeTextFile(`${CHECKOUT}/${path}`, typed(page, f, names))
        return path
      }),
    )
  }))).flat()

/** Writes a file unless it already holds `text`, through a rename, so a
 * parallel run never reads half of it. */
let put = (path: string, text: string) => {
  try {
    if (Deno.readTextFileSync(path) == text) return
  } catch { /* not there yet */ }
  Deno.mkdirSync(dirname(path), { recursive: true })
  Deno.writeTextFileSync(`${path}.${Deno.pid}`, text)
  Deno.renameSync(`${path}.${Deno.pid}`, path)
}

/** Points `path` at `target`, unless it already does. */
let link = (path: string, target: string) => {
  try {
    if (Deno.readLinkSync(path) == target) return
    Deno.removeSync(path, { recursive: true })
  } catch { /* not a link, or not there */ }
  try {
    Deno.removeSync(path, { recursive: true })
  } catch { /* not there */ }
  Deno.mkdirSync(dirname(path), { recursive: true })
  try {
    Deno.symlinkSync(target, path)
  } catch (e) {
    if (Deno.readLinkSync(path) != target) throw e
  }
}

let exists = (path: string) => {
  try {
    Deno.statSync(path)
    return true
  } catch {
    return false
  }
}

let there = (path: string) => {
  try {
    return Deno.statSync(path).isDirectory
  } catch {
    return false
  }
}

/** Lays a project out under `dir`. A package Deno never downloaded (another
 * platform's build) is left out. */
let lay = (p: Project, dir: string) => {
  for (let [path, from] of Object.entries(p.spread).sort()) {
    if (!there(from)) continue
    let at = `${dir}/${path}`
    try {
      if (Deno.lstatSync(at).isSymlink) Deno.removeSync(at)
    } catch { /* not there yet */ }
    Deno.mkdirSync(at, { recursive: true })
    for (let e of Deno.readDirSync(from)) {
      if (e.name != 'node_modules') link(`${at}/${e.name}`, `${from}/${e.name}`)
    }
  }
  for (let [path, target] of Object.entries(p.links)) {
    link(`${dir}/${path}`, target)
  }
  for (let [path, text] of Object.entries(p.files)) put(`${dir}/${path}`, text)
}

let manifest = (path: string) => {
  try {
    return JSON.parse(Deno.readTextFileSync(`${path}/package.json`))
  } catch {
    return {}
  }
}

/** Where what deno says a platform's configuration resolves is kept: the
 * checkout's store, and the machine's, which seeds a checkout with none. The
 * configuration names the checkout's own paths, so both are keyed by it as
 * any checkout would write it. */
let shared = (name: string, config: string): [string, string] => {
  let text = Deno.readTextFileSync(config).replaceAll(CHECKOUT, '<checkout>')
  return [
    `${stores()}/${name}-${hex(text).slice(0, 16)}.json`,
    // A graph is good only under the root's configuration it was resolved
    // under, so checkouts of another lockfile keep their own.
    seed(`types-${name}`, `${graphSeed(CHECKOUT)}\n${text}`),
  ]
}

/** A project whose `libs` are its own files, wherever one is named: in its
 * options or by a package's `/// <reference lib>`. */
let replaced = (config: Project['config'], libs: string[]) => ({
  ...config,
  compilerOptions: {
    ...config.compilerOptions,
    libReplacement: !!libs.length,
    paths: {
      ...config.compilerOptions.paths as Record<string, string[]>,
      ...Object.fromEntries(
        libs.map((l) => [`@typescript/lib-${l}`, [`./lib/${l}.d.ts`]]),
      ),
    },
  },
})

/** Check the types of `roots` in a platform's program, and of their doc
 * comment examples where it checks those. */
let program = async (
  on: Platform,
  roots: string[],
  snapshot?: Survey,
  all = false,
  until?: number,
  left = new Set<string>(),
  bounds: string[] = [],
) => {
  let docs = on.examples ? await examples(roots, on.name) : []
  let inputs = [...roots, ...docs]
  // What the host is asked whether it can load, compiled or not.
  let loaded = [...new Set([...inputs, ...bounds])]
  let graph = `${on.dir}/graph.${Deno.pid}.ts`
  let tsconfig = `${on.dir}/tsconfig.${Deno.pid}.json`
  try {
    put(
      graph,
      loaded.map((r) => `import '${relative(on.dir, `${CHECKOUT}/${r}`)}'\n`)
        .join(''),
    )
    let resolve = async () => {
      let info = await output([
        'info',
        '--json',
        ...on.config ? ['--no-lock', '--config', on.config] : [],
        ...on.importMap
          ? [
            '--no-lock',
            '--node-modules-dir=manual',
            '--import-map',
            on.importMap,
          ]
          : [],
        graph,
      ], on.hosted ? { DENO_CONDITIONS: 'workerd' } : undefined)
      if (!info.success) throw new Error(info.err)
      return JSON.parse(info.out) as Info
    }
    // What deno said a platform's own configuration resolves is kept by
    // that configuration, as Deno's is by the checkout's, and a new checkout
    // starts from what any checkout said under the same one (`shared`).
    let settings = on.config ?? on.importMap
    let own = settings &&
      shared(on.hosted ? `${on.name}-workerd` : on.name, settings)
    // Examples need the same resolution as source files, including imports
    // only an example names. Otherwise tsc follows workspace symlinks for them.
    let [found, globals, libs] = await Promise.all([
      own
        ? remembered(resolve, ...own)(loaded, snapshot?.said)
        : (async () =>
          await snapshot?.info(
            loaded,
            Object.values(MADE).flat(),
          ) ??
            await remembered(resolve, GRAPH, graphSeed())(
              loaded,
              snapshot?.said,
            ))(),
      on.globals(),
      on.libs?.() ?? Promise.resolve<Record<string, string>>({}),
    ])
    if (!found) throw new Error('Cannot resolve source types')
    let graphed = { ...found, npmPackages: found.npmPackages ?? {} } as Info
    if (on.boundaries) {
      let base = `file://${CHECKOUT}/`
      let selected = new Set(
        [...roots, ...bounds].map((r) => new URL(r, base).href),
      )
      let missing = on.boundaries.flatMap((boundary) =>
        unavailable(
          graphed,
          boundary.entries.filter((e) => selected.has(e)),
          (s) =>
            s.startsWith('node:') && !boundary.nodeModules.includes(s) ||
            on.name == 'browser' && /(?:^|\/)@types\/node(?:@|\/|$)/.test(s),
          base,
          new Set(boundary.hostOnly),
          on.name == 'workers',
        )
      )
      if (missing.length) {
        let unique = new Map<string, typeof missing[number]>()
        for (let m of missing) {
          let key = `${m.file}\n${m.specifier}`
          if ((unique.get(key)?.chain.length ?? Infinity) > m.chain.length) {
            unique.set(key, m)
          }
        }
        let sources = new Map(
          graphed.modules.map((m) => [m.specifier, m.local]),
        )
        console.error(
          (await Promise.all([...unique.values()].map((m) =>
            diagnostic(
              m,
              on.name,
              (s) => Deno.readTextFileSync(sources.get(s) ?? new URL(s)),
              base,
            )
          ))).join('\n'),
        )
        return false
      }
    }
    let platform = hex(JSON.stringify([
      TSC,
      Deno.version.deno,
      on.options,
      on.hosted,
      on.name != 'browser',
      on.boundaries &&
      JSON.stringify(on.boundaries).replaceAll(
        `file://${CHECKOUT}/`,
        '<checkout>/',
      ),
      Object.entries({ ...globals, ...libs }).map((
        [name, text],
      ) => [name, hex(text)]),
    ]))
    let proven = await proofs(
      graphed,
      roots,
      docs,
      platform,
      snapshot?.bytes ?? digest,
    )
    let kept = passed(TYPED)
    let unproven = roots.filter((r) => !kept.has(proven.get(r)!))
    if (!unproven.length) return true
    // Keep the full project context, but ask for diagnostics only in roots
    // without a passing proof. The --all CLI reuses its incremental build.
    let manifests = Object.fromEntries(
      [...new Set(graphed.modules.flatMap((m) => m.npmPackage ?? []))]
        .map((id) => [id, manifest(graphed.npmPackages[id].localPath)]),
    )
    let p = project(
      graphed,
      CHECKOUT,
      on.dir,
      inputs,
      manifests,
      on.options,
      Object.keys(globals),
      on.hosted,
      on.name != 'browser',
      new Set(
        on.importMap
          ? Object.keys(JSON.parse(Deno.readTextFileSync(on.importMap)).imports)
          : [],
      ),
    )
    lay(p, on.dir)
    for (let [name, text] of Object.entries(globals)) {
      put(`${on.dir}/${name}`, text)
    }
    for (let [name, text] of Object.entries(libs)) {
      put(`${on.dir}/lib/${name}.d.ts`, text)
    }
    put(
      tsconfig,
      JSON.stringify(replaced(p.config, Object.keys(libs)), null, 1),
    )
    let tsc = all
      ? await incremental(
        on.dir,
        await pool(on),
        (info) =>
          compile([
            '-p',
            tsconfig,
            '--pretty',
            'false',
            '--incremental',
            '--tsBuildInfoFile',
            info,
          ]),
        graphed.modules.flatMap((m) =>
          m.specifier.startsWith(`file://${CHECKOUT}/`)
            ? [
              relative(
                on.dir,
                decodeURIComponent(new URL(m.specifier).pathname),
              ),
            ]
            : []
        ),
        { environment: platform },
      )
      : await source([
        tsconfig,
        ...[...unproven, ...docs.filter((d) => unproven.includes(paged(d)))]
          .map((r) => `${CHECKOUT}/${r}`),
      ], until)
    // `--all` reports every file in the program; a page runs only some.
    let ran = on.name == 'browser' &&
      running(graphed, roots.map((r) => new URL(r, `file://${CHECKOUT}/`).href))
    let errors = reported(tsc.out).filter((d) => {
      let file = ran && failed([d])?.[0]
      return !file || ran && ran.has(new URL(file, `file://${CHECKOUT}/`).href)
    })
    if (errors.length) console.error(`${on.name} types\n${errors.join('\n')}`)
    let late = until != undefined && Date.now() >= until
    let unchecked = new Set(
      unreached(tsc.out, unproven, late && !tsc.success),
    )
    for (let path of unchecked) left.add(path)
    if (!unchecked.size && !tsc.success && !/error TS/.test(tsc.out)) {
      console.error(tsc.out, tsc.err)
      return false
    }
    let red = failed(errors)
    if (red) {
      remember(
        clear(graphed, roots, red).filter((r) => !unchecked.has(r))
          .map((r) => proven.get(r)!),
        TYPED,
      )
    }
    return !errors.length
  } finally {
    let made = [graph, tsconfig, ...docs.map((d) => `${CHECKOUT}/${d}`)]
    await Promise.all(made.map((path) => Deno.remove(path).catch(() => {})))
  }
}

/** Check independent host programs as soon as their generated imports are
 * ready. A generator shared by hosts still runs only once. */
export let programs = async (
  jobs: { made: string[]; check: () => Promise<boolean> }[],
  run: Run,
) => {
  let generating = new Map<string, Promise<boolean>>()
  let imports = (made: string[]) =>
    Promise.all(made.map((name) => {
      if (!generating.has(name)) {
        generating.set(name, run(['run', '--no-lock', '-A', name]))
      }
      return generating.get(name)!
    })).then((out) => out.every(Boolean))
  return (await Promise.all(
    jobs.map(async (job) => await imports(job.made) && await job.check()),
  )).every(Boolean)
}

/** Check `roots` in Deno's program and each host's entries in its own, at
 * once, each after the generated modules it imports are made: those `survey`
 * says it reaches, or without one every generator's. `preact` are roots a
 * Preact app loads, checked under both renderers. The roots `until` leaves
 * unchecked are added to `left`. */
let check = async (
  roots: string[],
  hosted: Host[],
  run: Run,
  snapshot?: Survey,
  all = false,
  preact: string[] = [],
  until?: number,
  left = new Set<string>(),
) => {
  let made = (roots: string[]) =>
    snapshot
      ? Object.entries(MADE)
        .filter(([, out]) => snapshot.reaches(roots, out))
        .map(([generator]) => generator)
      : Object.keys(MADE)
  let local = roots.filter((root) => !usesPreact(root))
  let legacy = [...new Set([...roots.filter(usesPreact), ...preact])]
  return await programs(
    [
      ...roots.length
        ? [{
          made: made(roots),
          check: async () => {
            let react = async () =>
              !local.length ||
              await program(deno(), local, snapshot, all, until, left)
            let preact = async () =>
              !legacy.length ||
              await program(
                deno('preact'),
                legacy,
                snapshot,
                all,
                until,
                left,
              )
            // `--all` compiles each program in a process of its own, so there
            // the two renderers take turns rather than hold a fourth.
            if (!all) {
              return (await Promise.all([react(), preact()])).every(Boolean)
            }
            let passed = await react()
            return await preact() && passed
          },
        }]
        : [],
      ...hosted.filter((h) => h.entries.length || h.bounds?.length).map((
        h,
      ) => ({
        made: made([...h.entries, ...h.bounds ?? []]),
        check: () =>
          program(
            h.platform,
            h.entries,
            snapshot,
            all,
            until,
            left,
            h.bounds,
          ),
      })),
    ],
    run,
  )
}

/** Check the types of the modules the `changed` paths reach: with a deadline
 * (`until`, epoch milliseconds), the nearest of them. `wide` says names were
 * already found not to narrow them. True means no error was
 * found; the modules it did not reach are added to `left`, and a check that
 * leaves any is not a pass. */
export let types = async (
  changed: string[],
  run: Run = spawn,
  snapshot?: Promise<Survey | undefined>,
  bodiesOnly = false,
  until?: number,
  left = new Set<string>(),
  wide = false,
) => {
  if (!changed.length) return true
  let on = await hosts()
  let entry = (p: string) => on.some((h) => h.entries.includes(p))
  if (
    !changed.some((p) => decides(p) || entry(p))
  ) return true
  let named: Awaited<ReturnType<typeof narrowed>>
  if (!bodiesOnly && !wide) {
    let all = await every()
    let s = await (snapshot ??= sourceSurvey(changed))
    named = s && await narrowed(changed, s, all)
  }
  // What names the retyped declarations is checked as a module alone is, in
  // the programs loading it: no host entry comes with it.
  if (named && until == undefined) {
    let only = await alone(named.roots, await snapshot, named.added)
    return await check(
      only.roots,
      only.hosted,
      run,
      only.survey,
      false,
      only.preact,
    )
  }
  let { roots, hosted, survey, preact, farther } = await reached(
    changed,
    on,
    snapshot,
    bodiesOnly,
    until != undefined,
    named?.roots,
  )
  if (until == undefined) {
    return await check(roots, hosted, run, survey, false, preact)
  }
  // The changed modules are a program of their own: their importers bring in
  // many times as much to parse, and would spend the time before either is
  // checked.
  let own = roots.filter((r) => changed.includes(r))
  let rest = roots.filter((r) => !changed.includes(r))
  let ok = await check(own, hosted, run, survey, false, [], until, left)
  if (ok && Date.now() < until) {
    ok = await check(rest, [], run, survey, false, [], until, left)
  } else for (let path of rest) left.add(path)
  for (let path of farther) left.add(path)
  return ok
}

if (import.meta.main) {
  let began = Date.now()
  await backgroundCheck()
  let own = !Deno.args.length && !Deno.env.get('TASKS_TEST_BASE')
  let all = Deno.args.includes('--all')
  let paths = Deno.args.filter((a) => !a.startsWith('--'))
  // A module left as it was needs no parser to say so.
  let still = async () => {
    let at = await base()
    let changed = new Set(await changes({ at }))
    let moved = paths.filter((p) => changed.has(p))
    return !moved.length ||
      unmoved(moved, await editsApart()({ at, paths: moved }))
  }
  // A few modules naming what was retyped are checked here too.
  let surveyed: Promise<Survey | undefined> | undefined
  // Names were already found not to narrow these modules, by the run that sent
  // this one here.
  let wide = Deno.args.includes('--wide')
  let few = async () => {
    if (MODULES.some((path) => !exists(`${CHECKOUT}/${path}`))) await made()
    let [all, s] = await Promise.all([every(), surveyed = sourceSurvey(paths)])
    let found = s && await narrowed(paths, s, all)
    wide = !found
    return found && await alone(found.roots, s, found.added)
  }
  // What the modules take is worked out while their edits are read.
  let named = !all && !wide && !!paths.length && paths.every(checked)
  let settled = named && still()
  settled && settled.catch(() => {})
  let just = named ? await (await settled ? alone(paths) : few()) : undefined
  let code = own || just ? undefined : await onRunner(
    'check:types',
    wide ? [...new Set([...Deno.args, '--wide'])] : Deno.args,
  )
  if (code != undefined) Deno.exit(code)
  if (!just) await made()
  let on = await hosts()
  let left = new Set<string>()
  let changed = all || paths.length
    ? paths
    : await changes({ at: Deno.env.get('TASKS_TEST_BASE') })
  let ok = all
    ? await check(
      await every(),
      on,
      spawn,
      undefined,
      all,
    )
    : just
    ? await check(
      just.roots,
      just.hosted,
      spawn,
      just.survey,
      false,
      just.preact,
    )
    : await types(
      changed,
      undefined,
      surveyed,
      false,
      own ? began + OWN_MS : undefined,
      left,
      wide,
    )
  if (left.size) {
    console.error(
      `INCOMPLETE | ${unfinished([...left], changed.filter(decides))}`,
    )
  }
  if (!ok) Deno.exit(1)
  if (left.size) Deno.exit(2)
}
