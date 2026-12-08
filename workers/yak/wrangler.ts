#!/usr/bin/env -S deno run --allow-read --allow-write --allow-net=registry.cloudflare.com,api.cloudflare.com,yourname.yaks.app,yourname.yaks.fyi,yaks.app,yaks.fyi --allow-env --allow-sys=uid --allow-run=deno,node,pnpm,git,pgrep,kill,docker,env
// The one door to this Worker's wrangler: `deno task deploy:yak`,
// `deno task dev:yak` and their `-staging` variants come through here, so the
// pinned version is written once
// and `node_modules` is current before wrangler reads it.
//
// pnpm installs the repository workspace before bundling. Package manifests
// own dependencies and exports, so esbuild follows the same names as Deno.

// @yaks/cloudflare/wrangler pins Wrangler (its floor and why are written
// there); every caller runs that installed package, and installation is
// shared with the rest of the pnpm workspace.
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { openAsBlob } from 'node:fs'
import type { Metafile } from 'esbuild'
import { parse, stringify } from 'smol-toml'
import { imaged } from './sandbox/base.ts'
import { installed } from '@yaks/cli/dependencies'
import { releaseAssetKey, releaseScript } from '@yaks/web/release-assets'
import { once, sleep } from '@yaks/fp'
import {
  command,
  DEPLOY_ATTEMPTS,
  noted,
  retried,
  type StepResult,
  versionMessage,
  WRANGLER,
  WRANGLER_VERSION,
} from '@yaks/cloudflare/wrangler'
import { WATCHED } from '@yaks/admin/watched'
import { pendingFixes } from '@yaks/admin/deploy-fixes'
import { workers } from '@yaks/cloudflare/staged-worker'
import { bucket } from '@yaks/cloudflare/r2'
import { DASHBOARD_WARM_VERSION } from '@yaks/platform/routes'
import {
  bindObjectHosts,
  type ObjectHost,
  objectHostConfig,
  objectHosts,
  type ObjectOwners,
  objectOwners,
  objectScript,
} from '@yaks/platform/object-hosts'
import {
  commits,
  credentials,
  environment as namedEnvironment,
  envs,
  messageOf,
  type Reads,
  reads,
  script,
  sole,
} from '@yaks/cloudflare/deployed'
export { stale } from '@yaks/cli/dependencies'

export let dir = fileURLToPath(new URL('./', import.meta.url)).replace(
  /\/$/,
  '',
)

let repo = fileURLToPath(new URL('../../', import.meta.url))

// What serves, read through one `wrangler auth token` the first read asks
// for: every read waits for pnpm to install the pinned Wrangler first.
let deployHeaders = once(() => credentials(WRANGLER, dir))
let cloudflare = reads(dir, deployHeaders)

// Which hosts own the kernel's objects, and the object bindings the serving
// kernel has (`bound`), which a host may bind (object-hosts.ts
// `objectHostConfig`).
let servingObjects = async (
  args: string[],
): Promise<{ owners: ObjectOwners; bound: string[] }> => {
  let none = { owners: {}, bound: [] }
  if (!siblings(args).length || args.includes('--dry-run')) return none
  let { account, name } = script(
    io.readTextFileSync(join(dir, 'wrangler.toml')),
    namedEnvironment(envs(args)),
  )
  if (!account || !name) return none
  let api = workers(account, await deployHeaders())
  let bindings = await api.bindings(name).catch((error) => {
    if (error?.status == 404) return []
    throw error
  })
  let objects = bindings.filter((binding) => binding.namespace_id)
  if (!objects.length) return none
  let namespaces = await api.namespaces()
  return {
    owners: objectOwners(name, namespaces, bindings),
    bound: objects.map((binding) => binding.name),
  }
}

type R2Config = { r2_buckets?: { binding: string; bucket_name: string }[] }

let assetFiles = (folder: string) =>
  [...io.readDirSync(folder)].filter(({ isFile }) => isFile)
    .map(({ name }) => name).sort()

let browserModules = (folder: string) =>
  assetFiles(folder).filter((name) => releaseScript.test('/_yak/' + name))

/** Publish the files a release's pages may still need after it leaves.
 * The same public bytes can also seed the archive from a past build. A module
 * is named by its bytes, so one already archived stays as it is: only the
 * missing are put, since each call spends the account API's rate limit, which
 * builds landing minutes apart share. Answers how many were put. */
export let archiveScripts = async (
  args: string[],
  folder = join(dir, 'public', '_yak'),
) => {
  let toml = io.readTextFileSync(join(dir, 'wrangler.toml'))
  let env = namedEnvironment(envs(args))
  let config = parse(toml) as R2Config & { env?: Record<string, R2Config> }
  let bindings = env ? config.env?.[env]?.r2_buckets : config.r2_buckets
  let name = bindings?.find(({ binding }) => binding == 'BLOBS')?.bucket_name
  let { account } = script(toml, env)
  if (!name || !account) throw new Error('Release archive has no bucket')
  let blobs = bucket({ CF_ACCOUNT: account }, name, await deployHeaders())
  let kept = await blobs.keys(releaseAssetKey('/_yak/'))
  let files = browserModules(folder).filter((file) =>
    !kept.has(releaseAssetKey('/_yak/' + file))
  )
  let count = files.length
  let stored = await Promise.allSettled(
    Array.from({ length: 8 }, async () => {
      for (let file; (file = files.pop());) {
        await blobs.put(
          releaseAssetKey('/_yak/' + file),
          await openAsBlob(join(folder, file)),
        )
      }
    }),
  )
  for (let result of stored) {
    if (result.status == 'rejected') throw result.reason
  }
  return count
}

// A promise started now and awaited later: its failure reaches the step that
// awaits it, rather than ending the process as an unhandled rejection first.
let early = <T>(promise: Promise<T>) => {
  promise.catch(() => {})
  return promise
}

// A prerequisite made, and what making it took.
let timed = async <T>(name: string, make: () => Promise<T>) => {
  let started = performance.now()
  let value = await make()
  console.log(
    `${name}: ready in ${((performance.now() - started) / 1000).toFixed(3)}s`,
  )
  return value
}

let generated = async (name: string, args: string[]) => {
  let result = await spawnCommand('deno', {
    args: ['run', '--no-lock', '-A', ...args],
    stdin: 'null',
    stdout: 'inherit',
  }).spawn().status
  if (!result.success) throw new Error(`${name} generation failed`)
}

/** Independent prerequisites start together. A bundle waits for the files it
 * reads; writes wait for all of them. Every lane settles even when one fails. */
export let readiness = (
  make: {
    dependencies: () => Promise<boolean>
    web: () => Promise<void>
    catalog: () => Promise<void>
    cli?: () => Promise<void>
    client?: () => Promise<void>
  },
) => {
  let dependencies = Promise.resolve().then(make.dependencies)
  let web = Promise.resolve().then(make.web)
  let catalog = Promise.resolve().then(make.catalog)
  let cli = Promise.resolve().then(() => make.cli?.())
  let client = Promise.resolve().then(() => make.client?.())
  let all = Promise.allSettled([dependencies, web, catalog, cli, client])
    .then(
      (completed) => {
        for (let result of completed) {
          if (result.status == 'rejected') throw result.reason
        }
      },
    )
  return { dependencies, web, catalog, cli, client, all }
}

let preparing = () =>
  readiness({
    dependencies: () => timed('pnpm dependencies', () => installed(repo)),
    web: () =>
      timed('Web assets', () =>
        generated('Web asset', [
          join(repo, 'packages/web/static.ts'),
          join(dir, 'public/_web'),
          '@yaks/browse/web',
        ])),
    client: () =>
      timed('Site assets', () =>
        generated('Site asset', [join(dir, 'assets.ts')])),
    cli: () =>
      timed('Sandbox CLI', () =>
        generated('Sandbox CLI', [join(dir, 'sandbox/cli-assets.ts')])),
    catalog: () =>
      timed('Compiler catalog', () =>
        generated('Compiler catalog', [
          join(repo, 'bin/compiler-packages.ts'),
        ])),
  })

// Wrangler accepts --env on either side of the command. Both forms need
// the same commit annotation, so production and staging identify one build.
let deploying = (args: string[]) =>
  command(args) == 'deploy' ||
  (command(args) == 'versions' && args.includes('deploy'))

