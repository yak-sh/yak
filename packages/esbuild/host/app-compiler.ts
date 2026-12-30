// The deploy's compile step (D-40376): what an app writes in TypeScript, or
// with an npm import, becomes code a runtime can load, at app_deploy and
// nowhere else. @yaks/esbuild says what needs compiling; yak-esbuild, the
// Worker behind the ESBUILD binding, has its container compile it; this file
// is the wiring between the two and the app's files.
//
// An app with nothing to compile is not compiled and nothing is called, so its
// deploy is the one it always was. For one that has:
//
// - the compiled worker goes to deploy_worker.ts in place of the source
//   modules, with any `.wasm` or `.txt` it imports carried beside it;
// - a compiled page script is kept under the app's `esbuild/` prefix and
//   served at its source's own address (files.ts), so `<script type="module"
//   src="main.ts">` just works while `main.ts` stays the file the agent wrote;
// - package-lock.json is written among the app's files when the build moved
//   it, so a version pins it and a rollback compiles the same code;
// - the seconds the compile took are counted on the space's meter beside the
//   sandbox's (meter.ts `countedSpend`), and refused at the same allowance,
//   unless yaks.app pays for it: a release made again only to carry a
//   platform fix (app-rerelease.ts `recompileRelease`) is ours, not the space's.
//
// A compile that fails refuses the deploy with the compiler's own lines, and
// nothing here has moved: the last release's worker and pages still serve.
//
// yak-esbuild also reads TypeScript as JavaScript for this Worker (`stripping`):
// for the walk that plans a compile, and for code mode's scripts.
import type { Answer, Ask, Plan, Strip } from '../mod.ts'
import type { Bucket, Objects } from '@yaks/blob'
import type { Bound as Fetcher } from '@yaks/workerd/fetch'
import {
  type Assets,
  BUILT,
  type Files,
  IMPORTS,
  LOCK,
  own,
  sourceOf,
} from './built.ts'
import { compilerStages } from './stages.ts'
import { keptPack, pagePacks, Unpacked } from './packs.ts'
import { type Catalog, pins, plan, Unplanned } from '../mod.ts'
import { resolved } from '../resolve.ts'
import { asked as registered } from './registry.ts'
import { catalogFor, catalogKey } from '../plan.ts'
import { pickedFrom, reachedIn } from './catalog-stream.ts'
import type { CompiledPackage, Toolkit } from '../compile.ts'
import { type Compile, type KeptPackage, PACKER, Unexported } from '../file.ts'
import {
  bareIn,
  type Hashed,
  hashedModules as hashed,
  type Modules,
  packageEntries as packaged,
  type Packing,
  packsFor,
  type Pinned,
  scriptsIn,
  serverModules as uploaded,
  type Staged,
  subpathsOf,
  uncompiled,
} from './hashed.ts'
import { KILLED, opened, PACKED_BY, REPLACED, UNKNOWN } from '../container.ts'
import { ESM, type Module } from '@yaks/cloudflare/app-scripts'
import { background, caught, defect, observer } from '@yaks/workerd/defects'
import { Unsent } from '@yaks/host/senders'
import { AttemptFailure, call, CallFailed } from '@yaks/outside'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { digest } from '@yaks/graph/sha256'
import { fillable, noted, valid as sharedPath } from './package-files.ts'
import {
  asset,
  current,
  cut,
  maker,
  RECORD,
  reread,
  type ToolkitEnv,
  used,
} from './compiler-toolkit.ts'
import { keepShared } from './shared-files.ts'
import { inFlight } from '@yaks/workerd/shared'
import { type Clock, pause, system } from '@yaks/fp'

/** What compiling takes from a host. */
export type Env = ToolkitEnv & {
  /** the platform’s own domain, where it has one of its own */
  APEX?: string
  BLOBS: Bucket
  CLOCK?: Clock
  HASHED_MODULES_SPACES?: string
  /** the compiler Worker; absent, whatever needs compiling is refused */
  ESBUILD?: Fetcher & { strip: Strip; compiled: Compile }
}

/** A space, as far as compiling reads one: the one that pays. */
export type Space = { slug: string; store: string }

/** An app, as far as compiling reads one. */
export type App = {
  slug: string
  source?: string | null
  files?: string | null
}

/** What of an app's wrangler config a compile reads. */
export type Config = {
  main?: string
  /** Compile browser entries only, without planning the server graph. */
  frontend?: boolean
  compatibility_flags?: string[]
  assets?: { directory?: string }
}

/** What the platform that compiles lends: where it serves, how it keeps an
 * app's files, and what a release before it holds. yaks.app's is
 * @yaks/release/compiler. */
export type CompileHost = {
  /** the origin compiled modules and packages are served from */
  origin: (env: Env) => string
  /** the bucket's files, a release's read through its index */
  objects: (bucket: Bucket) => Objects
  /** where an app's files are kept */
  prefix: (space: Space, app: App) => string
  /** what the release at `source` serves */
  assets: (files: Objects, source: string) => Promise<Assets>
  published: Modules['published']
  pages: Modules['pages']
}

/** A request's stopwatch, as far as a compile marks it. */
export type Stopwatch = {
  time: <T>(name: string, work: () => Promise<T>) => Promise<T>
  include: (header: string | null) => void
  since: () => (name: string) => unknown
}

/** The call a compile is made for. */
export type Ctx = { env: Env; clock?: Stopwatch }

/** Counts a compile's seconds on the space that pays for them. */
export type Count<S extends Space = Space> = (
  env: Env,
  space: S,
  cost: number,
  seconds: number,
) => Promise<unknown>

/** Why `space` has no compile seconds left, or null while it has some. */
export type Refused<S extends Space = Space> = (
  space: S,
  env: Env,
) => string | null

