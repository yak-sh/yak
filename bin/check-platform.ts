// One TypeScript program per platform. Package manifests declare export roots.
// Workers also check deployment and conformance files with the capabilities
// of the worker that loads them.
import { members } from '@yaks/cli/dependencies'
import { fileURLToPath } from 'node:url'
import { parse } from 'smol-toml'
import { runtimeExports, type RuntimeManifest } from './package-runtimes.ts'

export type Config = {
  compilerOptions: { lib: string[]; [key: string]: unknown }
  imports?: Record<string, string>
  /** Worker source files (default `["conform.ts"]`). */
  entries?: string[]
  /** Node modules this Worker's deployed runtime supplies; browsers have none. */
  nodeModules?: string[]
  /** Modules loaded dynamically only by a local host, never by this Worker. */
  hostOnly?: string[]
  [key: string]: unknown
}

/** The libs a platform's program may name. ES2023 is the language the oldest
 * browsers a page supports have (Safari 16, Chrome 110), so a built-in newer
 * than that fails the browser check; workerd is always current. The Workers
 * program has the runtime's globals alone (@cloudflare/workers-types, by each
 * entry's reference): the DOM's would merge into them, an `Element` whose
 * `append` takes a Response, so a page's module reached from a Worker fails
 * to check by name (`HTMLElement`) rather than by a merged signature. */
let LIBS: Record<string, string[]> = {
  browser: ['dom', 'dom.asynciterable', 'dom.iterable', 'es2023'],
  workers: ['esnext'],
}

export function mergeConfigs(
  configs: { url: URL; config: Config }[],
  platform = 'browser',
): Config {
  let imports: Record<string, string> = {}
  let libs = new Set<string>()
  let options: Record<string, unknown> | undefined
  for (let { url, config } of configs) {
    for (let key of Object.keys(config)) {
      if (
        ![
          '_',
          'compilerOptions',
          'imports',
          'entries',
          'nodeModules',
          'hostOnly',
        ].includes(
          key,
        )
      ) {
        throw new Error(`${url}: unsupported platform config field ${key}`)
      }
    }
    if (
      platform == 'browser' &&
      (config.nodeModules?.length || config.hostOnly?.length)
    ) {
      throw new Error(`${url}: browser programs have no host modules`)
    }
    let { lib, ...rest } = config.compilerOptions
    let sorted = Object.fromEntries(Object.entries(rest).sort())
    if (options && JSON.stringify(options) !== JSON.stringify(sorted)) {
      throw new Error(`${url}: incompatible platform compiler options`)
    }
    options = sorted
    for (let name of lib) {
      if (!LIBS[platform].includes(name)) {
        throw new Error(`${url}: non-web platform lib ${name}`)
      }
      libs.add(name)
    }
    for (let [name, target] of Object.entries(config.imports ?? {})) {
      let resolved = new URL(target, url).href
      if (imports[name] && imports[name] !== resolved) {
        throw new Error(`${url}: conflicting platform import ${name}`)
      }
      imports[name] = resolved
    }
  }
  if (!options) throw new Error('No platform configs found')
  return {
    compilerOptions: { ...options, lib: [...libs].sort() },
    nodeModulesDir: 'manual',
    imports: Object.fromEntries(Object.entries(imports).sort()),
  }
}

let read = (at: URL) => JSON.parse(Deno.readTextFileSync(at))

/** The declared Node modules a deployed Worker can load: a Worker whose
 * wrangler.toml sits beside its workers.json has them only under
 * `nodejs_compat`, and node:async_hooks alone under `nodejs_als`. */
let supplied = (directory: URL, declared: string[]) => {
  let toml
  try {
    toml = Deno.readTextFileSync(new URL('wrangler.toml', directory))
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return declared
    throw error
  }
  let flags = (parse(toml).compatibility_flags ?? []) as string[]
  if (flags.some((flag) => flag.startsWith('nodejs_compat'))) return declared
  return flags.includes('nodejs_als')
    ? declared.filter((name) => name == 'node:async_hooks')
    : []
}

// A standalone compiler keeps its own globals while taking resolution from
// package manifests, just as the workspace's runtime and bundler do.
let packageImports = (root: URL, platform: string): Record<string, string> => {
  let manifest
  try {
    manifest = read(new URL('package.json', root))
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {}
    throw error
  }
  let imports: Record<string, string> = {}
  for (let at of ['', ...members(fileURLToPath(root))]) {
    let url = new URL(`${at ? at + '/' : ''}package.json`, root)
    let pkg = at ? read(url) : manifest
    for (
      let [name, version] of Object.entries({
        ...pkg.devDependencies,
        ...pkg.dependencies,
      })
    ) {
      if (
        name.startsWith('@yaks/') ||
        platform == 'browser' && name == '@cloudflare/workers-types'
      ) continue
      imports[name] = String(version).startsWith('npm:')
        ? String(version)
        : `npm:${name}@${version}`
    }
    let map = typeof pkg.exports == 'string'
      ? { '.': pkg.exports }
      : pkg.exports ?? {}
    for (let [key, target] of Object.entries(map)) {
      if (typeof target == 'string') {
        imports[pkg.name + key.slice(1)] = new URL(target, url).href
      }
    }
  }
  return imports
}

