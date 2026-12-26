// The Workers a deploy puts live with the main one: which, in what order, and
// whether each has anything new to upload.
import * as io from '@yaks/file/io'
import { command as spawnCommand } from '@yaks/process/command'
import type { CommandOutput } from '@yaks/process/command'
import { dirname, join, relative } from 'node:path'
import { parse, stringify } from 'smol-toml'
import {
  beside,
  type Bundle,
  bundleEntry,
  scratch,
  unbundled,
} from './bundle.ts'
import { environment, envs, type Reads, sole } from './deployed.ts'
import type { Door, Owners } from './door.ts'
import { KEPT } from './builds.ts'
import { imaged } from './image.ts'
import { bare, kept, UPDATE_MODE, without } from './steps.ts'
import {
  baseDigest,
  type Containers,
  contents,
  imageInputs,
  images,
  inputsOf,
  recipeOf,
  sameServing,
  served,
  servingOf,
  shipped,
  siblingMessage,
  uploadDigest,
} from './upload.ts'
import { command, noted, withoutPins, WRANGLER } from './wrangler.ts'

/** Each sibling's deploy arguments, or none when these arguments are not a
 * deploy or already name a config of their own. A sibling's container rolls
 * out as this Worker's does, so a `--containers-rollout` passes through. */
export let siblings = (
  door: Pick<Door, 'siblings'>,
  argv: string[],
): string[][] => bare(argv) ? door.siblings.map((c) => [...argv, '-c', c]) : []

/** Deploy the Workers the main one binds together, then it, then those that
 * bind it, in turn. Settle every dependency before proceeding. */
export let runWrangler = async (
  door: Pick<Door, 'siblings' | 'after'>,
  argv: string[],
  run: (args: string[], unpinned?: boolean) => Promise<number>,
  prepare: () => Promise<string[]> = () => Promise.resolve(argv),
): Promise<number> => {
  let all = siblings(door, argv)
  let downstream = all.filter((args) => door.after.includes(args.at(-1)!))
  let completed = await Promise.allSettled(
    [
      ...all.filter((args) => !downstream.includes(args)).map((args) =>
        Promise.resolve().then(() => run(args, true))
      ),
      Promise.resolve().then(prepare),
    ],
  )
  for (let result of completed) {
    if (result.status == 'rejected') throw result.reason
    if (typeof result.value == 'number' && result.value) return result.value
  }
  let code = await run(
    (completed.at(-1) as PromiseFulfilledResult<string[]>).value,
  )
  for (let args of downstream) {
    if (code) break
    code = await run(args, true)
  }
  return code
}

/** Replace local image builds with source-addressed registry images. The temporary
 * config stays beside its original so Wrangler resolves every other path alike. */
export let siblingImages = async (
  { root, image: prefix }: Pick<Door, 'root' | 'image'>,
  config: string,
  ensure: typeof imaged = imaged,
  wrangler: string[] = WRANGLER,
): Promise<{ config: string; remove: () => void }> => {
  let path = join(root, config)
  let parsed = parse(io.readTextFileSync(path)) as Containers & {
    env?: Record<string, Containers>
  }
  let refs = new Map<string, string>()
  for (let part of [parsed, ...Object.values(parsed.env ?? {})]) {
    for (let container of part.containers ?? []) {
      let recipe = recipeOf(path, container)
      if (!recipe) continue
      let { dockerfile, context } = recipe
      let descriptor = JSON.stringify({
        dockerfile: relative(root, dockerfile),
        context: relative(root, context),
      })
      let ref = refs.get(descriptor)
      if (!ref) {
        let digest = uploadDigest(
          descriptor,
          imageInputs(path, root, [container]),
        )
        let repo = `${prefix}-${dirname(config).replaceAll('/', '-')}`
        let base = baseDigest(recipe, root)
        ref = await ensure({
          wrangler,
          name: `${repo}:inputs-${digest}`,
          base: base && `${repo}:base-${base}`,
          dockerfile,
          context,
        })
        refs.set(descriptor, ref)
      }
      container.image = ref
      delete container.image_build_context
    }
  }
  if (!refs.size) return { config, remove: () => {} }
  let temp = beside(path, '.images-', parsed)
  return { config: relative(root, temp), remove: () => io.removeSync(temp) }
}

export type PreparedSibling = {
  args: string[]
  config: string
  started: number
  code?: number
  refresh?: string[]
  bundle?: Bundle
  owners?: Owners
  /** Whether a version of it serves now. */
  serves?: boolean
  remove: () => void
}

/** Bundle a sibling and read its serving deployment, without uploading or
 * preparing images. The caller owns the returned artifact until upload ends. */