/** Who a compile's seconds are spent from: the space, for its own deploy, or
 * yaks.app, for a release it makes again to carry a fix of its own. */
export type Payer = 'space' | 'platform'
let CACHE = `${BUILT}.compile.json`
let MODULE = `${BUILT}.worker.js`
// Every compile sees the toolkit of the kernel accepting that deploy. Package
// changes update this kernel's catalog without changing the compiler Worker.
// It is 7.7 MB of package source, needed only when an app compiles, so it is
// one of this version's static assets (bin/compiler-packages.ts) read then:
// in the script, it was 40% of what every isolate loaded and parsed, each
// waking Store's included (T-123910, T-37974).
// Kept by the digest of the toolkit it is (compiler-toolkit.ts `maker`), which is read
// each invocation: a Store's isolate outlives the kernel deploy whose assets it
// read, and compiles with the catalog of the kernel serving now. A catalog
// that is not the toolkit it was asked for came from the other kernel of a
// deploy rolling out, and is kept by nobody: the one asked for is read from
// the bucket, where its deploy kept it (`catalogKey`).
//
// It is read as it streams, a package at a time, and only the packages asked
// for are kept, for one toolkit: a compile shares its isolate's 128 MB with
// every other request there. The whole catalog's text was 19 MB in memory, two
// bytes a character, and what it parsed to 14 MB more, which a compile, and
// each retry of the deploy it ended, held at once (bugs 27e2aa3e, 00881102,
// 5103f569).
let held: { made: string; catalog: Catalog } | undefined
let reading = {}
// The two kernels of a deploy answer the assets side by side, each path from
// a kernel of its own for 17 s and more (bugs 4116e0b6, 8e64e994). A toolkit
// whose catalog the bucket does not hold (kept 30 days, workers/yak/README.md)
// is read again with its catalog, a few times, before the compile is `Unsent`.
let AGREE = { tries: 4, wait: 5_000 }
class Disagree extends Unsent {}
// The toolkit packages `roots` reach, and any that supplies a renderer, or
// every package where no roots are given. It can answer more: what this
// isolate already holds.
let serving = async (
  host: CompileHost,
  env: Env,
  roots?: Iterable<string>,
): Promise<Catalog> => {
  for (let tries = 1;; tries++) {
    try {
      return await agreed(host, env, roots)
    } catch (e) {
      if (!(e instanceof Disagree)) {
        throw e instanceof Unsent ? unsent('', e) : e
      }
      if (tries >= AGREE.tries) {
        // No kept catalog and no agreement is ours to fix: a bug, where an
        // `Unsent` alone is a warning (T-10870).
        defect(e, { request: 'compiler catalog' }, { level: 'error' })
        throw e
      }
      reread(env)
      await pause(AGREE.wait, env.CLOCK ?? system)
    }
  }
}
let agreed = async (
  host: CompileHost,
  env: Env,
  roots?: Iterable<string>,
): Promise<Catalog> => {
  let kit = await current(env)
  let made = await maker(env)
  let holding = () => held?.made == made ? held.catalog : undefined
  let had = holding()
  let names = reachedIn(kit, roots)
    .filter((name) => !had || !Object.hasOwn(had, name))
  if (had && !names.length) return had
  return await inFlight(reading, [made, ...names].join('\n'), async () => {
    let wanted = new Set(names)
    let none = true
    let got = await asset(env, '/_compiler/packages.json', (r) => {
      none = false
      return pickedFrom(r.body!, wanted, kit)
    }) as Catalog | null
    if (none) throw new Error('no compiler catalog among the assets')
    if (!got) {
      let kept = await host.objects(env.BLOBS).open(catalogKey(made))
      got = kept && await pickedFrom(await kept.read(), wanted, kit)
    }
    if (!got) {
      throw new Disagree(
        'yaks.app is between two versions while this compiles; try again ' +
          'in a minute',
        60_000,
      )
    }
    // What was held as this began, and what another read brought meanwhile.
    let catalog = { ...had, ...holding(), ...got }
    held = { made, catalog }
    return catalog
  })
}

// The toolkit packages `ask` can read, by the rule that sends them
// (`catalogFor`), told from the digests alone.
let askedOf = async (env: Env, ask: Ask): Promise<string[]> =>
  Object.keys(catalogFor(
    ask,
    Object.fromEntries(
      Object.entries(await current(env)).map(([name, { version, uses }]) => [
        name,
        {
          files: {},
          dependencies: Object.fromEntries(
            uses.map((dep) => [dep, 'platform']),
          ),
          version,
        },
      ]),
    ),
  ))

type Cache = {
  compiler: string
  worker?: { hash: string; main: string }
  pages: Record<string, string>
  assets?: string[]
  plan?: Plan
  source?: Files
  main?: string
  flags?: string[]
  served?: string
}

/** Each compiled page entry's source paths from the last saved plan, or
 * null where this state has no compile plan. */
export let pageInputs = async (
  read: (path: string) => Promise<Uint8Array | null>,
): Promise<Plan['inputs']['pages'] | null> => {
  let bytes = await read(CACHE)
  return bytes
    ? (JSON.parse(decode(bytes)) as Cache)
      .plan?.inputs.pages ?? null
    : null
}

/** What the compile step hands the rest of the release. */
export type Compiled = {
  /** The compiled worker, when the server source needed compiling: the app's
   * own source path, and the modules to upload in place of it. */
  worker?: { source: string; main: string; modules: Module[] }
  /** What the deploy says about it. */
  lines: string[]
}

let encode = (text: string) => new TextEncoder().encode(text)
let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

