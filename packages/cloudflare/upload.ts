// What an upload is made of, as one digest: a Worker whose serving version was
// made from the same inputs is not uploaded again.
import * as io from '@yaks/file/io'
import { once } from '@yaks/fp'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { dirname, join, relative } from 'node:path'
import { parse } from 'smol-toml'
import { messageOf, type Reads, sole, type Version } from './deployed.ts'
import { WRANGLER_VERSION } from './wrangler.ts'

/** Every file under `at` that `keep` admits, by its path from `at`. */
export let contents = (
  at: string,
  keep: (path: string) => boolean = () => true,
  out: Record<string, Uint8Array> = {},
  from: string = at,
): Record<string, Uint8Array> => {
  for (let entry of io.readDirSync(at)) {
    let file = join(at, entry.name)
    if (entry.isDirectory) contents(file, keep, out, from)
    else if (entry.isFile && keep(relative(from, file))) {
      out[relative(from, file)] = io.readFileSync(file)
    }
  }
  return out
}

/** A bundle as its upload carries it: the modules, not their
 * source maps or esbuild's account of its inputs. */
export let shipped = (path: string): boolean =>
  !path.endsWith('.map') && !path.startsWith('metafile.json')

type Assets = { assets?: { directory?: string } }

/** The static files a config uploads beside its modules, by path from `root`:
 * every file under each `[assets]` directory it names. */
export let served = (
  config: string,
  root: string,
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

/** The container images a config names. */
export type Containers = {
  containers?: { image?: string; image_build_context?: string }[]
}

let dockerRules = (file: string): string[] =>
  io.readTextFileSync(file).split(/\r?\n/)
    .map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))

// The names at the context's root an ignore file leaves out, where it is a
// list of plain names; none where it says anything else.
let dockerLeft = (file: string): Set<string> => {
  let rules = dockerRules(file)
  return new Set(
    rules.every((rule) => /^[a-zA-Z0-9_-]+$/.test(rule)) ? rules : [],
  )
}

// For images with an allowlist of context directories, hashing the Docker
// input need not read unrelated packages. Other ignore patterns conservatively
// fall back to hashing the entire context.
let dockerRoots = (file: string): string[] | undefined => {
  let rules = dockerRules(file)
  if (rules.shift() != '*' || !rules.includes('**/node_modules')) return
  let roots = []
  for (let rule of rules) {
    if (rule == '**/node_modules') continue
    if (!/^![a-zA-Z0-9_-]+$/.test(rule)) return
    roots.push(rule.slice(1))
  }
  return roots
}

/** The files each container's image is built from, by path from `root`. */
export let imageInputs = (
  path: string,
  root: string,
  all: NonNullable<Containers['containers']>,
): Record<string, Uint8Array> => {
  let out: Record<string, Uint8Array> = {}
  let add = (file: string) => {
    out[relative(root, file)] = io.readFileSync(file)
  }
  let walk = (at: string, restricted: boolean, left = new Set<string>()) => {
    for (let entry of io.readDirSync(at)) {
      if (left.has(entry.name)) continue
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
    let left: Set<string> | undefined
    try {
      io.statSync(ignore)
      add(ignore)
      roots = dockerRoots(ignore)
      left = dockerLeft(ignore)
    } catch (e) {
      if (!io.isNotFound(e)) throw e
    }
    for (let name of roots ?? ['']) {
      walk(join(at, name), roots != null, left)
    }
  }
  return out
}

/** What the container images a config builds are made of, by path from
 * `root`: each `[[containers]]` Dockerfile and every file of its build
 * context (the Dockerfile's directory unless the config names one). An image
 * named by registry reference adds nothing; the config itself names it. */
export let images = (
  config: string,
  root: string,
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

/** Wrangler's upload inputs, not source timestamps or the last main commit. */
export let uploadDigest = (
  config: string,
  modules: Record<string, Uint8Array>,
): string => {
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
): string =>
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

let INPUTS = /(?:\ninputs:[a-f0-9]{64}$|^inputs:[A-Za-z0-9_-]{43}(?:\n|$))/

// All 256 bits fit in Cloudflare's 50-character deployment summary. Keep the
// full commit on the next line of the version's annotation.
export let siblingMessage = (digest: string, commit = ''): string =>
  `inputs:${Buffer.from(digest, 'hex').toString('base64url')}` +
  (commit ? `\n${commit}` : '')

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
): Promise<boolean> => {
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

/** What serves `config`: its single live deployment, and that version's
 * annotation, read once and only when asked. */
export let servingOf = (
  read: Reads,
  config: string,
  deployments: unknown,
  env: string[] = [],
): {
  version: string | undefined
  annotation: () => Promise<Version | null>
} => {
  let live = sole(deployments)
  let version = live?.versions[0]?.version_id
  let annotation = once(async () => {
    if (!version) return null
    let detail = await read.version(config, version, env).catch(() => null)
    return detail?.id == version ? detail : null
  })
  return { version, annotation }
}