export let prepareSibling = async (
  door: Pick<Door, 'root' | 'bundled' | 'refreshed' | 'bundle' | 'hosts'>,
  args: string[],
  {
    read,
    owners = {},
    wrangler = WRANGLER,
    query = (argv) =>
      spawnCommand('env', {
        args: [...withoutPins(wrangler).slice(1), ...argv],
        cwd: door.root,
        stdout: 'piped',
        stderr: 'piped',
      }).output(),
  }: {
    read: Reads
    owners?: Owners
    wrangler?: string[]
    /** Runs Wrangler for its answer. */
    query?: (argv: string[]) => Promise<CommandOutput>
  },
): Promise<PreparedSibling> => {
  let { root } = door
  let config = args[args.indexOf('-c') + 1]
  let started = performance.now()
  let dry = args.includes('--dry-run')
  let preparedWorker = door.bundled.includes(config)
  if (dry && !preparedWorker) {
    return { args, config, started, remove: () => {} }
  }
  let output = scratch(root, 'sibling-')
  let remove = () => io.removeSync(output, { recursive: true })
  let meta = join(output, 'metafile.json')
  let compile = async () => {
    if (preparedWorker) {
      await door.bundle('Serving modules', output, meta, dirname(config))
      return 0
    }
    // A dry run with no rollout bundles the Worker and builds no image: the
    // image's inputs are read below instead.
    let built = await query([
      ...without('--containers-rollout', args),
      '--dry-run',
      '--outdir',
      output,
      '--metafile',
      meta,
      '--containers-rollout=none',
    ])
    if (!built.success) console.error(new TextDecoder().decode(built.stderr))
    return built.code
  }
  try {
    let [bundled, serving] = await Promise.allSettled([
      compile(),
      Promise.resolve().then(() =>
        dry ? undefined : read.deployments(config, envs(args))
      ),
    ])
    if (bundled.status == 'rejected') throw bundled.reason
    let code = bundled.value
    let deployments = serving.status == 'fulfilled' ? serving.value : undefined
    if (code) return { args, config, started, code, remove }
    let bundle = bundleEntry(
      output,
      meta,
      preparedWorker ? root : dirname(join(root, config)),
      preparedWorker ? join(dirname(config), 'index.ts') : undefined,
    )
    if (dry) return { args, config, started, bundle, remove }
    let modules: Record<string, Uint8Array> = {}
    for (let file of io.readDirSync(output)) {
      // Wrangler emits these beside the actual multipart upload modules.
      if (
        file.isFile && file.name != 'README.md' && !file.name.endsWith('.map')
      ) {
        modules[file.name] = io.readFileSync(join(output, file.name))
      }
    }
    Object.assign(modules, images(config, root), served(config, root))
    let text = io.readTextFileSync(join(root, config))
    let deployConfig = parse(text)
    let rebound = door.hosts.bind(
      deployConfig,
      environment(envs(args)),
      owners,
    )
    let digest = inputsOf(
      rebound ? stringify(deployConfig) : text,
      args,
      modules,
    )
    // Cloudflare may cut deployment messages to 50 characters; the full
    // annotation remains on the sole serving version.
    let same = await sameServing(
      digest,
      deployments,
      async (id) => await read.version(config, id, envs(args)) ?? null,
    )
    console.log(
      `${config}: bundled and read serving deployment in ${
        ((performance.now() - started) / 1000).toFixed(3)
      }s`,
    )
    if (same) {
      console.log(
        `${config}: unchanged bundled upload ${
          digest.slice(0, 12)
        } — already serving`,
      )
      // A sibling's version can gain new bindings while this build prepares.
      let refresh = door.refreshed.includes(config)
        ? [
          'versions',
          'deploy',
          `${sole(deployments)!.versions[0].version_id}@100%`,
          '--yes',
          '-c',
          config,
          ...envs(args),
          '--message',
          siblingMessage(digest),
        ]
        : undefined
      return {
        args,
        config,
        started,
        code: refresh ? undefined : 0,
        refresh,
        remove,
      }
    }
    let annotated = [...args]
    let message = annotated.indexOf('--message')
    if (message >= 0) {
      annotated[message + 1] = siblingMessage(
        digest,
        annotated[message + 1].slice(0, 40),
      )
    } else annotated.push('--message', siblingMessage(digest))
    return {
      args: annotated,
      config,
      started,
      bundle,
      owners,
      serves: Array.isArray(deployments) && deployments.length > 0,
      remove,
    }
  } catch (error) {
    remove()
    throw error
  }
}

/** Upload only a changed, successfully prepared sibling. Image preparation
 * remains on this side of the deploy guard. A sibling whose image cannot be
 * made keeps the version it serves, and `keeps` is told why, so one container
 * does not hold back every other Worker; without a version serving, or anyone
 * to tell, the failure is the deploy's. */