// A release index already knows the digest of every source file. A graph
// cannot change if its paths and the bytes it read to form the plan did not.
let samePlan = (
  old: Cache | null,
  source: Files | null,
  main: string | undefined,
  flags: string[],
  compiler: string,
  served: string | undefined,
) => {
  if (
    !old?.plan || !old.source || !source || old.compiler != compiler ||
    old.main != main || JSON.stringify(old.flags) != JSON.stringify(flags) ||
    old.served != served
  ) {
    return false
  }
  let paths = Object.keys(source)
  return paths.length == Object.keys(old.source).length &&
    paths.every((path) => path in old.source!) &&
    [...old.plan.reads, 'package.json', LOCK].every((path) =>
      source[path] == old.source![path]
    )
}

// A bundle depends only on its own graph, the installed packages, the
// compiler release, and for a page, the pages that share its pack. Other app
// files may change without changing its bytes.
let fingerprint = (
  ask: Ask,
  paths: string[],
  compiler: string,
  flags: string[],
  together?: string[][],
) =>
  digest(encode(JSON.stringify({
    compiler,
    flags,
    ...together ? { together } : {},
    files: Object.fromEntries(
      [...new Set([...paths, 'package.json', LOCK])]
        .filter((path) => path in ask.files).sort()
        .map((path) => [path, ask.files[path]]),
    ),
  })))

let fingerprints = async (
  ask: Ask,
  inputs: Plan['inputs'],
  compiler: string,
) => ({
  worker: ask.worker
    ? await fingerprint(ask, inputs.worker ?? [], compiler, ask.worker.flags)
    : undefined,
  pages: Object.fromEntries(
    await Promise.all(ask.pages.map(async (entry) => [
      entry,
      await fingerprint(
        ask,
        inputs.pages[entry],
        compiler,
        [],
        ask.together ?? [],
      ),
    ])),
  ),
})

// What an ask names, for the deploy's answer.
let named = (ask: Ask) =>
  [
    ...(ask.worker ? [ask.worker.entry] : []),
    ...ask.pages,
  ].join(', ')

let UNREACHED = "The deploy could not reach the compiler for this app's " +
  'TypeScript and npm imports; the draft remains private and the last ' +
  'release still serves — deploy again'

let unsent = (why: string, e: unknown, cause: unknown = e) =>
  new Unsent(
    `${UNREACHED} (${why}${e instanceof Error ? e.message : e})`,
    undefined,
    undefined,
    { cause },
  )

// A failure no wait gets past, so a bug at once, where an `Unsent` alone is a
// warning. The deploy still hears that it can be asked for again.
let broken = (why: string, e: unknown) => {
  defect(e, { request: 'esbuild' }, { level: 'error' })
  return unsent(why, e)
}

/** A job posted to the compiler, and its answer as the container sealed it
 * (@yaks/esbuild/container `sealed`). A job compiles the same each time it is
 * sent (@yaks/esbuild/forward), so one the runtime cut off is sent again, and
 * so is one whose answer arrived otherwise than sealed: bytes have arrived
 * with some moved elsewhere in the body, still JSON (bug 7d531594). Either is
 * `Unsent` the second time, and so at once is a job whose container stopped
 * (`REPLACED`). */
export let job = async (
  env: Pick<Env, 'ESBUILD'>,
  body: string,
): Promise<Response> => {
  try {
    return await call(
      {
        service: 'compiler',
        name: 'job',
        // Nothing is kept until its answer is whole, so it goes again.
        replay: { kind: 'read' },
        attempts: 2,
        transient: ({ error, response }) =>
          !!response || error instanceof Damaged || cut(error),
        // The compiler Worker has already sent a job whose container stopped
        // to another one (@yaks/esbuild/forward).
        retryDelay: ({ response }) => response ? undefined : 0,
      },
      async () => {
        let r = await env.ESBUILD!.fetch(
          new Request('https://esbuild.invalid/', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-yak-compiler-job': '1',
            },
            body,
          }),
        )
        let bytes = await opened(r)
        if (!bytes) throw new Damaged()
        let answer = new Response(bytes, {
          status: r.status,
          statusText: r.statusText,
          headers: r.headers,
        })
        if (r.status == REPLACED) throw new AttemptFailure({ response: answer })
        return answer
      },
      { observe: observer() },
    )
  } catch (e) {
    if (!(e instanceof CallFailed)) throw e
    let { raw } = e
    if (raw instanceof Response) {
      let said = (await raw.text()).slice(0, 400)
      throw unsent(`yak-esbuild ${raw.status}: `, said, e)
    }
    if (raw instanceof Damaged) {
      throw unsent('its answer arrived damaged twice', '', e)
    }
    if (cut(raw)) throw unsent('it was cut off twice: ', raw, e)
    throw raw
  }
}

// An answer that arrived otherwise than its container sealed it.
class Damaged extends Error {}

/** The compiler, over the binding. An interrupted or unreachable compiler
 * is `Unsent`, so a remake's run tries again (@yaks/effects `patient`). The
 * compiler's answer arrives sealed ({@link job}), so one that will not parse is
 * ours to fix: it and any other failure that is not the compiler's silence are
 * reported ({@link broken}), as is a container killed on the retry. */
