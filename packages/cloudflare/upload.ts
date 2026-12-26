// What an upload is made of, as one digest: a Worker whose serving version was
// made from the same inputs is not uploaded again.
import * as io from '@yaks/file/io'
import { once } from '@yaks/fp'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { dirname, join, matchesGlob, relative } from 'node:path'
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
export type Containers = { containers?: Container[] }

type Container = { image?: string; image_build_context?: string }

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

// A Dockerfile's instructions, each on one line, comments left out.
let instructions = (text: string): string[] =>
  text.split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join('\n')
    .replace(/\\[ \t]*\n/g, ' ').split('\n')
    .map((line) => line.trim()).filter(Boolean)

/** What a Dockerfile's text takes from its build context, as the sources its
 * COPY and ADD lines name, or nothing said (undefined) when a line reads the
 * context in a way this does not follow, so all of it counts. */
export let copied = (text: string): string[] | undefined => {
  let out: string[] = []
  for (let line of instructions(text)) {
    if (
      /^RUN\s/i.test(line) && /--mount=(?!\S*(type=(?!bind)|from=))/.test(line)
    ) {
      return
    }
    let said = line.match(/^(?:COPY|ADD)\s+((?:--\S+\s+)*)(.*)$/i)
    if (!said || /--from=/.test(said[1])) continue
    if (/^\[|\$|<<|"/.test(said[2])) return
    let sources = said[2].split(/\s+/).slice(0, -1)
    out.push(...sources.filter((source) => !/^\w+:\/\//.test(source)))
  }
  return out.map((source) =>
    source.replace(/^(\.?\/)+/, '').replace(/\/$/, '') || '.'
  )
}

/// copied('FROM a\nCOPY --chmod=1 a/*.ts ./b/ \\\n  ./c/') -> ['a/*.ts', 'b']
/// copied('COPY --from=x /y ./\nADD https://h.test/z ./z\nCOPY . .') -> ['.']
/// copied('COPY $FILES ./') -> undefined

/** The Dockerfile's text through its stage named `base`, or undefined without
 * one that a later stage starts from. */
export let baseStage = (text: string): string | undefined => {
  let lines = text.split('\n')
  let from = lines.findIndex((line) => /^FROM\s.*\sAS\s+base\s*$/i.test(line))
  let next = lines.findIndex((line, i) => i > from && /^FROM\s/i.test(line))
  return from < 0 || next < 0 ? undefined : lines.slice(0, next).join('\n')
}

/** An image to build: its Dockerfile and its build context, as paths. */
export type Recipe = { dockerfile: string; context: string }

/** The image the config at `path` builds for a container, or undefined when
 * the container names one in a registry. */
export let recipeOf = (
  path: string,
  { image, image_build_context: context }: Container,
): Recipe | undefined => {
  if (!image) return
  let dockerfile = join(dirname(path), image)
  try {
    if (io.statSync(dockerfile).isDirectory) {
      dockerfile = join(dockerfile, 'Dockerfile')
    }
  } catch {
    return
  }
  return {
    dockerfile,
    context: context ? join(dirname(path), context) : dirname(dockerfile),
  }
}

// The files of the context that `text` copies, and the ignore file.
let contextInputs = (
  { dockerfile, context }: Recipe,
  root: string,
  text: string,
): Record<string, Uint8Array> => {
  let out: Record<string, Uint8Array> = {}
  let add = (file: string) => {
    out[relative(root, file)] = io.readFileSync(file)
  }
  let sources = copied(text)
  let taken = (file: string) => {
    let at = relative(context, file)
    return !sources ||
      sources.some((source) =>
        source == '.' || at == source || at.startsWith(source + '/') ||
        matchesGlob(at, source) || matchesGlob(at, source + '/**')
      )
  }
  let walk = (at: string, restricted: boolean, left = new Set<string>()) => {
    for (let entry of io.readDirSync(at)) {
      if (left.has(entry.name)) continue
      let file = join(at, entry.name)
      if (entry.isDirectory && (!restricted || entry.name != 'node_modules')) {
        walk(file, restricted)
      } else if (entry.isFile && taken(file)) add(file)
    }
  }
  let ignore = dockerfile + '.dockerignore'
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
    walk(join(context, name), roots != null, left)
  }
  return out
}

/** The files each container's image is made of, by path from `root`: its
 * Dockerfile and what that copies. A file of the context the image never holds
 * (a README, a test) is no input, so changing it names no new image. */
export let imageInputs = (
  path: string,
  root: string,
  all: Container[],
): Record<string, Uint8Array> => {
  let out: Record<string, Uint8Array> = {}
  for (let container of all) {
    let recipe = recipeOf(path, container)
    if (!recipe) continue
    let bytes = io.readFileSync(recipe.dockerfile)
    out[relative(root, recipe.dockerfile)] = bytes
    let text = new TextDecoder().decode(bytes)
    Object.assign(out, contextInputs(recipe, root, text))
  }
  return out
}

/** The digest of an image's `base` stage: its text and what it copies, so it
 * changes only when the large layers under the code do. */
export let baseDigest = (recipe: Recipe, root: string): string | undefined => {
  let text = baseStage(io.readTextFileSync(recipe.dockerfile))
  return text == null
    ? undefined
    : uploadDigest(text, contextInputs(recipe, root, text))
}

/** What the container images a config builds are made of, by path from
 * `root`: each `[[containers]]` Dockerfile and every file it copies from its
 * build context (the Dockerfile's directory unless the config names one). An
 * image named by registry reference adds nothing; the config itself names
 * it. */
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
