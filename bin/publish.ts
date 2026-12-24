// JSR publication uses the npm workspace's membership and each package's
// package.json, the one manifest its name, version and exports are written in.
// `deno publish` reads them from the member's deno.json, so each invocation
// projects its own temporary workspace. Source manifests never change while
// other checks read them, and concurrent publishers share nothing writable.
//
// A publish projects the packages/cli/release.json set at one version. Deno
// uploads dependencies first and skips versions JSR already has on retry.
// A package JSR does not have and the release does
// not name stays out, or the publish would stop at a package with no page,
// and so does any member that publishes nothing and names one of those:
// Deno resolves every dependency a member's package.json names. A dry run
// (`--dry-run`, the source check) is given every member, so it checks every
// package's public API as one workspace. Member directories named after the
// flags are each published alone, within that whole workspace: what
// `deno task test` dry-runs for the packages a change touches
// (./test-checks.ts), a second or so each, where every package takes four.
//
// A publish ships, in @yaks/cli's `made/`, the canvas a fresh `yak init`
// serves (@yaks/web/canvas `prepare`), made here from the release's own
// checkout, so a person's `yak serve` answers with it instead of bundling the
// canvas from JSR (@yaks/cli/page `ahead`). It ships, in
// @yaks/cli's `exports.json`, the subpaths every member publishes, so a CLI
// from JSR loads a config's facets as one module graph (@yaks/cli/release
// `shipped`).
import { internal } from '../packages/testing/resolves.ts'
import { matchesGlob } from 'node:path'
import { cp } from 'node:fs/promises'
import pinned from '../packages/cli/release.json' with { type: 'json' }
import { members } from '@yaks/cli/dependencies'
import { publishing } from './release.ts'
import { written } from '@yaks/testing/find'

let root = new URL('../', import.meta.url).pathname

type Member = { dir: string; name?: string; deps: string[] }

/** The members a publish leaves out: each package in `held`, and each member
 * that is not a package the release names and depends on one left out.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(out([
 *   { dir: 'a', name: '@yaks/a', deps: [] },
 *   { dir: 'w', deps: ['@yaks/a', '@yaks/b'] },
 *   { dir: 'b', name: '@yaks/b', deps: ['@yaks/t'] },
 *   { dir: 't', name: '@yaks/t', deps: [] },
 * ], new Set(['@yaks/a']), { '@yaks/b': '1.0.0' }), ['a', 'w'])
 * ```
 */
export let out = (
  all: Member[],
  held: Set<string>,
  release: Readonly<Record<string, string>>,
): string[] => {
  let gone = new Set(all.filter((m) => held.has(m.name ?? '')))
  let names = () => new Set([...gone].map((m) => m.name))
  for (let grew = true; grew;) {
    grew = false
    let left = names()
    for (let m of all) {
      if (gone.has(m) || Object.hasOwn(release, m.name ?? '')) continue
      if (!m.deps.some((dep) => left.has(dep))) continue
      gone.add(m)
      grew = true
    }
  }
  return all.filter((m) => gone.has(m)).map((m) => m.dir)
}

type Config = {
  name?: string
  version?: string
  exports?: string | Record<string, string>
  imports?: Record<string, string>
  publish?: false | { exclude?: string[] }
  [key: string]: unknown
}

/** A member's deno.json as `deno publish` reads it: its JSR options, and its
 * package.json's name, version, license, description and the exports its
 * publish does not exclude. A pattern export (`./*.css`) stays out: JSR's
 * exports name one file each.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let pkg = { name: '@yaks/a', version: '1.0.0', license: 'MIT', description: 'A.', type: 'module', exports: { '.': './mod.ts', './testing': './testing.ts', './*.css': './*.css' } }
 * let publish = { exclude: ['testing.ts'] }
 * assertEquals(
 *   jsr(pkg, { publish }),
 *   { publish, name: '@yaks/a', version: '1.0.0', license: 'MIT', description: 'A.', exports: { '.': './mod.ts' } },
 * )
 * ```
 */