let asked = async (
  host: CompileHost,
  env: Env,
  ask: Ask,
  app: App,
  clock?: Ctx['clock'],
): Promise<Answer> => {
  let r: Response
  try {
    r = await job(
      env,
      JSON.stringify({
        ask,
        catalog: catalogFor(
          ask,
          await serving(host, env, await askedOf(env, ask)),
        ),
        shared: true,
        origin: host.origin(env),
      }),
    )
  } catch (e) {
    if (e instanceof Unsent) throw e
    throw broken('', e)
  }
  clock?.include(r.headers.get('server-timing'))
  clock?.include(compilerStages(r.headers.get('server-timing')))
  if (r.ok) {
    try {
      return await r.json()
    } catch (e) {
      throw broken('its answer does not parse: ', e)
    }
  }
  let said = (await r.text()).slice(0, 400)
  caught(new Error(`yak-esbuild ${r.status}: ${said}`), {
    request: 'esbuild',
    app: app.slug,
  })
  if (r.status != KILLED) throw refuse('unavailable', UNREACHED)
  throw refuse(
    'limit',
    refusalWords(
      `the compiler's container was killed while compiling ${named(ask)}. `,
      'The draft remains private and the last release still serves. Try ',
      commandRef('app_deploy'),
      ' again. If it keeps running out of memory, import less code in the page scripts or worker.',
    ),
  )
}

/** Compile an executable module with the same compiler and dependencies as
 * an app release, leaving the draft and published files untouched. */
export let compileEntry = <S extends Space>(
  host: CompileHost,
  count: Count<S>,
  refused: Refused<S>,
) =>
async (
  ctx: Ctx,
  space: S,
  app: App,
  source: Omit<import('../mod.ts').App, 'entryOnly' | 'strip'>,
): Promise<{ main: string; code: string }> => {
  if (!ctx.env.ESBUILD) {
    throw refuse('unavailable', 'The app compiler is unavailable')
  }
  let no = refused(space, ctx.env)
  if (no) throw refuse('limit', no)
  let entry
  try {
    entry = await plan({
      ...source,
      entryOnly: true,
      strip: stripping(ctx.env),
    })
  } catch (error) {
    if (error instanceof Unplanned || error instanceof SyntaxError) {
      throw refuse('arguments', error.message)
    }
    throw error
  }
  if (!entry?.ask.worker) throw refuse('missing', 'No app module to compile')
  let began = Date.now()
  try {
    let answer = await asked(host, ctx.env, entry.ask, app, ctx.clock)
    if (answer.errors.length) {
      throw refuse('arguments', answer.errors.join('\n'))
    }
    if (!answer.worker) {
      throw new Error('Compiler omitted the requested app module')
    }
    return answer.worker
  } finally {
    await count(
      ctx.env,
      space,
      0,
      Math.max(1, Math.ceil((Date.now() - began) / 1000)),
    )
  }
}

// A package version packed by the compiler's container, its tarballs noted
// as homes the platform fills.
let packedIn = async (
  host: CompileHost,
  env: Env,
  name: string,
  version: string,
  toolkit?: Toolkit,
  subpath?: string,
): Promise<CompiledPackage> => {
  let r = await job(
    env,
    JSON.stringify({
      package: { name, version, toolkit, subpath },
      origin: host.origin(env),
    }),
  )
  if (r.status == 404 && subpath) {
    await r.body?.cancel()
    throw new Unexported(subpath)
  }
  if (!r.ok) {
    throw new Error(
      `yak-esbuild ${r.status} compiling ${name}@${version}: ${
        (await r.text()).slice(0, 400)
      }`,
    )
  }
  let compiled: CompiledPackage = await r.json()
  for (let [sha256, tarball] of Object.entries(compiled.tarballs)) {
    if (!fillable(sha256, tarball)) {
      throw new Error(`${name}@${version} names a home ${tarball} fills`)
    }
  }
  await noted(host.objects(env.BLOBS), compiled.tarballs)
  return compiled
}

/** A stage of compiling timed by the caller's clock: its name, the work, and
 * what it was of (a package's name and version, a page's roots) where there
 * is one. */
export type Timer = Staged

let untimed: Timer = (_, work) => work()

/** How yaks.app compiles and keeps modules (@yaks/esbuild/hashed): each
 * file in the compiler Worker, those a release compiles kept in the bucket as
 * one batch, and each package version in its container, kept once for every
 * app in the bucket and served from `/__m/` on the platform's origin.
 * `time` hears each package it waited on the container to pack. */
export let compiling =
  (host: CompileHost) => (env: Env, time: Timer = untimed): Modules => ({
    compile: (path, source, options) => {
      if (!env.ESBUILD) {
        throw refuse(
          'unavailable',
          'this platform has no compiler bound here (ESBUILD)',
        )
      }
      return env.ESBUILD.compiled(path, source, options)
    },
    store: host.objects(env.BLOBS),
    resolve: async (want) =>
      (await resolved(want, undefined, undefined, registered)).pins,
    // A package version packed in the container: kept once for the platform,
    // so a release or preview waits on one only where nobody has packed it.
    pack: ({ name, version, toolkit, subpath }) =>
      time(
        'pack',
        () => packedIn(host, env, name, version, toolkit, subpath),
        `${subpath ?? name}@${version}`,
      ),
    catalog: (roots) => serving(host, env, roots),
    bundle: async (pack) => {
      let r = await job(env, JSON.stringify({ pack }))
      // A container older or newer than this kernel, while a deploy rolls
      // containers out, packs by other rules than the pack's key names: the
      // page loads its modules and asks again.
      if (
        r.status == UNKNOWN ||
        (r.ok || r.status == 422) && r.headers.get(PACKED_BY) != String(PACKER)
      ) {
        await r.body?.cancel()
        throw new Unready()
      }
      // The same modules never pack: the compiler says why, and no page asks
      // again.
      if (r.status == 422) throw new Unpacked(await r.text())
      if (!r.ok) {
        throw new Error(
          `yak-esbuild ${r.status} packing ${pack.roots.join(', ')}: ${
            (await r.text()).slice(0, 400)
          }`,
        )
      }
      return await r.json()
    },
    origin: host.origin(env),
    published: host.published,
    pages: host.pages,
  })

// This isolate's pages' packs (@yaks/esbuild/packs).
let packing = pagePacks()

