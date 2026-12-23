// Bundles made ahead of Wrangler's upload, and the disposable configs that
// hand them over. Each config sits beside its original, so every path in it
// resolves as before.
import * as io from '@yaks/file/io'
import { dirname, join, relative, resolve } from 'node:path'
import { parse, stringify } from 'smol-toml'
import { environment, envs } from './deployed.ts'
import type { Config, Door, Owners } from './door.ts'
import { bare } from './steps.ts'
import { command } from './wrangler.ts'

/** Arguments to run Wrangler with, and what to remove once it has. */
export type Prepared = { args: string[]; remove: () => void }

/** The names of a folder's files, in order. */
export let assetFiles = (folder: string): string[] =>
  [...io.readDirSync(folder)].filter(({ isFile }) => isFile)
    .map(({ name }) => name).sort()

/** Write a config beside the one at `path`. */
export let beside = (path: string, prefix: string, config: Config): string => {
  let file = io.makeTempFileSync({
    dir: dirname(path),
    prefix,
    suffix: '.toml',
  })
  try {
    io.writeTextFileSync(file, stringify(config))
    return file
  } catch (error) {
    io.removeSync(file)
    throw error
  }
}

/** A bundle's directory and its entry module. */
export type Bundle = { entry: string; output: string }

/** A directory of the Worker's own for one bundle. */
export let scratch = (root: string, prefix: string): string => {
  let dir = join(root, '.wrangler')
  io.mkdirSync(dir, { recursive: true })
  return io.makeTempDirSync({ dir, prefix })
}

/** The entry a bundle's metafile names; removes the metafile. */
export let bundleEntry = (
  output: string,
  meta: string,
  base: string,
  main?: string,
): Bundle => {
  let { outputs } = JSON.parse(io.readTextFileSync(meta)) as {
    outputs: Record<string, { entryPoint?: string }>
  }
  let entries = Object.entries(outputs).filter(([, output]) =>
    main ? output.entryPoint == main : output.entryPoint
  )
  if (entries.length != 1) throw new Error('Bundle has no unique entrypoint')
  let entry = resolve(base, entries[0][0])
  if (!entry.startsWith(output + '/')) {
    throw new Error('Entrypoint is outside its bundle')
  }
  io.removeSync(meta)
  return { entry, output }
}

/** A config beside `path` that uploads a bundle as it stands. */
export let preparedConfig = (
  path: string,
  parsed: Config,
  { entry, output }: Bundle,
): string => {
  // The prepared JavaScript has already used the source compiler settings.
  delete parsed.tsconfig
  Object.assign(parsed, {
    main: entry,
    base_dir: output,
    no_bundle: true,
    minify: false,
    find_additional_modules: true,
    rules: [
      { type: 'ESModule', globs: ['**/*.js'], fallthrough: true },
      ...(Array.isArray(parsed.rules) ? parsed.rules : []),
    ],
  })
  return beside(path, '.bundle-', parsed)
}

/** {@link preparedConfig} for the config `from` names, `fit` to what its
 * Worker needs besides. */
export let unbundled = (
  from: string,
  bundle: Bundle,
  root: string,
  fit: (config: Config) => unknown = () => {},
): string => {
  let path = join(root, from)
  let parsed = parse(io.readTextFileSync(path))
  fit(parsed)
  return preparedConfig(path, parsed, bundle)
}

/** Serve this upload's named files straight from assets. Use exact paths
 * so an older module reaches the archive. Wrangler allows 100 rules,
 * including the catch-all. Files beyond that still serve via ASSETS. */
export let direct = (config: Config, names: string[]): Config => {
  let first = [
    '/*',
    ...[...new Set(names)].slice(0, 99).map((name) => `!/${name}`),
  ]
  let environments = Object.values(config.env ?? {}) as typeof config[]
  for (let { assets } of [config, ...environments]) {
    if (assets) Object.assign(assets, { run_worker_first: first })
  }
  return config
}

/** These arguments with the serving executor `name` (./siblings `executor`)
 * bound, through a disposable config beside theirs; unchanged without one. */
export let serviceBound = (
  { root, executor: { binding } }: Pick<Door, 'root' | 'executor'>,
  args: string[],
  name: string | undefined,
): Prepared => {
  if (!name) return { args, remove: () => {} }
  let at = args.indexOf('-c')
  let path = resolve(root, at >= 0 ? args[at + 1] : 'wrangler.toml')
  let parsed = parse(io.readTextFileSync(path))
  let services = Array.isArray(parsed.services) ? parsed.services : []
  parsed.services = [
    ...services.filter((service) =>
      !service || typeof service != 'object' || !('binding' in service) ||
      service.binding != binding
    ),
    { binding, service: name },
  ]
  let config = beside(path, '.model-', parsed)
  let bound = [...args]
  if (at >= 0) bound[at + 1] = relative(root, config)
  else bound.push('-c', relative(root, config))
  console.log(`${name}: serving executor bound as ${binding}`)
  return { args: bound, remove: () => io.removeSync(config) }
}