/** Run one Wrangler step, keeping its arguments and exit code. The command
 * boundary supplies diagnostics; the timer and signal belong to the caller.
 * Deploys get {@link DEPLOY_ATTEMPTS}; permanent failures and other commands
 * get one.
 * Each attempt that would change what serves first asks `allowed`, the deploy
 * guard as it stands then; one it refuses deploys nothing and exits 0. */
export let runStep = async (
  args: string[],
  execute: (args: string[]) => Promise<StepResult>,
  { wait = sleep, signal, allowed }: {
    wait?: typeof sleep
    signal?: AbortSignal
    allowed?: () => Promise<boolean>
  } = {},
): Promise<number> => {
  let promotes = deploying(args) && !args.includes('--dry-run')
  let { code } = await retried(args, async () => {
    if (signal?.aborted) return { code: 130, output: '' }
    if (promotes && allowed && !await allowed()) return { code: 0, output: '' }
    return await execute(args)
  }, { wait, signal, attempts: deploying(args) ? DEPLOY_ATTEMPTS : 1 })
  return code
}

// Forward bytes immediately, retaining only the diagnostic tail. Parallel
// siblings write directly rather than locking a shared stdout stream writer.
let forwarded = async (
  from: ReadableStream<Uint8Array>,
  to: { write: (bytes: Uint8Array) => Promise<number> },
) => {
  let decoder = new TextDecoder(), tail = ''
  for await (let bytes of from) {
    tail = (tail + decoder.decode(bytes, { stream: true })).slice(-65536)
    for (let at = 0; at < bytes.length;) {
      at += await to.write(bytes.subarray(at))
    }
  }
  return tail + decoder.decode()
}

let logTail = (path: string) => {
  try {
    using file = io.openSync(path)
    let bytes = new Uint8Array(Math.min(file.statSync().size, 65536))
    file.seekSync(-bytes.length, io.SeekMode.End)
    let size = file.readSync(bytes) ?? 0
    return new TextDecoder().decode(bytes.subarray(0, size))
  } catch {
    return ''
  }
}

// The Workers this one is a contract with, deployed from the same
// commit and to the same environment, so no Worker is ever deployed by hand:
// yak-out (outbound/) is this Worker's dispatch namespace's outbound Worker,
// handing every fetch an app makes back to this Worker's `Outbound`
// entrypoint; yak-esbuild (esbuild/) is what the ESBUILD binding compiles
// an app with at deploy (@yaks/esbuild), in a container of its own;
// yak-raster (raster/) is what the RASTER binding draws an app's icon.svg
// with; yak-browser (browser/) is what the BROWSER binding renders a draft
// with for app_preview; yak-sandbox (sandbox/) holds the Sandbox object and
// container the WORKBENCH binding names. After the kernel, yak-query binds
// its Store classes and yak-front binds both Workers.
export let QUERY = 'query/wrangler.toml'
export let FRONT = 'front/wrangler.toml'
export let SITE = 'public-serving/wrangler.toml'
export let SIBLINGS = [
  'outbound/wrangler.toml',
  'esbuild/wrangler.toml',
  'raster/wrangler.toml',
  'onnx/wrangler.toml',
  'browser/wrangler.toml',
  'sandbox/wrangler.toml',
  SITE,
  QUERY,
  FRONT,
]

// Each sibling's deploy arguments, or none when these arguments are not a
// deploy or already name a config of their own. A sibling's container rolls
// out as this Worker's does, so a `--containers-rollout` passes through.
export let siblings = (argv: string[]): string[][] =>
  command(argv) != 'deploy' ||
    argv.some((a) => /^(-c|--config)(=|$)/.test(a))
    ? []
    : SIBLINGS.map((c) => [...argv, '-c', c])

/// without('--containers-rollout', ['deploy', '--containers-rollout', 'none', '-c', 'b.toml']) -> ['deploy', '-c', 'b.toml']
/// without('--containers-rollout', ['deploy', '--containers-rollout=none']) -> ['deploy']
/** Arguments without `flag` and its value, in either form. */
export let without = (flag: string, args: string[]) =>
  args.filter((a, i) =>
    a != flag && !a.startsWith(`${flag}=`) && args[i - 1] != flag
  )

type Containers = {
  containers?: { image?: string; image_build_context?: string }[]
}

/** What the container images a config builds are made of, by path from
 * `root`: each `[[containers]]` Dockerfile and every file of its build
 * context (the Dockerfile's directory unless the config names one). An image
 * named by registry reference adds nothing; the config itself names it. */
export let images = (
  config: string,
  root = dir,
): Record<string, Uint8Array> => {
  let path = join(root, config)
  let parsed = parse(io.readTextFileSync(path)) as Containers & {
    env?: Record<string, Containers>
  }
  return imageInputs(
    path,
    root,
    [parsed, ...Object.values(parsed.env ?? {})]
      .flatMap((c) => c.containers ?? []),
  )
}

type Assets = { assets?: { directory?: string } }

/** The static files a config uploads beside its modules, by path from `root`:
 * every file under each `[assets]` directory it names. */
export let served = (
  config: string,
  root = dir,
): Record<string, Uint8Array> => {
  let path = join(root, config)
  let parsed = parse(io.readTextFileSync(path)) as Assets & {
    env?: Record<string, Assets>
  }
  let out: Record<string, Uint8Array> = {}
  for (let part of [parsed, ...Object.values(parsed.env ?? {})]) {
    if (!part.assets?.directory) continue
    let at = join(dirname(path), part.assets.directory)
    for (let [file, bytes] of Object.entries(contents(at))) {
      out[relative(root, join(at, file))] = bytes
    }
  }
  return out
}

// For images with an allowlist of context directories, hashing the Docker
// input need not read unrelated packages. Other ignore patterns conservatively
// fall back to hashing the entire context.
let dockerRoots = (file: string): string[] | undefined => {
  let rules = io.readTextFileSync(file).split(/\r?\n/)
    .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
  if (rules.shift() != '*' || !rules.includes('**/node_modules')) return
  let roots = []
  for (let rule of rules) {
    if (rule == '**/node_modules') continue
    if (!/^![a-zA-Z0-9_-]+$/.test(rule)) return
    roots.push(rule.slice(1))
  }
  return roots
}

let imageInputs = (
  path: string,
  root: string,
  all: NonNullable<Containers['containers']>,
) => {
  let out: Record<string, Uint8Array> = {}
  let add = (file: string) => {
    out[relative(root, file)] = io.readFileSync(file)
  }
  let walk = (at: string, restricted: boolean) => {
    for (let entry of io.readDirSync(at)) {
      let file = join(at, entry.name)
      if (entry.isDirectory && (!restricted || entry.name != 'node_modules')) {
        walk(file, restricted)
      } else if (entry.isFile) add(file)
    }
  }
  for (let { image, image_build_context: context } of all) {
    if (!image) continue
    let file = join(dirname(path), image)
    let stat
    try {
      stat = io.statSync(file)
    } catch {
      continue
    }
    if (stat.isDirectory) file = join(file, 'Dockerfile')
    add(file)
    let at = context ? join(dirname(path), context) : dirname(file)
    let ignore = file + '.dockerignore'
    let roots: string[] | undefined
    try {
      io.statSync(ignore)
      add(ignore)
      roots = dockerRoots(ignore)
    } catch (e) {
      if (!io.isNotFound(e)) throw e
    }
    for (let name of roots ?? ['']) walk(join(at, name), roots != null)
  }
  return out
}

/** Deploy dependencies together, then the kernel, its query Worker and its
 * public gateway. Settle every dependency before proceeding. */