/** The pack of a page's modules from `roots` (@yaks/esbuild/hashed
 * `packFor`), where one is kept. A page whose pack is not kept yet loads its
 * modules, and its pack is made behind it: a release goes live on its
 * modules and switches to its pack once kept. */
export let pagePack = (host: CompileHost) =>
(
  env: Env,
  roots: string[],
  assets: Assets,
): Promise<Packing | null> =>
  env.ESBUILD
    ? packing(roots, assets, {
      read: (key) => keptPack(compiling(host)(env), key),
      start: (roots, assets) => packed(host)(env, roots, assets),
      hold: (work) =>
        background(
          work.then(() => {}, (e) => caught(e, { request: 'esbuild pack' })),
        ),
    })
    : Promise.resolve(null)

// A compiler that cannot pack yet (`UNKNOWN`).
class Unready extends Error {
  override name = 'Unready'
}

/** The pack of a page's modules, made now unless one is kept: what a page
 * another Worker answers asks for (facets/kernel-worker.ts `Site.pack`).
 * Null while the compiler cannot pack yet, and the page asks again. */
export let packed = (host: CompileHost) =>
async (
  env: Env,
  roots: string[],
  assets: Assets,
): Promise<Packing | null> => (await packedPages(host)(env, [roots], assets))[0]

// Pages' packs, each by its roots, made in one compile unless kept
// (@yaks/esbuild/hashed `packsFor`).
export let packedPages = (host: CompileHost) =>
(
  env: Env,
  pages: string[][],
  assets: Assets,
  time: Timer = untimed,
): Promise<(Packing | null)[]> =>
  packsFor(compiling(host)(env), pages, assets, time).catch((e) => {
    if (e instanceof Unready) return pages.map(() => null)
    throw e
  })

/** A package version's entries, compiled once for the platform by the
 * compiler's container the first time anything names it (D-499). */
export let packageEntries = (host: CompileHost) =>
(
  env: Env,
  name: string,
  version: string,
  toolkit?: Toolkit,
  subpath?: string,
): Promise<KeptPackage> =>
  packaged(compiling(host)(env), name, version, toolkit, subpath)

/** Compile each package a release's lock pins, and each toolkit package it
 * was made of, that nobody has compiled before, behind the deploy. */
let releasePackages = async (
  host: CompileHost,
  env: Env,
  lock: string | null,
  record: Record<string, string>,
  imported: Set<string>,
) => {
  if (!env.ESBUILD) return
  let reached = Object.keys(record)
  let catalog = reached.length ? await serving(host, env, reached) : {}
  await packagesNamed(host, env, [
    ...Object.entries(pins(lock)),
    ...Object.entries(record).flatMap(([name, version]) =>
      catalog[name]?.version == version
        ? [[name, version, catalog[name]] as Pinned]
        : []
    ),
  ], imported)
}

/** Compile each toolkit package the serving catalog names that nobody has
 * compiled before, as a new kernel starts (@yaks/release/kernel-started): a release
 * that names a toolkit version first finds it kept, rather than packing it
 * in the container and putting each of its modules on its way to live. */
export let toolkitCompiled =
  (host: CompileHost) => async (env: Env): Promise<void> => {
    if (!env.ESBUILD) return
    let catalog = await serving(host, env)
    await packagesNamed(
      host,
      env,
      Object.entries(catalog).map(([name, kit]) => [name, kit.version, kit]),
    )
  }

/** Compile each of `named` that nobody has compiled before: one at a time,
 * since they share the compiler's container. A specifier imported that is no
 * entry of its package (a pattern export's,
 * `three/addons/controls/OrbitControls.js`) is compiled alone. */
let packagesNamed = async (
  host: CompileHost,
  env: Env,
  named: Pinned[],
  imported: Set<string> = new Set(),
) => {
  let kept: (KeptPackage | undefined)[] = []
  for (let [name, version, toolkit] of named) {
    kept.push(
      await packageEntries(host)(env, name, version, toolkit).catch((e) =>
        void caught(e, {
          request: 'esbuild package',
          package: `${name}@${version}`,
        })
      ),
    )
  }
  await subpathsOf(compiling(host)(env), named, kept, imported, true).catch((
    e,
  ) => caught(e, { request: 'esbuild package subpaths' }))
}

/** Whether `space`'s apps release their scripts as modules of their own
 * (`HASHED_MODULES_SPACES`, slugs, or `*` for every space). */
/// hashing({ HASHED_MODULES_SPACES: '*' }, { slug: 'ada' }) -> true
/// hashing({ HASHED_MODULES_SPACES: 'checks, ada' }, { slug: 'ada' }) -> true
/// hashing({ HASHED_MODULES_SPACES: 'checks' }, { slug: 'ada' }) -> false
export let hashing = (
  env: Pick<Env, 'HASHED_MODULES_SPACES'>,
  space: Pick<Space, 'slug'>,
): boolean =>
  (env.HASHED_MODULES_SPACES ?? '').split(',').map((s) => s.trim())
    .some((one) => one == '*' || one == space.slug)

/** An app's server source compiled one file at a time for its Worker's
 * upload (@yaks/esbuild/hashed `serverModules`), with the files it imports
 * as they are (`.wasm`, `.txt`) read raw, and where its modules are kept
 * together for the next release (`server`), which reads the release
 * before's (`previous`) in place of a module at a time. Undefined when it
 * uploads as written; null when the container must build it. */
export let serverModules = (host: CompileHost) =>
async (
  env: Env,
  hashed: Hashed,
  main: string,
  files: Files,
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>,
  previous?: string,
): Promise<
  { worker: NonNullable<Compiled['worker']>; server: string } | null | undefined