type Vars = { vars?: Record<string, unknown> }

// The `--var KEY:VALUE` pairs these arguments give, in either form.
let cliVars = (args: string[]) => {
  let out: Record<string, string> = {}, taking = false
  for (let arg of args) {
    if (arg == '--var') {
      taking = true
      continue
    }
    if (arg.startsWith('--var=')) arg = arg.slice('--var='.length)
    else if (arg.startsWith('-') || !taking) {
      taking = false
      continue
    }
    let at = arg.indexOf(':')
    if (at > 0) out[arg.slice(0, at)] = arg.slice(at + 1)
  }
  return out
}

/** A local `dev` gives the port to the first of the door's `dev` configs, with
 * the others behind its service bindings. Wrangler gives `--var` overrides only
 * to the first config, so the other Workers run from copies with them. */
export let fronted = (
  { root, dev: [front, ...behind] }: Pick<Door, 'root' | 'dev'>,
  args: string[],
): Prepared => {
  if (
    command(args) != 'dev' ||
    args.some((a) => /^(-c|--config)(=|$)/.test(a))
  ) return { args, remove: () => {} }
  let vars = cliVars(args)
  let copies: string[] = []
  let remove = () => copies.forEach((file) => io.removeSync(file))
  let overridden = (file: string) => {
    if (!Object.keys(vars).length) return file
    let path = join(root, file)
    let parsed = parse(io.readTextFileSync(path)) as Vars & {
      env?: Record<string, Vars>
    }
    for (let part of [parsed, ...Object.values(parsed.env ?? {})]) {
      part.vars = { ...part.vars, ...vars }
    }
    let config = beside(path, '.dev-', parsed)
    copies.push(config)
    return relative(root, config)
  }
  try {
    return {
      args: [
        ...args,
        ...[front, ...behind.map(overridden)].flatMap((file) => ['-c', file]),
      ],
      remove,
    }
  } catch (error) {
    remove()
    throw error
  }
}

/** Build the main Worker before uploads finish, then hand Wrangler the same
 * modules and source maps through the original config's bindings. */
export let bundled = async (
  { root, assets, hosts }: Pick<Door, 'root' | 'assets' | 'hosts'>,
  args: string[],
  make: (output: string, meta: string) => Promise<void>,
  owners: Owners = {},
): Promise<Prepared & { output?: string }> => {
  if (!bare(args) || args.some((a) => /^(--no-bundle)(=|$)/.test(a))) {
    return { args, remove: () => {} }
  }
  let output = scratch(root, 'main-')
  let config: string | undefined
  let remove = () => {
    if (config) io.removeSync(config)
    io.removeSync(output, { recursive: true })
  }
  try {
    let metaAt = args.findIndex((arg) =>
      arg == '--metafile' || arg.startsWith('--metafile=')
    )
    let attached = metaAt >= 0 && args[metaAt].startsWith('--metafile=')
    let next = metaAt >= 0 && !attached &&
      args[metaAt + 1]?.startsWith('-') === false
    let named = attached
      ? args[metaAt].slice('--metafile='.length)
      : next
      ? args[metaAt + 1]
      : undefined
    let meta = named ? resolve(root, named) : join(output, 'metafile.json')
    await make(output, meta)
    // The metafile describes esbuild's source attribution. Wrangler uploads
    // already-built modules here, so it has no second metafile to write.
    let upload = args.filter((_, i) =>
      metaAt < 0 || i != metaAt && (!next || i != metaAt + 1)
    )
    let { dir, under, first, modules } = assets
    let files = assetFiles(join(root, dir, under))
    // Keep the render-blocking styles among Wrangler's direct asset routes,
    // even when the shared modules fill the remaining slots.
    let names = [
      ...files.filter((file) => first.test(file)),
      ...files.filter((file) => modules.test(`/${under}/${file}`)),
      ...files,
    ].map((file) => `${under}/${file}`)
    config = unbundled(
      'wrangler.toml',
      { entry: join(output, 'index.js'), output },
      root,
      (parsed) => {
        hosts.bind(parsed, environment(envs(args)), owners)
        direct(parsed, names)
      },
    )
    return { args: [...upload, '-c', config], output, remove }
  } catch (error) {
    remove()
    throw error
  }
}