export let jsr = (pkg: Config, config: Config): Config => {
  let exclude = (config.publish || {}).exclude ?? []
  let shipped = (file: unknown) =>
    !exclude.some((glob) =>
      matchesGlob(String(file).replace(/^\.\//, ''), glob.replace(/^\.\//, ''))
    )
  let exports = pkg.exports
  return {
    ...config,
    name: pkg.name,
    version: pkg.version,
    license: pkg.license,
    description: pkg.description,
    exports: typeof exports == 'string' ? exports : Object.fromEntries(
      Object.entries(exports ?? {}).filter(([path, file]) =>
        !path.includes('*') && shipped(file)
      ),
    ),
  }
}

let exported = (exports: Config['exports']) =>
  Object.entries(typeof exports == 'string' ? { '.': exports } : exports ?? {})

let specifier = (pkg: string, path: string) =>
  `${pkg}${path == '.' ? '' : path.slice(1)}`

// An explicit jsr: mapping keeps Deno from deriving a caret range from a
// workspace import. Deno still resolves matching members locally and uses
// their import graph to put dependencies before their consumers on upload.
export let imports = (configs: Config[]): Record<string, string> =>
  Object.fromEntries(
    configs.flatMap(({ name, version, exports, publish }) =>
      name && version && publish !== false
        ? exported(exports).map(([path]) => [
          specifier(name, path),
          specifier(`jsr:${name}@${version}`, path),
        ])
        : []
    ),
  )

/// copied('mod.ts') -> true
/// copied('node_modules') -> false
/// copied('.README.md.plan.4242.example.ts') -> false
/** Whether a publication workspace copies a file by its name: not another
 * project's code, and not an example a running test writes beside its page
 * and removes (@yaks/testing/find `written`), which can be gone between the
 * copy listing it and reading it. */
export let copied = (name: string): boolean =>
  !['node_modules', '.git', '.wrangler'].includes(name) &&
  written(name) == null

/** Run against an independent publication workspace, removed even if the
 * publisher fails. Both source files and generated manifests belong to that
 * invocation, so neither a publisher nor its cleanup can change another run.
 */
export let project = async <T>(
  source: string,
  dirs: string[],
  run: (root: string) => Promise<T>,
): Promise<T> => {
  let target = await Deno.makeTempDir({ prefix: 'yaks-publish-' })
  try {
    let included = new Set(dirs)
    let omitted = new Set(
      members(source).filter((dir) => !included.has(dir)).map((dir) =>
        JSON.parse(Deno.readTextFileSync(`${source}/${dir}/package.json`)).name
      ),
    )
    let copy = (path: string) =>
      cp(`${source}/${path}`, `${target}/${path}`, {
        recursive: true,
        filter: (path) => copied(path.split('/').at(-1)!),
      })
    await Promise.all(
      ['package.json', 'deno.lock', '.gitignore', ...dirs].map(copy),
    )
    let packages: Config[] = []
    let writes: (() => Promise<void>)[] = []
    for (let dir of dirs) {
      let manifest = `${target}/${dir}/package.json`
      let pkg = JSON.parse(await Deno.readTextFile(manifest))
      if (
        Object.keys(pkg.devDependencies ?? {}).some((name) => omitted.has(name))
      ) {
        // Deno resolves manifest dev dependencies even when it excludes the
        // tests that use them. Local test packages stay in the source checkout.
        pkg.devDependencies = Object.fromEntries(
          Object.entries(pkg.devDependencies).filter(([name]) =>
            !omitted.has(name)
          ),
        )
        await Deno.writeTextFile(manifest, JSON.stringify(pkg, null, 2) + '\n')
      }
      let path = `${target}/${dir}/deno.json`
      let text = await Deno.readTextFile(path).catch((error) => {
        if (error instanceof Deno.errors.NotFound) return null
        throw error
      })
      if (text == null) continue
      let config = jsr(pkg, JSON.parse(text))
      packages.push(config)
      // A package's own aliases stay local when Deno rewrites specifiers.
      let own = Object.fromEntries(
        exported(config.exports).map(([key, file]) => [
          specifier(pkg.name, key),
          file,
        ]),
      )
      writes.push(() =>
        Deno.writeTextFile(
          path,
          JSON.stringify({
            ...config,
            imports: {
              ...internal(pkg.imports, published),
              ...config.imports,
              ...own,
            },
          }),
        )
      )
    }
    let published = imports(packages)
    await Promise.all(writes.map((write) => write()))
    let config = JSON.parse(await Deno.readTextFile(`${source}/deno.json`))
    await Deno.writeTextFile(
      `${target}/deno.json`,
      JSON.stringify({
        ...config,
        imports: { ...config.imports, ...published },
        lock: { frozen: false },
        nodeModulesDir: 'none',
        workspace: dirs.map((dir) => `./${dir}`),
      }),
    )
    return await run(target)
  } finally {
    await Deno.remove(target, { recursive: true })
  }
}

/** The subpaths each member of a publication workspace at `root` publishes,
 * by name, read from the deno.json `project` wrote: what @yaks/cli's
 * exports.json ships (packages/cli/release.ts `shipped`). */
export let shipping = async (
  root: string,
  dirs: string[],
): Promise<Record<string, string[]>> => {
  let configs = await Promise.all(
    dirs.map((dir) =>
      Deno.readTextFile(`${root}/${dir}/deno.json`).then(JSON.parse, () => null)
    ),
  )
  return Object.fromEntries(
    configs.filter((c) => c?.name && c.publish !== false)
      .toSorted((a, b) => a.name < b.name ? -1 : 1)
      .map((c) => [
        c.name,
        exported(c.exports).map(([path]) => path),
      ]),
  )
}

/** Whether a member's own deno.json lets it publish: `deno publish` refuses
 * one with `publish: false`, and has no manifest to project without one. */
let publishes = (m: Member) => {
  let text = (() => {
    try {
      return Deno.readTextFileSync(`${root}${m.dir}/deno.json`)
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null
      throw error
    }
  })()
  return m.name != null && text != null && JSON.parse(text).publish !== false
}

let member = (dir: string): Member => {
  let pkg = JSON.parse(Deno.readTextFileSync(`${root}${dir}/package.json`))
  let deps = ['dependencies', 'devDependencies', 'optionalDependencies']
    .flatMap((group) => Object.keys(pkg[group] ?? {}))
  return { dir, name: pkg.name, deps }
}

/** `deno publish` with the projected config at `config`. Run alone, it
 * answers in the terminal, where a publish asks to authorize; beside others,
 * each answer is kept until all are done, so none interleave. Types are
 * TypeScript 7's (./check-types.ts), never Deno's own checker: the publish
 * reads each package's public API for slow types without it. */
let publish = (config: string, args: string[], piped = false) =>
  new Deno.Command(Deno.execPath(), {
    args: ['publish', '--no-check', '--config', config, ...args],
    // Keep the source checkout's Git cleanliness and provenance checks.
    cwd: root,
    stdin: piped ? 'null' : 'inherit',
    stdout: piped ? 'piped' : 'inherit',
    stderr: piped ? 'piped' : 'inherit',
  })

/** Publish each named member that publishes alone, in the whole workspace. */
let alone = async (all: Member[], named: string[], flags: string[]) => {
  let each = all.filter((m) => named.includes(m.dir) && publishes(m))
  if (!each.length) return 0
  return await project(root, all.map((m) => m.dir), async (target) => {
    // One publish per core at a time: each is a runtime of its own, and a
    // change touching thirty packages started thirty, past a session's
    // memory cap.
    let runs: Deno.CommandOutput[] = []
    let next = 0
    let lane = async () => {
      for (let i = next++; i < each.length; i = next++) {
        runs[i] = await publish(
          `${target}/${each[i].dir}/deno.json`,
          flags,
          true,
        )
          .output()
      }
    }
    let lanes = Math.min(navigator.hardwareConcurrency, each.length)
    await Promise.all(Array.from({ length: lanes }, lane))
    for (let run of runs) {
      await Deno.stdout.write(run.stdout)
      await Deno.stderr.write(run.stderr)
    }
    return runs.every((run) => run.success) ? 0 : 1
  })
}

/** Publish the release, or dry-run every member. */
let whole = async (all: Member[], flags: string[]) => {
  let dry = flags.includes('--dry-run')
  let held = new Set(
    (await publishing(root)).map((p) => p.name)
      .filter((name) => !Object.hasOwn(pinned, name)),
  )
  let left = dry ? [] : out(all, held, pinned)
  let dirs = all.filter((m) => !left.includes(m.dir)).map((m) => m.dir)
  return await project(root, dirs, async (target) => {
    if (!dry && dirs.includes('packages/cli')) {
      let [canvas, { STARTER }] = await Promise.all([
        import('@yaks/web/canvas'),
        import('../packages/cli/init.ts'),
      ])
      await canvas.prepare(
        new URL(`file://${target}/packages/cli/made/`),
        STARTER,
      )
      await Deno.writeTextFile(
        `${target}/packages/cli/exports.json`,
        JSON.stringify(await shipping(target, dirs), null, 2) + '\n',
      )
    }
    let status = await publish(`${target}/deno.json`, flags).spawn().status
    return status.code
  })
}

if (import.meta.main) {
  let all = members().map(member)
  let flags = Deno.args.filter((arg) => arg.startsWith('-'))
  let named = Deno.args.filter((arg) => !arg.startsWith('-'))
  Deno.exitCode = named.length
    ? await alone(all, named, flags)
    : await whole(all, flags)
}