> => {
  let raw = async (path: string) => {
    let bytes = await read(path)
    if (!bytes) throw new Error(`release bytes of ${path} are missing`)
    return bytes
  }
  let upload = await uploaded(
    compiling(host)(env),
    hashed,
    main,
    files,
    async (path) => decode(await raw(path)),
    previous,
  )
  if (!upload) return upload
  let carried = await Promise.all(upload.carry.map(async (name) => {
    return { name, bytes: await raw(name) }
  }))
  return {
    worker: {
      source: main,
      main,
      modules: [
        ...upload.modules.map(({ name, code }) => ({
          name,
          bytes: encode(code),
          type: ESM,
        })),
        ...carried,
      ],
    },
    server: upload.server,
  }
}

/** A release's scripts as modules of their own (@yaks/esbuild/hashed),
 * compiled and kept as yaks.app does (`compiling`). */
export let hashedModules = (host: CompileHost) =>
(
  env: Env,
  files: Files,
  read: (path: string) => Promise<string | null>,
  previous: Hashed | null = null,
  time?: Timer,
): Promise<Hashed | null> =>
  hashed(compiling(host)(env, time), files, read, previous).catch((error) => {
    if (error instanceof Unplanned) throw refuse('arguments', error.message)
    throw error
  })

/** A release's scripts as modules of their own and its server source
 * (`main`, where it has one) as the upload that links them (D-499), made of
 * the files `blobs` holds under `prefix`, each listed in `manifest`, beside
 * what the release before (`before`, its source) made. The lock the modules
 * were made of goes into the release where its own pinned too little. Null
 * where they cannot be made so, and the bundle compile makes the release.
 * A `copy` takes `before`'s packages as that release compiled them
 * (`Hashed.pinned`): a publication's, which it is a copy of. */
export let hashedRelease = (host: CompileHost) =>
async (
  env: Env,
  blobs: Objects,
  prefix: string,
  manifest: () => Files,
  main: string | null,
  before: string | null | undefined,
  time: Timer = untimed,
  copy = false,
): Promise<
  { hashed: Hashed; worker?: NonNullable<Compiled['worker']> } | null
> => {
  let bytesAt = (path: string) => blobs.read(prefix + path)
  let prior: Assets = {}
  let hashed = await time('modules', async () => {
    // What the release before made modules of, which a release of no
    // script never reads.
    prior = before && scriptsIn(manifest()).length
      ? await host.assets(blobs, before).catch(() => ({} as Assets))
      : {}
    let made = await hashedModules(host)(
      env,
      manifest(),
      async (path) => {
        let bytes = await bytesAt(path)
        return bytes && decode(bytes)
      },
      {
        modules: Object.fromEntries(
          Object.entries(prior).flatMap(([path, a]) =>
            a.module ? [[path, a.module]] : []
          ),
        ),
        imports: prior[IMPORTS]?.imports ?? {},
        subpaths: prior[IMPORTS]?.subpaths ?? [],
        basis: prior[IMPORTS]?.basis ?? '',
        pinned: copy && !!prior[IMPORTS]?.basis,
        graph: prior[IMPORTS]?.graph ?? {},
        later: prior[IMPORTS]?.later,
        linking: prior[IMPORTS]?.linking,
        loose: prior[IMPORTS]?.loose,
        batches: prior[IMPORTS]?.batches,
        sheets: prior[IMPORTS]?.sheets,
      },
      time,
    )
    if (made?.lock) await blobs.put(prefix + LOCK, encode(made.lock))
    return made
  })
  if (!hashed) return null
  if (!main) return { hashed }
  let server = await time('server', () =>
    serverModules(host)(
      env,
      hashed,
      main,
      manifest(),
      bytesAt,
      prior[IMPORTS]?.server,
    ))
  if (server === null) return null
  return server
    ? { hashed: { ...hashed, server: server.server }, worker: server.worker }
    : { hashed }
}

/** TypeScript and JSX read as JavaScript by yak-esbuild, over the binding.
 * sucrase is in that Worker's upload rather than this one's, where every
 * isolate compiled it at start for the few requests that strip (T-133988). A
 * source that does not parse throws its SyntaxError, which the binding
 * carries as it is; a compiler missing or out of reach refuses. */
export let stripping = (env: Env): Strip => async (path, source) => {
  if (!env.ESBUILD) {
    throw refuse(
      'unavailable',
      `${path} must be compiled, and this platform has no compiler bound ` +
        'here (ESBUILD)',
    )
  }
  try {
    return await env.ESBUILD.strip(path, source)
  } catch (e) {
    if (e instanceof SyntaxError) throw e
    caught(e, { request: 'esbuild strip' })
    throw refuse(
      'unavailable',
      `could not reach the compiler to read ${path}; nothing has moved, so ` +
        'try again',
    )
  }
}

/** Validate the compiler's resources before writing any of its output. An
 * app-owned path, an invalid shared path or package home, or a file that is
 * not text, leaves all files untouched. */