export let runWrangler = async (
  argv: string[],
  run: (args: string[], unpinned?: boolean) => Promise<number>,
  prepare: () => Promise<string[]> = () => Promise.resolve(argv),
): Promise<number> => {
  let all = siblings(argv)
  let downstream = all.filter((args) => [QUERY, FRONT].includes(args.at(-1)!))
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

/** Prepare a disposable artifact while the read-only guard runs. Uploads may
 * begin once readiness and the guard permit them; their preparation can await
 * the artifact. Settle every lane before removing it, including refused or
 * failed guards, so no bundle process or temporary output outlives this door. */
export let preflight = async <T extends { remove: () => void }>(
  ready: () => Promise<unknown>,
  inspect: () => Promise<boolean>,
  prepare: () => Promise<T>,
  upload: (prepared: Promise<T>) => Promise<number>,
  writable: () => Promise<unknown> = () => Promise.resolve(),
): Promise<number> => {
  let readied = Promise.resolve().then(ready)
  let prepared = readied.then(prepare)
  let uploaded = Promise.allSettled([
    readied,
    Promise.resolve().then(inspect),
    Promise.resolve().then(writable),
  ])
    .then(([ready, allowed, writable]) => {
      if (ready.status == 'rejected') throw ready.reason
      if (allowed.status == 'rejected') throw allowed.reason
      if (writable.status == 'rejected') throw writable.reason
      return allowed.value ? upload(prepared) : 0
    })
  let [made, sent] = await Promise.allSettled([prepared, uploaded])
  try {
    if (made.status == 'rejected') throw made.reason
    if (sent.status == 'rejected') throw sent.reason
    return sent.value
  } finally {
    if (made.status == 'fulfilled') made.value.remove()
  }
}

let INPUTS = /(?:\ninputs:[a-f0-9]{64}$|^inputs:[A-Za-z0-9_-]{43}(?:\n|$))/

// All 256 bits fit in Cloudflare's 50-character deployment summary. Keep the
// full commit on the next line of the version's annotation.
export let siblingMessage = (digest: string, commit = '', graph?: string) =>
  `inputs:${Buffer.from(digest, 'hex').toString('base64url')}` +
  (commit ? `\n${commit}` : '') + (graph ? `\ngraph:${graph}` : '')

/** Skip an upload only when the single serving deployment carries the digest
 * of these exact inputs. A version's full annotation can replace a truncated
 * deployment summary only when it names that deployment's sole live version. */
export let sameUpload = (
  digest: string,
  deployments: unknown,
  version?: { id?: string; annotations?: Record<string, string> } | null,
): boolean => {
  let live = sole(deployments)
  if (!live) return false
  let message = messageOf(live)
  let matches = (message: string) =>
    message.split('\n')[0] == siblingMessage(digest) ||
    message.endsWith(`\ninputs:${digest}`)
  return matches(message) ||
    (!INPUTS.test(message) &&
      typeof live.versions[0].version_id == 'string' &&
      version?.id == live.versions[0].version_id &&
      matches(messageOf(version ?? null)))
}

/** Read the full annotation only when the single serving summary lacks it.
 * An unavailable identity means upload, just as a changed identity does. */
export let sameServing = async (
  digest: string,
  deployments: unknown,
  read: (id: string) => Promise<Parameters<typeof sameUpload>[2]>,
) => {
  let version: Parameters<typeof sameUpload>[2]
  let current = sole(deployments)
  if (
    current && typeof current.versions[0].version_id == 'string' &&
    !INPUTS.test(messageOf(current))
  ) {
    try {
      version = await read(current.versions[0].version_id)
    } catch { /* unread means upload */ }
  }
  return sameUpload(digest, deployments, version)
}

/** Wrangler's upload inputs, not source timestamps or the last main commit. */
export let uploadDigest = (
  config: string,
  modules: Record<string, Uint8Array>,
) => {
  let hash = createHash('sha256')
  for (
    let [name, body] of [
      ['config', new TextEncoder().encode(config)],
      ...Object.entries(modules).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
    ] as [string, Uint8Array][]
  ) {
    hash.update(`${name.length}:${name}:${body.length}:`)
    hash.update(body)
  }
  return hash.digest('hex')
}

/** The digest of what an upload is made of: its config, the pinned Wrangler
 * (not where this checkout installed it, so every worktree's deploy of the
 * same inputs finds the same upload serving), its flags, which can override
 * config bindings too, and the files it carries. Not its `--message`: that
 * names the commit, which changes on every push and is not what runs. */
export let inputsOf = (
  config: string,
  args: string[],
  files: Record<string, Uint8Array>,
) =>
  uploadDigest(
    JSON.stringify({
      config,
      wrangler: WRANGLER_VERSION,
      args: args.filter((arg, i) =>
        arg != '--message' && args[i - 1] != '--message'
      ),
    }),
    files,
  )

/** Every file under `at` that `keep` admits, by its path from `at`. */
let contents = (
  at: string,
  keep: (path: string) => boolean = () => true,
  out: Record<string, Uint8Array> = {},
  from = at,
) => {
  for (let entry of io.readDirSync(at)) {
    let file = join(at, entry.name)
    if (entry.isDirectory) contents(file, keep, out, from)
    else if (entry.isFile && keep(relative(from, file))) {
      out[relative(from, file)] = io.readFileSync(file)
    }
  }
  return out
}

/** The kernel's bundle as its upload carries it: the modules, not their
 * source maps or esbuild's account of its inputs. */
let shipped = (path: string) =>
  !path.endsWith('.map') && !path.startsWith('metafile.json')

// Use the Store's shipped graph, storage and HTTP sources to detect a
// runtime change even when its wire and vocabulary still accept every call.
// A page or Worker chunk reshuffle can keep the usual deferred rollout.
let storeSource =
  /^(?:\.\/)?(?:\.\.\/\.\.\/packages\/(?:api|durable-object|effects|graph|match|query|sql|sqlite|vocab)\/|(?:graph|documents|write-log)\.ts$|facets\/(?:store|app-effects)\.ts$)/
let graphDigest = async (root: string, meta: string) => {
  let [{ appVocab, storeWords }, { vocabFacets }, { operatorVocab }] =
    await Promise.all([
      import('./vocab.ts'),
      import('./load.ts'),
      import('./operator-store.ts'),
    ])
  let { inputs } = JSON.parse(io.readTextFileSync(meta)) as Metafile
  let files = Object.fromEntries(
    Object.keys(inputs).filter((p) => storeSource.test(p)).map((
      p,
    ) => [p, io.readFileSync(join(root, p))]),
  )
  return uploadDigest(
    JSON.stringify([
      appVocab().docs,
      storeWords('directory').docs,
      storeWords('git').docs,
      operatorVocab.docs,
      Object.values(vocabFacets).map((facet) => facet.docs),
    ]),
    files,
  )
}

let graphOf = (message: string) => /^graph:([a-f0-9]{64})$/m.exec(message)?.[1]

/** The commit a deploy message names: the kernel's starts with it, an object
 * host's carries it on a line of its own (`siblingMessage`). */
let commitIn = (message: string) =>
  /^([a-f\d]{40})\b/im.exec(message)?.[1].toLowerCase()

/** One fact read from what serves: from its deployment summary, else from
 * its version's full annotation, which a summary cut at 50 characters lacks. */
export type Served = (
  find: (message: string) => string | undefined,
) => Promise<string | undefined>

/** What serves `config`: its single live deployment, and that version's
 * annotation, read once and only when asked. */
let servingOf = (
  read: Reads,
  config: string,
  deployments: unknown,
  env: string[] = [],
) => {
  let live = sole(deployments)
  let version = live?.versions[0]?.version_id
  let annotation = once(async () => {
    if (!version) return null
    let detail = await read.version(config, version, env).catch(() => null)
    return detail?.id == version ? detail : null
  })
  let served: Served = async (find) =>
    find(messageOf(live)) ?? find(messageOf(await annotation()))
  return { version, annotation, served }
}

/** Why a Worker's objects take a deploy's code at once rather than by
 * wrangler.toml's deferred deadline, or null: platform fixes marked in Git
 * since the serving commit, or, for the Worker that owns the Store namespace
 * (given `graph`), a Store runtime (its `graph:` digest) unlike the serving
 * one. An immediate update restarts every live object and cuts the calls in
 * flight, so an ordinary deploy defers. Every Worker that owns objects asks:
 * the kernel's step, whose Outlast and Repl objects run code_mode, and each
 * object host's. */
export let urgency = async (
  served: Served,
  graph?: string,
  fixes?: (serving?: string) => Promise<string[]>,
): Promise<string | null> => {
  let fixed = fixes ? await fixes(await served(commitIn)) : []
  if (fixed.length) return `platform fixes ${fixed.join(', ')}`
  if (graph && await served(graphOf) != graph) {
    return 'the Store runtime changed'
  }
  return null
}

/** The update-mode arguments for a reason to update at once. */
let immediately = (why: string | null) => {
  if (!why) return []
  console.log(`Durable Objects update immediately: ${why}.`)
  return [UPDATE_MODE, 'immediate']
}

/** What the kernel's deploy runs: its upload, its version annotated with the
 * digest of its inputs ({@link inputsOf}: config, served executor, flags,
 * modules and assets), or, when the single version serving was made from the
 * same inputs, a deployment of that version under this commit's message. A
 * push that changes nothing the kernel runs (a test, a probe, a package it
 * doesn't bundle) builds the same bytes, and the same bytes as a new version
 * would start every isolate cold. The deployment names the commit, so the
 * guard, the deploy catch-up and `yak admin deploys` see it live. Without a
 * bundle (`-c`, `--no-bundle`) or a message, or in a dry run, it uploads as
 * asked. */
export let kernelStep = async (
  argv: string[],
  { args, output, executor, graph, owners }: {
    args: string[]
    output?: string
    executor?: string
    graph?: string
    owners?: ObjectOwners
  },
  read: Reads = cloudflare,
  root = dir,
  fixes?: (serving?: string) => Promise<string[]>,
): Promise<string[]> => {
  let said = argv.indexOf('--message')
  if (!output || said < 0 || argv.includes('--dry-run')) return args
  let env = envs(argv)
  let serving = Promise.resolve().then(() =>
    read.deployments('wrangler.toml', env)
  ).catch(() => undefined)
  let files = contents(output, shipped)
  for (let [path, bytes] of Object.entries(contents(join(root, 'public')))) {
    files[`public/${path}`] = bytes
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
    ...graph ? [`graph:${graph}`] : [],
    `inputs:${digest}`,
  )
  let deployments = await serving
  let { version, annotation, served } = servingOf(
    read,
    'wrangler.toml',
    deployments,
    env,
  )
  let requested = kept(args, UPDATE_MODE)
  let override = requested.length
    ? []
    : immediately(await urgency(served, graph, fixes))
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
      ...override,
    ]
  }
  let annotated = [...args, ...override]
  annotated[annotated.indexOf('--message') + 1] = message
  return annotated
}