export let uploadSibling = async (
  door: Pick<Door, 'root' | 'image' | 'hosts'>,
  { args, config, started, code, refresh, bundle, owners, serves }:
    PreparedSibling,
  run: (args: string[], unpinned?: boolean) => Promise<number>,
  { wrangler = WRANGLER, ensure = imaged, keeps }: {
    wrangler?: string[]
    ensure?: typeof imaged
    keeps?: (why: string) => void
  } = {},
): Promise<number> => {
  if (code != null) return code
  if (refresh) return await run(refresh, true)
  if (!bundle && args.includes('--dry-run')) return await run(args, true)
  let image
  try {
    image = /(^| )--containers-rollout[= ]none( |$)/.test(args.join(' '))
      ? { config, remove: () => {} }
      : await siblingImages(door, config, ensure, wrangler)
  } catch (error) {
    if (!serves || !keeps) throw error
    let why = `${config} ${KEPT}: ${(error as Error).message}`
    console.log(why)
    keeps(why)
    return 0
  }
  let annotated = [...args]
  let result: number
  let artifact: string | undefined
  try {
    if (bundle) {
      artifact = unbundled(
        image.config,
        bundle,
        door.root,
        (config) =>
          door.hosts.bind(config, environment(envs(args)), owners ?? {}),
      )
    }
    annotated[annotated.indexOf('-c') + 1] = artifact ?? image.config
    result = await run(annotated, true)
  } finally {
    if (artifact) io.removeSync(artifact)
    image.remove()
  }
  console.log(
    `${config}: upload path finished in ${
      ((performance.now() - started) / 1000).toFixed(3)
    }s`,
  )
  return result
}

/** What an object host's deploy runs: nothing (null) when its single serving
 * version has the same inputs, else a deploy annotated with them and the
 * commit. Its objects take the code by the host's deferred deadline, or as
 * `update` says (./steps `updateMode`). */
export let hostStep = async (
  read: Reads,
  config: string,
  { digest, commit }: { digest: string; commit?: string },
  update: string[] = [],
): Promise<string[] | null> => {
  let deployments = await read.deployments(config)
  let { annotation } = servingOf(read, config, deployments)
  if (await sameServing(digest, deployments, annotation)) return null
  return [
    'deploy',
    '-c',
    config,
    '--message',
    siblingMessage(digest, commit),
    ...update,
  ]
}

/** What the main Worker's deploy runs: its upload, its version annotated with
 * the digest of its inputs ({@link inputsOf}: config, served executor, flags,
 * modules and assets), or, when the single version serving was made from the
 * same inputs, a deployment of that version under this commit's message. A
 * push that changes nothing the Worker runs (a test, a probe, a package it
 * doesn't bundle) builds the same bytes, and the same bytes as a new version
 * would start every isolate cold. The deployment names the commit, so the
 * guard and every reader of what serves see it live. Without a
 * bundle (`-c`, `--no-bundle`) or a message, or in a dry run, it uploads as
 * asked. */
export let mainStep = async (
  { root, assets }: Pick<Door, 'root' | 'assets'>,
  argv: string[],
  { args, output, executor, owners }: {
    args: string[]
    output?: string
    executor?: string
    owners?: Owners
  },
  read: Reads,
): Promise<string[]> => {
  let said = argv.indexOf('--message')
  if (!output || said < 0 || argv.includes('--dry-run')) return args
  let env = envs(argv)
  let serving = Promise.resolve().then(() =>
    read.deployments('wrangler.toml', env)
  ).catch(() => undefined)
  let files = contents(output, shipped)
  for (let [path, bytes] of Object.entries(contents(join(root, assets.dir)))) {
    files[`${assets.dir}/${path}`] = bytes
  }
  let digest = inputsOf(
    JSON.stringify({
      config: io.readTextFileSync(join(root, 'wrangler.toml')),
      executor,
      ...owners && Object.keys(owners).length ? { owners } : {},
    }),
    argv,
    files,
  )
  let message = noted(
    argv[said + 1],
    `inputs:${digest}`,
  )
  let deployments = await serving
  let { version, annotation } = servingOf(
    read,
    'wrangler.toml',
    deployments,
    env,
  )
  let requested = kept(args, UPDATE_MODE)
  if (
    await sameServing(digest, deployments, annotation)
  ) {
    console.log(
      `wrangler.toml: unchanged upload ${digest.slice(0, 12)} — ` +
        `deploying serving version ${version} under this commit`,
    )
    return [
      'versions',
      'deploy',
      `${version}@100%`,
      '--yes',
      '--message',
      message,
      ...env,
      ...requested,
    ]
  }
  let annotated = [...args]
  annotated[annotated.indexOf('--message') + 1] = message
  return annotated
}

/** The executor's release name when these arguments are a production deploy
 * and it fully serves, publishing it first if it serves nothing; nothing
 * otherwise. Reads no bundle, so it runs while the kernel bundles. */
export let executor = async (
  { root, executor: { config: model, publish } }: Pick<
    Door,
    'root' | 'executor'
  >,
  args: string[],
  read: Reads['deployments'],
): Promise<string | undefined> => {
  if (
    command(args) != 'deploy' || envs(args).length ||
    args.some((arg) => /^--dry-run(=|$)/.test(arg))
  ) return
  let name = parse(io.readTextFileSync(join(root, model))).name
  if (typeof name != 'string') {
    throw Error('Executor config has no release name')
  }
  if (sole(await read(model))) return name
  let published = await publish().catch((error) => {
    console.log(`${name}: executor release not published: ${error}`)
    return 1
  })
  if (published == 0 && sole(await read(model))) return name
  console.log(
    `${name}: no fully serving executor release; hosted calls remain inline`,
  )
}