export let writeResources = async (
  blobs: Pick<Objects, 'put' | 'has'>,
  prefix: string,
  paths: string[],
  assets: string[],
  answer: Pick<Answer, 'pages' | 'assets' | 'shared' | 'tarballs'>,
): Promise<void> => {
  // Shared modules are platform assets, never owned or swept by an app.
  // Upload them before selecting this release; older releases keep referring
  // to their own immutable URLs when a later catalog produces different ones.
  for (let path of Object.keys(answer.shared ?? {})) {
    if (!sharedPath(path)) {
      throw refuse('arguments', `invalid compiler shared resource: ${path}`)
    }
  }
  for (let [sha256, tarball] of Object.entries(answer.tarballs ?? {})) {
    if (!fillable(sha256, tarball)) {
      throw refuse('arguments', `invalid compiler package home: ${tarball}`)
    }
  }
  // A file is text. A compiler of another release may answer one in another
  // form, and writing that as text would keep a wrong file at an immutable
  // shared address, so nothing is written.
  let bodies = { ...answer.pages, ...answer.assets, ...answer.shared }
  if (Object.values(bodies).some((body) => typeof body != 'string')) {
    throw refuse(
      'unavailable',
      refusalWords(
        'the compiler answered in a form this platform does not read; the ',
        'draft remains private and the last release still serves — ',
        commandRef('app_deploy'),
        ' again',
      ),
    )
  }
  for (let path of assets) {
    if (
      !path.startsWith('__packages/') ||
      /[\\?#%]/.test(path) ||
      path.split('/').some((p) => !p || p == '.' || p == '..') ||
      paths.includes(path)
    ) {
      throw refuse(
        'arguments',
        `compiler resource conflicts with app path: ${path}`,
      )
    }
  }
  await Promise.all([
    ...Object.entries({ ...answer.pages, ...answer.assets }).map((
      [path, code],
    ) => blobs.put(prefix + BUILT + path, encode(code))),
    keepShared(blobs, answer.shared ?? {}),
    noted(blobs, answer.tarballs ?? {}),
  ])
}

/** The last compile's cache and worker module, where it left them. */
export type Leftover = [
  Uint8Array<ArrayBuffer> | null,
  Uint8Array<ArrayBuffer> | null,
]

/**
 * What the last compile left in the release being made: its cache, and the
 * worker module that cache may name, read together and before anything else
 * of the release is known, since neither depends on its config or its files.
 * A release that names `keys` reads the module only where it holds one.
 */
export let leftover = (host: CompileHost) =>
(
  files: Objects,
  space: Space,
  app: App,
  keys?: string[],
): Promise<Leftover> => {
  let prefix = `${host.prefix(space, app)}/`
  let left = Promise.all([
    files.read(prefix + CACHE),
    !keys || keys.includes(MODULE) ? files.read(prefix + MODULE) : null,
  ])
  left.catch(() => {})
  return left
}

/**
 * Compile what this release of the app needs compiled, refusing the release
 * when it cannot be. `config` is the app's parsed wrangler config, `keys`
 * every key under the app, from its root, and `left` the {@link leftover} a
 * caller began reading earlier.
 */
export let compiled = <S extends Space>(
  host: CompileHost,
  count: Count<S>,
  refused: Refused<S>,
) =>
async (
  ctx: Ctx,
  space: S,
  app: App,
  config: Config,
  keys: string[],
  files: Objects = host.objects(ctx.env.BLOBS),
  manifest: () => Files | null = () => null,
  retained: boolean = false,
  payer: Payer = 'space',
  left: Promise<Leftover> = leftover(host)(files, space, app, keys),
): Promise<Compiled> => {
  let blobs = files
  let prefix = `${host.prefix(space, app)}/`
  let paths = own(keys)
  let held = keys.filter((k) => k.startsWith(BUILT))
  let read = (path: string) => blobs.read(prefix + path)
  let source = manifest()
  let has = new Set(paths)
  let main = config.frontend ? undefined : sourceOf(config, (p) => has.has(p))
  let served = config.assets?.directory
  let old: Cache | null = null
  let planning = ctx.clock?.since()
  // What made the saved compile, and what makes this one: the toolkit and
  // the compiler, never the kernel's version, which every deploy moves.
  let [[saved, savedWorker], compiler] = await Promise.all([
    left,
    maker(ctx.env),
  ])
  if (saved) {
    try {
      old = JSON.parse(decode(saved))
    } catch (e) {
      caught(e, { request: 'compile cache', app: app.slug })
    }
  }
  // Installing a published release carries its completed build, including
  // the compiler identity used to fingerprint it. It is not rebuilt with a
  // newer toolkit merely because another app is taking that release; once the
  // copy serves, a toolkit that has moved on remakes it like any release
  // (compiler-toolkit.ts).
  if (retained && old) compiler = old.compiler
  let planned
  try {
    planned = samePlan(
        old,
        source,
        main,
        config.compatibility_flags ?? [],
        compiler,
        served,
      )
      ? old!.plan!
      : await plan({
        paths,
        read,
        main,
        flags: config.compatibility_flags,
        served,
        strip: stripping(ctx.env),
      })
  } catch (e) {
    if (e instanceof Unplanned) throw refuse('arguments', e.message)
    throw e
  }
  let drop = (keep: Set<string>) =>
    Promise.all(
      held.filter((k) => !keep.has(k))
        .map((k) => blobs.delete(prefix + k)),
    )
  if (!planned) {
    await drop(new Set())
    return { lines: [] }
  }
  let { ask, notes, inputs } = planned
  let hashes = await fingerprints(ask, inputs, compiler)
  planning?.('compiler_plan')
  let oldWorker = old?.compiler == compiler &&
      old.worker?.hash == hashes.worker && old.worker?.main
    ? savedWorker
    : null
  let stale = (entry: string) =>
    old?.compiler != compiler || old.pages?.[entry] != hashes.pages[entry] ||
    !held.includes(BUILT + entry)
  let pending: Ask = {
    ...ask,
    worker: oldWorker ? undefined : ask.worker,
    // Pages an HTML page loads together import one pack of the shared
    // modules they reach (@yaks/esbuild `pack`), so an app's pages compile
    // together or not at all: a page kept from an older compile beside a new
    // one would load a second copy of each.
    pages: ask.pages.some(stale) ? ask.pages : [],
  }
  if (retained && (pending.worker || pending.pages.length)) {
    throw refuse(
      'missing',
      `the published release has no matching compiled output for ${
        named(pending)
      }; ` +
        'publish a complete release before installing it',
    )
  }
  let took = 0
  let answer: Answer = {
    pages: {},
    assets: {},
    installed: [],
    notes: [],
    errors: [],
  }
  if (pending.worker || pending.pages.length) {
    if (!ctx.env.ESBUILD) {
      throw refuse(
        'unavailable',
        `${named(ask)} must be compiled, and this platform has no compiler ` +
          'bound here (ESBUILD); the draft remains private and the last ' +
          'release still serves',
      )
    }
    let paying = payer == 'space'
    let no = paying && refused(space, ctx.env)
    if (no) {
      throw refuse(
        'limit',
        `This release needs to compile ${named(pending)}. ${no}`,
      )
    }
    let began = Date.now()
    try {
      let asking = ctx.clock?.since()
      answer = await asked(host, ctx.env, pending, app, ctx.clock)
      asking?.('compiler_asked')
    } finally {
      took = (Date.now() - began) / 1000
      if (paying) {
        let spending = ctx.clock?.since()
        await count(ctx.env, space, 0, Math.max(1, Math.ceil(took)))
        spending?.('compiler_spend')
      }
    }
  }
  if (answer.errors.length) {
    throw uncompiled(named(ask), answer.errors)
  }
  let missed = pending.pages.filter((entry) => !(entry in answer.pages))
  if (pending.worker && !answer.worker || missed.length) {
    let error = new Error(`compiler omitted ${
      [
        ...pending.worker ? [pending.worker.entry] : [],
        ...missed,
      ].join(', ')
    }`)
    caught(error, { request: 'esbuild', app: app.slug })
    throw refuse('unavailable', 'the compiler returned an incomplete build')
  }
  // A worker reads its packages' resources beside it, and a compile of pages
  // alone answers none: a worker kept as compiled keeps the ones it has.
  let assets = pending.worker || !ask.worker && pending.pages.length
    ? Object.keys(answer.assets ?? {})
    : old?.assets ?? []
  let resources = () => writeResources(blobs, prefix, paths, assets, answer)
  await (ctx.clock
    ? ctx.clock.time('compiler_resources', resources)
    : resources())
  let keeping = ctx.clock?.since()
  let builtWorker = answer.worker
    ? { main: answer.worker.main, bytes: encode(answer.worker.code) }
    : oldWorker && old?.worker?.main
    ? { main: old.worker.main, bytes: oldWorker }
    : null
  let reused = [
    ...ask.worker && !pending.worker ? [ask.worker.entry] : [],
    ...ask.pages.filter((page) => !pending.pages.includes(page)),
  ]
  let lines = [
    ...(pending.worker || pending.pages.length
      ? [`compiled ${named(pending)} (${took.toFixed(1)}s)`]
      : []),
    ...(reused.length ? [`reused ${reused.join(', ')}`] : []),
    ...notes,
    ...answer.notes,
  ]
  let lock = answer.lock
  let locking = async (lock: string) => {
    let was = await read(LOCK)
    if (!was || new TextDecoder().decode(was) != lock) {
      // Into the release being made, by its bytes: the version it lands in
      // keeps the lock it replaced (written.ts).
      await blobs.put(prefix + LOCK, encode(lock))
    }
  }
  if (lock != null) {
    lines.push(
      `${LOCK} pins ${answer.installed.join(', ') || 'nothing'}; the next ` +
        'deploy installs the same versions',
    )
  }
  let current = answer.lock == null || answer.lock == ask.files[LOCK] ? ask : {
    ...ask,
    files: { ...ask.files, [LOCK]: answer.lock },
  }
  // What the compile left is written at once, the cache that names it last:
  // a cache never names a worker or pages this compile failed to keep.
  let [final] = await Promise.all([
    current == ask ? hashes : fingerprints(current, inputs, compiler),
    answer.worker && blobs.put(prefix + MODULE, encode(answer.worker.code)),
    lock != null && locking(lock),
    // What it was made of, read wherever the release serves (compiler-toolkit.ts). A
    // published release installed as it is keeps the record it came with:
    // its build is the one its publisher's toolkit made.
    !retained && used(ctx.env, current.files['package.json'] ?? null).then(
      (record) => {
        background(
          releasePackages(
            host,
            ctx.env,
            current.files[LOCK] ?? null,
            record,
            bareIn(current.files),
          )
            .catch((e) => caught(e, { request: 'esbuild packages' })),
        )
        return blobs.put(prefix + RECORD, encode(JSON.stringify(record)))
      },
    ),
    drop(
      new Set([
        CACHE,
        RECORD,
        ...(ask.worker ? [MODULE] : []),
        ...ask.pages.map((page) => BUILT + page),
        ...assets.map((path) => BUILT + path),
      ]),
    ),
  ])
  let cache: Cache = {
    compiler,
    worker: final.worker && builtWorker
      ? {
        hash: final.worker,
        main: builtWorker.main,
      }
      : undefined,
    pages: final.pages,
    assets,
    plan: { ...planned, ask: current },
    source: manifest() ?? undefined,
    main,
    flags: config.compatibility_flags ?? [],
    served,
  }
  await blobs.put(prefix + CACHE, encode(JSON.stringify(cache)))
  keeping?.('compiler_keep')
  if (!ask.worker) return { lines }
  if (!builtWorker) throw new Error('missing compiled worker')
  let carried = await Promise.all(
    ask.worker.carry.map(async (name): Promise<Module[]> => {
      let bytes = await read(name)
      return bytes ? [{ name, bytes }] : []
    }),
  )
  return {
    lines,
    worker: {
      source: ask.worker.entry,
      main: builtWorker.main,
      modules: [
        { name: builtWorker.main, bytes: new Uint8Array(builtWorker.bytes) },
        ...carried.flat(),
      ],
    },
  }
}