/** Replace local image builds with source-addressed registry images. The temporary
 * config stays beside its original so Wrangler resolves every other path alike. */
export let siblingImages = async (
  config: string,
  ensure: typeof imaged = imaged,
  root = dir,
  wrangler = WRANGLER,
) => {
  let path = join(root, config)
  let parsed = parse(io.readTextFileSync(path)) as Containers & {
    env?: Record<string, Containers>
  }
  let refs = new Map<string, string>()
  for (let part of [parsed, ...Object.values(parsed.env ?? {})]) {
    for (let container of part.containers ?? []) {
      let image = container.image
      if (!image) continue
      let dockerfile = join(dirname(path), image)
      try {
        if (io.statSync(dockerfile).isDirectory) {
          dockerfile = join(dockerfile, 'Dockerfile')
        }
      } catch {
        continue
      }
      let context = container.image_build_context
        ? join(dirname(path), container.image_build_context)
        : dirname(dockerfile)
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
        ref = await ensure({
          wrangler,
          name: `yak-${dirname(config).replaceAll('/', '-')}:inputs-${digest}`,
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
  let temp = io.makeTempFileSync({
    dir: dirname(path),
    prefix: '.images-',
    suffix: '.toml',
  })
  try {
    io.writeTextFileSync(temp, stringify(parsed))
  } catch (error) {
    io.removeSync(temp)
    throw error
  }
  return { config: relative(root, temp), remove: () => io.removeSync(temp) }
}

type Bundle = { entry: string; output: string }

// The executor has an independent Builds connection. Naming it before that
// project publishes its first release would prevent kernel deployment, so
// only a fully serving release grants the kernel its service binding.

/** The executor's release name when these arguments are a production deploy
 * and it fully serves; nothing otherwise. Reads no bundle, so it runs while
 * the kernel bundles. */
export let executor = async (
  args: string[],
  read: Reads['deployments'] = cloudflare.deployments,
  root = dir,
): Promise<string | undefined> => {
  if (
    command(args) != 'deploy' || envs(args).length ||
    args.some((arg) => /^--dry-run(=|$)/.test(arg))
  ) return
  let model = '../model/wrangler.toml'
  let name = parse(io.readTextFileSync(join(root, model))).name
  if (typeof name != 'string') {
    throw Error('Executor config has no release name')
  }
  if (!sole(await read(model))) {
    console.log(
      `${name}: no fully serving executor release; hosted calls remain inline`,
    )
    return
  }
  return name
}

/** These arguments with the serving executor {@link executor} named bound as
 * MODEL, through a disposable config beside theirs; unchanged without one. */
export let modelBound = (
  args: string[],
  name: string | undefined,
  root = dir,
) => {
  if (!name) return { args, remove: () => {} }
  let at = args.indexOf('-c')
  let path = resolve(root, at >= 0 ? args[at + 1] : 'wrangler.toml')
  let parsed = parse(io.readTextFileSync(path))
  let services = Array.isArray(parsed.services) ? parsed.services : []
  parsed.services = [
    ...services.filter((service) =>
      !service || typeof service != 'object' || !('binding' in service) ||
      service.binding != 'MODEL'
    ),
    { binding: 'MODEL', service: name },
  ]
  let config = io.makeTempFileSync({
    dir: dirname(path),
    prefix: '.model-',
    suffix: '.toml',
  })
  try {
    io.writeTextFileSync(config, stringify(parsed))
  } catch (error) {
    io.removeSync(config)
    throw error
  }
  let bound = [...args]
  if (at >= 0) bound[at + 1] = relative(root, config)
  else bound.push('-c', relative(root, config))
  console.log(`${name}: serving executor bound as MODEL`)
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

/** A local `dev` gives the port to yak-front, with the kernel and query Worker
 * behind its service bindings. Wrangler gives `--var` overrides only to the
 * first config, so the other Workers run from copies with those overrides. */
export let fronted = (args: string[], root = dir) => {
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
    let config = io.makeTempFileSync({
      dir: dirname(path),
      prefix: '.dev-',
      suffix: '.toml',
    })
    copies.push(config)
    io.writeTextFileSync(config, stringify(parsed))
    return relative(root, config)
  }
  try {
    return {
      args: [
        ...args,
        '-c',
        FRONT,
        '-c',
        overridden('wrangler.toml'),
        '-c',
        overridden(QUERY),
        '-c',
        overridden(SITE),
      ],
      remove,
    }
  } catch (error) {
    remove()
    throw error
  }
}

let bundleEntry = (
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

/** Serve this upload's named files straight from assets. Use exact paths
 * so an older module reaches the archive. Wrangler allows 100 rules,
 * including the catch-all. Files beyond that still serve via ASSETS. */
export let direct = (
  config: Record<string, unknown>,
  names: string[],
) => {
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

// Keep relative bindings, assets and image paths beside their original config.
// These modules already contain the pin's transforms and source maps. `fit`
// is what one Worker's config needs besides, as the kernel's sheets.
let unbundled = async (
  from: string,
  { entry, output }: Bundle,
  root: string,
  fit: (config: Record<string, unknown>) => unknown = () => {},
) => {
  let path = join(root, from)
  let parsed = parse(io.readTextFileSync(path))
  await fit(parsed)
  return preparedConfig(path, parsed, { entry, output })
}

let preparedConfig = (
  path: string,
  parsed: Record<string, unknown>,
  { entry, output }: Bundle,
) => {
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
  let config = io.makeTempFileSync({
    dir: dirname(path),
    prefix: '.bundle-',
    suffix: '.toml',
  })
  try {
    io.writeTextFileSync(config, stringify(parsed))
    return config
  } catch (error) {
    io.removeSync(config)
    throw error
  }
}

let scratch = (root: string, prefix: string): string => {
  let dir = join(root, '.wrangler')
  io.mkdirSync(dir, { recursive: true })
  return io.makeTempDirSync({ dir, prefix })
}

/** Build the kernel before uploads finish, then hand Wrangler the same
 * modules and source maps through the original config's bindings. */
export let bundled = async (
  args: string[],
  make: (output: string, meta: string) => Promise<void>,
  root = dir,
  owners: ObjectOwners = {},
) => {
  if (
    !siblings(args).length ||
    args.some((a) => /^(--no-bundle)(=|$)/.test(a))
  ) {
    return { args, output: undefined, remove: () => {} }
  }
  let output = scratch(root, 'kernel-')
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
    let assets = assetFiles(join(root, 'public', '_yak'))
    // Keep the render-blocking styles among Wrangler's direct asset routes,
    // even when the shared modules fill the remaining slots.
    let names = [
      ...assets.filter((file) =>
        /^(pages|style)\.[0-9a-f]{10}\.css$/.test(file)
      ),
      ...assets.filter((file) => releaseScript.test('/_yak/' + file)),
      ...assets,
    ].map((file) => '_yak/' + file)
    config = await unbundled(
      'wrangler.toml',
      { entry: join(output, 'index.js'), output },
      root,
      (parsed) => {
        bindObjectHosts(parsed, namedEnvironment(envs(args)), owners)
        direct(parsed, names)
      },
    )
    return { args: [...upload, '-c', config], output, meta, remove }
  } catch (error) {
    remove()
    throw error
  }
}

export type PreparedSibling = {
  args: string[]
  config: string
  root: string
  started: number
  code?: number
  refresh?: string[]
  bundle?: Bundle
  owners?: ObjectOwners
  remove: () => void
}

/** Bundle a sibling and read its serving deployment, without uploading or
 * preparing images. The caller owns the returned artifact until upload ends. */
export let prepareSibling = async (
  args: string[],
  wrangler = WRANGLER,
  root = dir,
  query = (argv: string[]) =>
    spawnCommand('env', {
      args: [...PINNED.flatMap((v) => ['-u', v]), ...wrangler, ...argv],
      cwd: root,
      stdout: 'piped',
      stderr: 'piped',
    }).output(),
  read: Reads = cloudflare,
  owners: ObjectOwners = {},
): Promise<PreparedSibling> => {
  let config = args[args.indexOf('-c') + 1]
  let started = performance.now()
  let dry = args.includes('--dry-run')
  let preparedWorker = config == QUERY || config == SITE
  if (dry && !preparedWorker) {
    return { args, config, root, started, remove: () => {} }
  }
  let output = scratch(root, 'sibling-')
  let remove = () => io.removeSync(output, { recursive: true })
  let meta = join(output, 'metafile.json')
  let compile = async () => {
    if (preparedWorker) {
      await generated('Serving modules', [
        join(root, 'bundle.ts'),
        output,
        meta,
        config == QUERY ? 'query' : 'public-serving',
      ])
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
    if (code) return { args, config, root, started, code, remove }
    let bundle = bundleEntry(
      output,
      meta,
      preparedWorker ? root : dirname(join(root, config)),
      preparedWorker ? join(dirname(config), 'index.ts') : undefined,
    )
    if (dry) return { args, config, root, started, bundle, remove }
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
    let rebound = bindObjectHosts(
      deployConfig,
      namedEnvironment(envs(args)),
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
      // Only Front needs to refresh its service bindings. A sibling's
      // version can gain new bindings while this build prepares.
      let refresh = config == FRONT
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
        root,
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
    return { args: annotated, config, root, started, bundle, owners, remove }
  } catch (error) {
    remove()
    throw error
  }
}

/** Upload only a changed, successfully prepared sibling. Image preparation
 * remains on this side of the deploy guard. */
export let uploadSibling = async (
  { args, config, root, started, code, refresh, bundle, owners }:
    PreparedSibling,
  run: (args: string[], unpinned?: boolean) => Promise<number>,
  wrangler = WRANGLER,
  ensure = imaged,
) => {
  if (code != null) return code
  if (refresh) return await run(refresh, true)
  if (!bundle && args.includes('--dry-run')) return await run(args, true)
  let image = /(^| )--containers-rollout[= ]none( |$)/.test(args.join(' '))
    ? { config, remove: () => {} }
    : await siblingImages(config, ensure, root, wrangler)
  let annotated = [...args]
  let result: number
  let artifact: string | undefined
  try {
    if (bundle) {
      artifact = await unbundled(
        image.config,
        bundle,
        root,
        (config) =>
          bindObjectHosts(config, namedEnvironment(envs(args)), owners ?? {}),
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

/** The Store and Builder hosts this kernel's serving bindings hand its
 * objects to: none until a namespace's owner is its host. */
let hostsOf = (argv: string[], owners: ObjectOwners): ObjectHost[] => {
  let { name: kernel } = script(
    io.readTextFileSync(join(dir, 'wrangler.toml')),
    namedEnvironment(envs(argv)),
  )
  return (Object.keys(objectHosts) as ObjectHost[]).filter((kind) =>
    kernel && owners[kind] == objectScript(kernel, kind)
  )
}

/** A host's modules, bundled beside the kernel's, and for a host whose
 * objects run the Store's runtime (`runtime`), the digest of that runtime. */
let hostModules = async (kind: ObjectHost) => {
  let output = scratch(dir, kind.toLowerCase() + '-')
  let meta = join(output, 'metafile.json')
  try {
    await timed(kind + ' modules', () =>
      generated(kind + ' modules', [
        join(dir, 'bundle.ts'),
        output,
        meta,
        objectHosts[kind].entry,
      ]))
    let graph = objectHosts[kind].runtime
      ? await graphDigest(dir, meta)
      : undefined
    return { kind, output, graph }
  } catch (error) {
    io.removeSync(output, { recursive: true })
    throw error
  }
}

/** What an object host's deploy runs: nothing (null) when its single serving
 * version has the same inputs, else a deploy annotated with them, the commit
 * and the Store runtime's digest, live at once when `urgent` gives a reason
 * ({@link urgency}) and otherwise by the host's deferred deadline. */
export let hostStep = async (
  config: string,
  { digest, commit, graph }: {
    digest: string
    commit?: string
    graph?: string
  },
  urgent?: (served: Served) => Promise<string | null>,
  read: Reads = cloudflare,
): Promise<string[] | null> => {
  let deployments = await read.deployments(config)
  let { annotation, served } = servingOf(read, config, deployments)
  if (await sameServing(digest, deployments, annotation)) return null
  return [
    'deploy',
    '-c',
    config,
    '--message',
    siblingMessage(digest, commit, graph),
    ...immediately(urgent ? await urgent(served) : null),
  ]
}

/** Deploy a host's bundled modules, unless what serves has the same. */
let uploadObjectHost = async (
  { kind, output, graph }: Awaited<ReturnType<typeof hostModules>>,
  argv: string[],
  owners: ObjectOwners,
  bound: string[],
  executor: string | undefined,
  run: (args: string[], unpinned?: boolean) => Promise<number>,
  urgent: (served: Served, graph?: string) => Promise<string | null>,
) => {
  let path = join(dir, 'wrangler.toml')
  let text = io.readTextFileSync(path)
  let env = namedEnvironment(envs(argv))
  let { name: kernel } = script(text, env)
  let config = objectHostConfig(parse(text), env, kernel!, kind, owners, bound)
  if (executor && !env) {
    config.services.push({ binding: 'MODEL', service: executor })
  }
  let entry = join(output, objectHosts[kind].entry.replace(/\.ts$/, '.js'))
  let digest = inputsOf(stringify(config), [], contents(output, shipped))
  let file = preparedConfig(path, config, { entry, output })
  try {
    let step = await hostStep(
      relative(dir, file),
      {
        digest,
        commit: argv[argv.indexOf('--message') + 1]?.slice(0, 40),
        graph,
      },
      (served) => urgent(served, graph),
    )
    return step ? await run(step, true) : 0
  } finally {
    io.removeSync(file)
  }
}

/** Settle every lane, then throw the first failure. */
let settled = async <T>(lanes: Promise<T>[]) => {
  let done = await Promise.allSettled(lanes)
  for (let result of done) {
    if (result.status == 'rejected') throw result.reason
  }
  return done.map((result) => (result as PromiseFulfilledResult<T>).value)
}

// What Workers Builds pins to this Worker. Inherited by another Worker's
// deploy, the first deploys it under this Worker's name and the second fails
// its tag check, so each sibling's deploy runs without them (bin/build-yak drops
// them for staging the same way).
export let PINNED = ['WRANGLER_CI_OVERRIDE_NAME', 'WRANGLER_CI_MATCH_TAG']

// Every process under `pid`, children before parents. Through pgrep(1):
// reading /proc is something Deno grants only to --allow-all.
export let descendants = (pid: number): number[] => {
  let out = spawnCommand('pgrep', { args: ['-P', String(pid)] })
    .outputSync()
  let kids = new TextDecoder().decode(out.stdout).split('\n').filter(Boolean)
    .map(Number)
  return kids.flatMap((kid) => [...descendants(kid), kid])
}

// ---- which commit may go live ----------------------------------------------
//
// Builds finish in any order. A completed build may deploy unless a newer
// commit is already live: on main's history, only a commit that
// equals or descends from what serves goes live. Read live versions again
// right before the step that puts a version live, and before each retry: a
// newer build can go live while this one prepares, uploads or waits.
// `wrangler deploy` uploads and goes live in one call, so a look before it is
// as old as Wrangler's start and the upload: on 2026-11-07 f08d33d0's look was
// 27 s old when it went live, 9 s after its child d6e29ff9 had (a look after
// a deploy, `undo`, then saw it and was refused by the same guard, since
// f08d33d0 alone was live by then). The kernel's version is uploaded first,
// serving nothing, and goes live in a step of its own (`staged`). Nothing is
// put back after a deploy: a build behind a newer live commit declines and
// says so, and leaves the newer one serving.

/** This build's commit and the commits live now, with whether each is ahead
 * of this one (null when git cannot tell). */
export type Seen = {
  head: string
  live: { sha: string; ahead: boolean | null }[]
}

let short = (sha: string) => sha.slice(0, 8)

/** Why this commit must not go live, or null when it may. Equality permits a
 * retry to finish a gateway promotion after its kernel went live; kernelStep
 * reuses unchanged kernel bytes instead of starting its isolates cold. */
export let superseded = ({ head, live }: Seen): string | null => {
  let newer = live.find((l) => l.ahead)
  return newer
    ? `${short(newer.sha)} is live and ahead of ${short(head)}`
    : null
}

let git = async (root: string, ...args: string[]) => {
  let r = await spawnCommand('git', {
    args,
    cwd: root,
    stdout: 'piped',
    stderr: 'null',
  }).output()
  return { code: r.code, out: new TextDecoder().decode(r.stdout).trim() }
}

// Fetches a commit a shallow clone lacks: its ancestry alone (`tree:0`), or
// with its trees (`blob:none`) to compare it, never historical file contents.
let fetched = async (
  root: string,
  sha: string,
  filter: 'tree:0' | 'blob:none',
  read = git,
) => {
  if (!(await read(root, 'cat-file', '-e', `${sha}^{commit}`)).code) return
  await timed(`Git ${filter} ${short(sha)}`, () =>
    read(
      root,
      'fetch',
      '--quiet',
      '--no-tags',
      `--filter=${filter}`,
      'origin',
      sha,
    ))
}

// A watched path as the trigger means it, from the repository's top: git reads
// a pathspec from the directory it runs in, and a deploy runs in its Worker's.
let top = (spec: string) =>
  spec.startsWith(':(') ? `:(top,${spec.slice(2)}` : `:(top)${spec}`

/** Whether the watched source differs between two commits, so the later one
 * starts a build; fetches what `root`'s clone lacks, and is null when git
 * cannot tell. `root` is any directory of the checkout, and a Worker with a
 * build trigger of its own names its paths. */
export let changed = async (
  root: string,
  from: string,
  to: string,
  watched = WATCHED,
  read = git,
): Promise<boolean | null> => {
  for (let sha of [from, to]) await fetched(root, sha, 'blob:none', read)
  let { code } = await read(
    root,
    'diff',
    '--quiet',
    from,
    to,
    '--',
    ...watched.map(top),
  )
  return code == 0 ? false : code == 1 ? true : null
}

/** What a deploy from `root`'s checkout sees, given the commits live now.
 * Fetch ancestry a shallow clone lacks, without trees or file contents. */
export let seen = async (
  root: string,
  live: string[] | Promise<string[]>,
  read = git,
): Promise<Seen> => {
  let [checked, named] = await Promise.all([
    read(root, 'rev-parse', 'HEAD'),
    live,
  ])
  let head = checked.out
  return {
    head,
    live: await Promise.all(
      named.map(async (sha) => ({
        sha,
        ahead: await aheadOf(root, head, sha, read),
      })),
    ),
  }
}

/** Whether `sha` descends from `head` (null when git cannot tell), fetching
 * the ancestry a shallow clone lacks. */
export let aheadOf = async (
  root: string,
  head: string,
  sha: string,
  read = git,
): Promise<boolean | null> => {
  if (sha == head) return false
  await fetched(root, sha, 'tree:0', read)
  let { code } = await read(root, 'merge-base', '--is-ancestor', head, sha)
  return code == 0 ? true : code == 1 ? false : null
}

// ---- how Durable Objects take the new code ----------------------------------
//
// wrangler.toml defers each busy object's code update for up to 30 minutes, so
// an Operator finishes its turn across a deploy burst (T-2212). An object that
// fails every request is busy too: on 2026-11-23 the Directory and the Stores
// kept failing for 17 minutes after the fix 5ab8a7a98 went live, until the same
// version was deployed again with immediate updates (T-2903, T-2954). So the
// deploy probes production beside its preparation, and when production does
// not answer, the version goes live with immediate updates. Fixes named in
// Git also take immediate updates even when the public probe answers. The
// Builder resumes checkpointed Operator work after an immediate update.

/** The door each environment's deploy probes: the recipe box of the demo space
 * (M-37804), whose API asks the Directory for the space and its Store for the
 * person. In the 2026-11-23 outage it timed out. Staging has no `yourname`
 * space, so there the Directory answers 404. */
export let PROBES: Record<string, string> = {
  production: 'https://yourname.yaks.app/recipes/api/me',
  staging: 'https://yourname.yaks.fyi/recipes/api/me',
}

// Exercise the gateway as soon as a promotion can be routed. A signed-out
// Dashboard HEAD loads its route and renderer without opening a store.
let DASHBOARD_WARM: Record<string, { url: string; worker: string }> = {
  production: { url: 'https://yaks.app/checks', worker: 'yak' },
  staging: { url: 'https://yaks.fyi/checks', worker: 'yak-staging' },
}

export let warmDashboard = async (
  at: string,
  version: string,
  get: typeof fetch = fetch,
  note = console.log,
  staged = false,
) => {
  let target = DASHBOARD_WARM[at]
  if (!target) return false
  let started = Date.now()
  let deadline = started + 2_000
  try {
    do {
      let response = await get(target.url, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        headers: {
          'Cloudflare-Workers-Version-Overrides':
            `${target.worker}="${version}"`,
          [DASHBOARD_WARM_VERSION]: version,
        },
      })
      let timing = response.headers.get('server-timing') ?? ''
      let served = /dashboard_version;desc="([^"]+)"/.exec(timing)?.[1]
      let pageModules = /(?:^|,\s*)page_modules;dur=([\d.]+)/.exec(timing)?.[1]
      let ms = Date.now() - started
      let ray = response.headers.get('cf-ray')
      note(
        `Dashboard warm ${at}${
          staged ? ' before promotion' : ''
        }: HTTP ${response.status}, ${ms} ms, version ${
          served ?? 'unreported'
        } (wanted ${version})${
          pageModules == null ? '' : `, page modules ${pageModules} ms`
        }${ray ? `, ray ${ray}` : ''}`,
      )
      await response.body?.cancel()
      if (served == version) {
        return response.status == 303 && pageModules != null
      }
      if (!staged) return false
      // A colo can still be serving the previous deployment. Try again while
      // the one warm-up budget has time for the new isolate to answer.
      await sleep(Math.max(0, Math.min(125, deadline - Date.now())))
    } while (Date.now() < deadline)
    return false
  } catch {
    note(`Dashboard warm ${at}: no response in ${Date.now() - started} ms`)
    return false
  }
}

/** How long the probe waits for an answer. It runs beside a minute of
 * preparation, so waiting costs the deploy nothing. */
export let PROBE_WAIT = 10_000

/** Wrangler's flag for how Durable Objects take a deployment's code. Only the
 * steps that go live (`deploy`, `versions deploy`) take it. */
export let UPDATE_MODE = '--durable-objects-code-update-mode'

let kept = (args: string[], ...flags: string[]) =>
  args.flatMap((a, i) =>
    flags.includes(a)
      ? [a, args[i + 1]]
      : flags.some((f) => a.startsWith(`${f}=`))
      ? [a]
      : []
  )

/// environment(['deploy']) -> 'production'
/// environment(['deploy', '--env', 'staging']) -> 'staging'
/// environment(['deploy', '--env=staging']) -> 'staging'
/// environment(['deploy', '-e', 'staging']) -> 'staging'
/** The environment these arguments deploy to. */
export let environment = (args: string[]) => {
  let [flag, value] = envs(args)
  return flag?.startsWith('--env=') ? flag.slice(6) : value ?? 'production'
}

/** Why `url` shows production failing (no answer within `wait`, or a 5xx), or
 * null when it answers. */
export let failing = async (
  url: string,
  get: typeof fetch = fetch,
  wait = PROBE_WAIT,
): Promise<string | null> => {
  let res = await get(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(wait),
  }).catch((e: Error) => e)
  if (res instanceof Error) {
    return `${url}: ${
      res.name == 'TimeoutError' ? `no answer in ${wait / 1000} s` : res.message
    }`
  }
  await res.body?.cancel()
  return res.status >= 500 ? `${url}: ${res.status}` : null
}

/** The update-mode arguments for a deploy to `args`'s environment: immediate
 * when its probe finds production failing, none (wrangler.toml's deferred)
 * otherwise. */
export let updateMode = async (
  args: string[],
  get: typeof fetch = fetch,
  note = console.log,
  wait = PROBE_WAIT,
): Promise<string[]> => {
  let url = PROBES[environment(args)]
  if (!url) return []
  let why = await failing(url, get, wait)
  note(
    why
      ? `production is failing (${why}); Durable Objects take this deploy immediately`
      : `${url} answers`,
  )
  return why ? [UPDATE_MODE, 'immediate'] : []
}

// Wrangler's account of what its `versions upload` made, and what it says when
// a migration stops one.
let UPLOADED = /Worker Version ID: ([0-9a-f]{8}-[0-9a-f-]{27})/
let MIGRATING = /pending Durable Object migration/

type WarmDeployment = {
  current: () => Promise<ReturnType<typeof sole>>
  warm: (version: string) => Promise<boolean>
}

/// staged(['deploy', '--message', 'm', '-c', 'b.toml']).upload -> ['versions', 'upload', '--message', 'm', '-c', 'b.toml']
/// staged(['--env', 's', 'deploy', '-c', 'b.toml', '--message', 'm']).promote('v1') -> ['versions', 'deploy', 'v1@100%', '--yes', '--env', 's', '-c', 'b.toml', '--message', 'm']
/// staged(['deploy', '--config=b.toml', '--message', 'm', '-e', 's']).triggers -> ['triggers', 'deploy', '--config=b.toml', '-e', 's']
/// staged(['deploy', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']).upload -> ['versions', 'upload', '-c', 'b.toml']
/// staged(['deploy', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']).promote('v1') -> ['versions', 'deploy', 'v1@100%', '--yes', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']
/** A `wrangler deploy` as the three steps it makes: upload a version that
 * serves nothing, put that version live (`versions deploy`, which also syncs
 * the settings versions don't carry, and takes the update mode), then apply
 * its triggers (crons, queue consumers, routes). */
export let staged = (args: string[]) => {
  let at = args.indexOf(command(args)!)
  return {
    upload: without(UPDATE_MODE, [
      ...args.slice(0, at),
      'versions',
      'upload',
      ...args.slice(at + 1),
    ]),
    promote: (version: string) => [
      'versions',
      'deploy',
      `${version}@100%`,
      '--yes',
      ...kept(args, '--env', '-e', '-c', '--config', '--message', UPDATE_MODE),
    ],
    triggers: [
      'triggers',
      'deploy',
      ...kept(args, '--env', '-e', '-c', '--config'),
    ],
  }
}

/** Deploys the kernel through its {@link staged} steps. `upload` runs a
 * Wrangler step and answers its output; `run` runs one the guard looks at
 * first when it puts a version live; `declined` says whether the guard
 * refused, and then the triggers stay as the live version left them. A
 * pending Durable Object migration, which only `wrangler deploy` applies,
 * deploys in one step, its look before the upload. */
export let stagedDeploy = async (
  args: string[],
  upload: (args: string[]) => Promise<StepResult>,
  run: (args: string[]) => Promise<number>,
  declined: () => boolean,
  note = console.log,
  wentLive?: (version: string) => void,
  warming?: WarmDeployment,
): Promise<number> => {
  let steps = staged(args)
  let { code, output } = await upload(steps.upload)
  if (code && MIGRATING.test(output)) {
    note('a Durable Object migration is pending; deploying in one step')
    return await run(args)
  }
  if (code) return code
  let version = UPLOADED.exec(output)?.[1]
  if (!version) {
    note('wrangler versions upload named no version; nothing went live')
    return 1
  }
  // A version override can reach a version that takes zero traffic. Warm
  // that isolate before it starts taking visits. Urgent object updates and
  // deployments without a single serving version take the direct path.
  if (warming && !kept(args, UPDATE_MODE).length) {
    let current = await warming.current()
    let previous = current?.versions[0]?.version_id
    if (previous && previous != version) {
      let stage = steps.promote(version)
      stage.splice(2, 1, `${previous}@100%`, `${version}@0%`)
      let message = stage.indexOf('--message')
      if (message >= 0) stage[message + 1] = messageOf(current)
      let prepared = await run(stage)
      if (declined()) return prepared
      if (!prepared) await warming.warm(version)
    }
  }
  let promoted = await run(steps.promote(version))
  if (promoted || declined()) return promoted
  wentLive?.(version)
  return await run(steps.triggers)
}

/** The deploy guard looks beside preparation (`first`) and reads fresh live
 * versions before each upload (`still`). Once a newer commit is live, this
 * build leaves it serving for every remaining upload. */
export let guard = (
  look: () => Promise<Seen>,
  note = console.log,
) => {
  let looked: Promise<Seen> | undefined
  let once = () => looked ??= look()
  let refused: string | null = null
  let decide = (saw: Seen) => {
    refused ??= superseded(saw)
    if (refused) note(`not deploying: ${refused}`)
    return !refused
  }
  return {
    first: async () => {
      let saw = await once()
      let live = saw.live.map((l) =>
        short(l.sha) + (l.ahead == null ? '?' : '')
      )
      note(`deploy ${short(saw.head)}: live ${live.join(' ') || '(unread)'}`)
      return decide(saw)
    },
    still: async () => !refused && decide(await look()),
    declined: () => refused != null,
  }
}

if (import.meta.main) {
  let began = new Date()
  let started = performance.now()
  let argv = [...system.args]
  let wrangler = WRANGLER
  let guarded = command(argv) === 'deploy' && !argv.includes('--dry-run')
  let door = guarded
    ? guard(() =>
      seen(
        dir,
        readied.then(() => commits(cloudflare, 'wrangler.toml', envs(argv))),
      )
    )
    : undefined
  let inspect = async () => door ? await door.first() : true
  // Probed beside preparation; the kernel's step that goes live takes it.
  let still = async () => door ? await door.still() : true
  if (command(argv) === 'deploy') {
    // Versions carry their commit so `yak admin deploys` need not infer it by
    // time, and when this door began, which the deploy catch-up times.
    let commit = await spawnCommand('git', {
      args: ['log', '-1', '--format=%H %s'],
      cwd: dir,
      stdout: 'piped',
      stderr: 'inherit',
    }).output()
    if (!commit.success) system.exit(commit.code)
    let line = new TextDecoder().decode(commit.stdout).trim()
    argv.push('--message', versionMessage(line, began))
  }
  let children = new Set<system.ChildProcess>()
  let stopped = new AbortController()
  // A signal to this door reaches wrangler too; otherwise a stopped `tail`
  // leaves wrangler streaming and its reader waiting on a pipe that never
  // closes (verify-deploy.ts hung ten minutes on a three-minute tail). The
  // whole subtree is signalled, deepest first. Through kill(1), not
  // system.kill: that needs the unrestricted run permission, and this door
  // runs with an allowlist (node, pnpm, git, pgrep, kill, docker, env).
  for (let signal of ['SIGINT', 'SIGTERM'] as const) {
    system.addSignalListener(signal, () => {
      stopped.abort()
      let pids = [...children].flatMap((child) => [
        ...descendants(child.pid),
        child.pid,
      ]).map(String)
      if (!pids.length) return
      spawnCommand('kill', {
        args: ['-s', signal.slice(3), ...pids],
        stderr: 'null',
      }).spawn()
    })
  }
  // env(1) execs wrangler in its own place, so the pid signalled is the same.
  let spawned = async (
    argv: string[],
    unpinned = false,
  ): Promise<StepResult> => {
    console.log(
      `Wrangler ${command(argv)} ${
        argv.includes('-c') ? argv[argv.indexOf('-c') + 1] : 'wrangler.toml'
      }: starting at ${((performance.now() - started) / 1000).toFixed(3)}s`,
    )
    let [cmd, ...args] = unpinned
      ? ['env', ...PINNED.flatMap((v) => ['-u', v]), ...wrangler]
      : wrangler
    let capture = deploying(argv) ||
      command(argv) == 'versions' && argv.includes('upload')
    let log = capture ? io.makeTempFileSync({ suffix: '.log' }) : undefined
    try {
      // Every other command talks to the person at the terminal as wrangler
      // itself would: `secret put` reads the secret from stdin, and with none
      // it uploads an empty one and says "Success".
      let child = spawnCommand(cmd, {
        args: [...args, ...argv],
        cwd: dir,
        stdin: capture ? 'null' : 'inherit',
        ...(log
          ? {
            env: {
              WRANGLER_LOG_PATH: log,
              WRANGLER_WRITE_LOGS: 'true',
              WRANGLER_LOG_SANITIZE: 'true',
            },
            stdout: 'piped' as const,
            stderr: 'piped' as const,
          }
          : {}),
      }).spawn()
      children.add(child)
      try {
        let completed = await Promise.allSettled([
          child.status,
          capture ? forwarded(child.stdout, system.stdout) : '',
          capture ? forwarded(child.stderr, system.stderr) : '',
        ])
        for (let result of completed) {
          if (result.status == 'rejected') throw result.reason
        }
        let [status, stdout, stderr] = completed.map((result) =>
          (result as PromiseFulfilledResult<unknown>).value
        ) as [system.CommandStatus, string, string]
        return {
          code: status.code,
          output: `${stdout}\n${stderr}`,
          log: log ? logTail(log) : '',
        }
      } finally {
        children.delete(child)
      }
    } finally {
      if (log) io.removeSync(log)
    }
  }
  let run = (argv: string[], unpinned = false): Promise<number> =>
    runStep(argv, (argv) => spawned(argv, unpinned), {
      signal: stopped.signal,
      allowed: still,
    })
  // The kernel's deploy goes live in a step of its own, the guard's look
  // right before it (`staged`), in the update mode its graph and probe chose.
  let dashboard: { version: string; warmed: Promise<boolean> } | undefined
  let at = environment(argv)
  let deploy = async (argv: string[]) => {
    let override = deploying(argv) ? await mode : []
    let args = override.length
      ? [...without(UPDATE_MODE, argv), ...override]
      : argv
    return door && command(args) == 'deploy'
      ? stagedDeploy(
        args,
        (args) =>
          retried(args, () => spawned(args), {
            signal: stopped.signal,
            attempts: DEPLOY_ATTEMPTS,
          }),
        run,
        door.declined,
        console.log,
        (version) => {
          dashboard = { version, warmed: warmDashboard(at, version) }
        },
        DASHBOARD_WARM[at] && {
          current: () =>
            cloudflare.deployments('wrangler.toml', envs(args)).then(
              sole,
              () => undefined,
            ),
          warm: (version) =>
            warmDashboard(at, version, fetch, console.log, true),
        },
      )
      : run(args)
  }
  let made = preparing()
  let readied = made.dependencies.then(() => {
    // Choose after pnpm has installed: a cold checkout has this pin now too.
  })
  let serving = early(readied.then(() => servingObjects(argv)))
  let owners = early(serving.then((serving) => serving.owners))
  // The probe's answer and the fixes Git marks go to every Worker that owns
  // objects: the kernel, and each object host.
  let mode = early(
    guarded ? owners.then(() => updateMode(argv)) : Promise.resolve([]),
  )
  let fixesSince = (serving?: string) =>
    pendingFixes((...args) => git(dir, ...args), serving)
  let urgent = async (served: Served, graph?: string) =>
    (await mode).length
      ? 'production is failing'
      : await urgency(served, graph, fixesSince)
  let inspected = inspect()
  let uploads = new Map(
    siblings(argv).map((args) => {
      let start = Promise.withResolvers<boolean>()
      // yak-front's assets are the sandbox CLI (front/wrangler.toml), which
      // its bundle and digest read. Prepare every sibling now; only its turn
      // in runWrangler releases the upload, with the gateway after the kernel.
      let work = preflight(
        () => args.at(-1) == SITE ? made.all : Promise.all([readied, made.cli]),
        async () => await start.promise && await inspected,
        async () =>
          prepareSibling(
            args,
            wrangler,
            dir,
            undefined,
            cloudflare,
            await owners,
          ),
        async (prepared) => uploadSibling(await prepared, run, wrangler),
        () => made.all,
      )
      return [args[args.indexOf('-c') + 1], {
        start: start.resolve,
        work,
      }] as const
    }),
  )
  // The kernel's modules read tracked source and the client, whose byte name
  // they carry (assets.ts `planned`); the catalog and the other generated assets
  // are what its upload carries, which waits for them.
  let kernel = preflight(
    () => Promise.all([readied, made.client]),
    () => inspected,
    async () => {
      let current = await owners
      let named = argv.some((a) => /^(-c|--config)(=|$)/.test(a))
        ? Promise.resolve(undefined)
        : executor(argv)
      // The Store and Builder hosts bundle beside the kernel: each bundle is
      // a process of its own, and in turn they added half a minute to a deploy.
      let hosts = Promise.allSettled(hostsOf(argv, current).map(hostModules))
      let [built, served, made] = await Promise.allSettled([
        bundled(
          argv,
          (output, meta) =>
            timed(
              'Kernel modules',
              () =>
                generated('Kernel modules', [
                  join(dir, 'bundle.ts'),
                  output,
                  meta,
                  'index.ts',
                  ...Object.keys(current),
                ]),
            ),
          dir,
          current,
        ),
        named,
        hosts.then((lanes) => {
          let outputs = lanes.flatMap((lane) =>
            lane.status == 'fulfilled' ? [lane.value] : []
          )
          let failed = lanes.find((lane) => lane.status == 'rejected')
          if (!failed) return outputs
          for (let { output } of outputs) {
            io.removeSync(output, { recursive: true })
          }
          throw failed.reason
        }),
      ])
      let hosted = made.status == 'fulfilled' ? made.value : []
      let dropHosts = () => {
        for (let { output } of hosted) {
          io.removeSync(output, { recursive: true })
        }
      }
      if (built.status == 'rejected') {
        dropHosts()
        throw built.reason
      }
      let bundle = built.value
      try {
        if (made.status == 'rejected') throw made.reason
        if (served.status == 'rejected') throw served.reason
        let bound = modelBound(bundle.args, served.value)
        let composed = fronted(bound.args)
        return {
          args: composed.args,
          output: bundle.output,
          executor: served.value,
          owners: current,
          bound: (await serving).bound,
          hosts: hosted,
          graph: bundle.meta && !current.Store && !argv.includes('--dry-run')
            ? await graphDigest(dir, bundle.meta)
            : undefined,
          remove: () => {
            composed.remove()
            bound.remove()
            bundle.remove()
            dropHosts()
          },
        }
      } catch (error) {
        bundle.remove()
        dropHosts()
        throw error
      }
    },
    (bundle) =>
      runWrangler(
        argv,
        (args, unpinned) => {
          if (!unpinned) return deploy(args)
          let upload = uploads.get(args[args.indexOf('-c') + 1])!
          upload.start(true)
          return upload.work
        },
        async () => {
          let built = await bundle
          // The hosts go live before the kernel that hands them its objects;
          // they deploy together, while the kernel's step is chosen and its
          // browser modules are archived.
          let [args, ...codes] = await settled<string[] | number>([
            kernelStep(
              argv,
              built,
              cloudflare,
              dir,
              fixesSince,
            ).then(async (args) => {
              if (
                built.output && command(args) == 'deploy' &&
                !args.includes('--dry-run')
              ) {
                await timed(
                  'Browser module archive',
                  () => archiveScripts(args),
                )
              }
              return args
            }),
            ...built.hosts.map((host) =>
              uploadObjectHost(
                host,
                argv,
                built.owners,
                built.bound,
                built.executor,
                run,
                urgent,
              )
            ),
          ])
          built.hosts.forEach(({ kind }, i) => {
            if (codes[i]) {
              throw new Error(`${kind} deploy failed with code ${codes[i]}`)
            }
          })
          return args as string[]
        },
      ),
    () => made.all,
  )
  // A refusal or failure can leave uploads unstarted. Drain their preparations
  // too before leaving the door.
  let finished = kernel.finally(() => {
    for (let upload of uploads.values()) upload.start(false)
  })
  let completed = await Promise.allSettled([
    finished,
    ...[...uploads.values()].map((upload) => upload.work),
  ])
  for (let result of completed) {
    if (result.status == 'rejected') throw result.reason
  }
  let code = (completed[0] as PromiseFulfilledResult<number>).value
  // The first probe runs beside the trigger and front refresh. If it missed
  // the promoted version, the refreshed binding gives it a second chance.
  if (!code && dashboard && !door?.declined() && !await dashboard.warmed) {
    await warmDashboard(at, dashboard.version)
  }
  system.exit(code)
}