// The page bundles the asset lists name (`bundle:` in each page-assets.ts and
// workers/yak/assets.ts) whose modules are not called `-browser`.
let BUNDLED = [
  'packages/operator/operator-mic.ts',
  'packages/operator/operator-page-image.ts',
  'packages/operator/operator-rows.ts',
  'packages/serving/edit-mode.ts',
  'packages/site/home/story.js',
  'packages/site/page-react.ts',
  'packages/store/_client-blobs.js',
  'packages/store/_client-error.js',
  'packages/store/_client-modal.js',
  'packages/store/_client-replica.js',
  'packages/store/_client-review.js',
  'packages/store/_client-schema.js',
  'packages/store/_client-vault.js',
  'packages/store/_edit-query.js',
  'packages/store/_uploads.js',
  'packages/store/client.js',
  'packages/ui/drop-page.ts',
  'packages/web/away.ts',
  'packages/web/navigate.ts',
  'packages/web/ready.ts',
  'workers/yak/chart.js',
  'workers/yak/service-worker.ts',
  'workers/yak/sort.ts',
]

/** The modules a page loads that no manifest declares: each package's
 * `-browser` modules and the other page bundles. They may take types from a
 * server's modules, so their imports are no boundary. */
let pages = async (root: URL): Promise<string[]> => {
  let found: string[] = []
  for (let dir of await directories(new URL('packages/', root), true)) {
    for await (let file of Deno.readDir(dir)) {
      if (/-browser\.tsx?$/.test(file.name)) {
        found.push(new URL(file.name, dir).href)
      }
    }
  }
  for (let path of BUNDLED) {
    let url = new URL(path, root)
    try {
      await Deno.stat(url)
      found.push(url.href)
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error
    }
  }
  return found
}

export async function platformConfig(root: URL, platform: string) {
  if (platform != 'browser' && platform != 'workers') {
    throw new Error('Expected browser or workers')
  }
  let configs = [{
    url: root,
    config: {
      compilerOptions: { lib: LIBS[platform], strict: true },
    } as Config,
  }]
  let entries: string[] = []
  let boundaries: Boundary[] = []
  for (let parent of ['packages', 'workers']) {
    for (
      let directory of await directories(
        new URL(`${parent}/`, root),
        parent == 'workers',
      )
    ) {
      let manifest: RuntimeManifest = {}
      try {
        manifest = read(new URL('package.json', directory))
      } catch (error) {
        if (!(error instanceof Deno.errors.NotFound)) throw error
      }
      let files = runtimeExports(manifest, platform).map(([, file]) => file)
      let worker: Config | undefined
      if (platform == 'workers') {
        let url = new URL('workers.json', directory)
        try {
          worker = read(url) as Config
          configs.push({ url, config: worker })
          files.push(...worker.entries ?? ['conform.ts'])
        } catch (error) {
          if (!(error instanceof Deno.errors.NotFound)) throw error
        }
      }
      if (!files.length) continue
      let own = [...new Set(files.map((file) => new URL(file, directory).href))]
      entries.push(...own)
      boundaries.push({
        entries: own.sort(),
        nodeModules: supplied(directory, worker?.nodeModules ?? []).toSorted(),
        hostOnly: (worker?.hostOnly ?? []).map((file) =>
          new URL(file, directory).href
        ).sort(),
      })
    }
  }
  configs.sort((a, b) => a.url.href.localeCompare(b.url.href))
  let config = mergeConfigs(configs, platform)
  config.imports = { ...packageImports(root, platform), ...config.imports }
  if (platform == 'browser') entries.push(...await pages(root))
  boundaries.sort((a, b) =>
    a.entries.join('\n').localeCompare(b.entries.join('\n'))
  )
  return { config, entries: [...new Set(entries)].sort(), boundaries }
}

/** Each config's runtime imports stay separate even when its compiler options
 * share a program with another Worker's. */
export type Boundary = {
  entries: string[]
  nodeModules: string[]
  hostOnly: string[]
}

let directories = async (root: URL, recursive: boolean): Promise<URL[]> => {
  let found: URL[] = []
  for await (let dir of Deno.readDir(root)) {
    if (
      !dir.isDirectory || dir.name.startsWith('.') ||
      ['node_modules', 'public'].includes(dir.name)
    ) continue
    let at = new URL(`${dir.name}/`, root)
    found.push(at)
    if (recursive) found.push(...await directories(at, true))
  }
  return found
}
