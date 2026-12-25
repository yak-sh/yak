// A Worker released under names it keeps: each release has its own Worker and
// Workflow, and a changed bundle takes another release name, so work accepted
// by one runs to its end on the code that accepted it.
import { command } from '@yaks/process/command'
import * as io from '@yaks/file/io'
import { AttemptFailure, call, CallFailed } from '@yaks/outside'
import { parse } from 'smol-toml'
import { withoutPins, WRANGLER_VERSION, wrangling } from './wrangler.ts'

/** A service the release cannot run without, as wrangler.toml binds it. */
export type Needs = { binding: string; service: string; entrypoint: string }

/** A released Worker: where its wrangler.toml is, the word its versions'
 * messages carry their bundle's hash after, and the service it needs. */
export type Release = { root: string; tag: string; needs: Needs }

// Another Worker's Workers Builds build publishes a release too, so wrangler
// runs here without that build's pins: with them, a deploy goes up as a
// version of that Worker, not of this release.
let without = (root: string) => wrangling(root, withoutPins())
type Execute = ReturnType<typeof wrangling>

let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

// A bundle includes every generated module and the bindings that give it its
// authority. Hashing both keeps a config-only change from replacing a release.
export let fingerprint = async (
  directory: string,
  root: string,
): Promise<string> => {
  let files: string[] = []
  let walk = async (at: string) => {
    for await (let entry of io.readDir(`${directory}/${at}`)) {
      let file = at ? `${at}/${entry.name}` : entry.name
      if (entry.isDirectory) await walk(file)
      // Wrangler's README.md and source maps name the output directory, a
      // new temporary one each bundle; only the modules run.
      else if (entry.isFile && !/(^|\/)README\.md$|\.map$/.test(file)) {
        files.push(file)
      }
    }
  }
  await walk('')
  let chunks: Uint8Array[] = []
  let encoder = new TextEncoder()
  for (let file of files.sort()) {
    let bytes = await io.readFile(`${directory}/${file}`)
    chunks.push(encoder.encode(`${file}\0${bytes.length}\0`), bytes)
  }
  chunks.push(
    encoder.encode(WRANGLER_VERSION),
    await io.readFile(`${root}/wrangler.toml`),
  )
  let bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0))
  let offset = 0
  for (let chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('')
}

/** An existing release can be reused, but its published code stays frozen:
 * the newest version's, since a deploy cut off before its Workflow existed
 * accepted no work and was finished by the next. */
export let reusable = (
  hash: string,
  versions: {
    annotations?: Record<string, string>
    metadata?: { created_on?: string }
  }[],
  tag: string,
): boolean => {
  if (!versions.length) return false
  let [newest] = versions.toSorted((a, b) =>
    String(b.metadata?.created_on ?? '').localeCompare(
      String(a.metadata?.created_on ?? ''),
    )
  )
  let published = newest.annotations?.['workers/message']?.match(
    new RegExp(`${tag}:([a-f\\d]{64})`),
  )?.[1]
  if (published === hash) return true
  throw Error(
    'this release is published; give the changed Worker and Workflow another release name and retain this release for accepted work',
  )
}

let published = async (execute: Execute) => {
  let result = await execute(['versions', 'list', '--json'], true).output()
  if (result.success) return JSON.parse(decode(result.stdout))
  let reason = decode(result.stderr)
  if (/\[code: 10007\]/.test(reason)) return []
  throw Error(`cannot inspect the release: ${reason}`)
}

/** A release is immutable, so it must be published with the service it needs
 * to run already bound. */
export let activated = (
  config: { services?: unknown },
  { binding, service, entrypoint }: Needs,
): void => {
  let services = config.services
  if (
    !Array.isArray(services) ||
    !services.some((bound) =>
      bound?.binding === binding && bound?.service === service &&
      bound?.entrypoint === entrypoint
    )
  ) {
    throw Error(
      `this release needs the ${binding} service binding to ${service}/${entrypoint} before it is published`,
    )
  }
}

/** Whether this release's Workflow exists. A first deploy can upload the
 * Worker and then fail to create it: Cloudflare answered wrangler's next read
 * of the new Worker with 10007 (yak-model-v2, Dec 10). */
let workflowed = async (execute: Execute, name: string) =>
  (await execute(['workflows', 'describe', name], true).output()).success

// A deploy cut off after its upload is made whole by deploying the same
// bundle again, a few seconds apart.
let ATTEMPTS = 3, PAUSE = 10_000

/** Run Wrangler for a released Worker, answering its exit code. A `deploy`
 * publishes a release that has none, and leaves a published one as it is. */
export let release = async (
  { root, tag, needs }: Release,
  args: string[],
): Promise<number> => {
  let execute = without(root)
  if (args[0] !== 'deploy' || args.includes('--dry-run')) {
    return (await execute(args).spawn().status).code
  }
  // Deploy settings belong to this release's config. Passing another config
  // or name would make the frozen-release check inspect a different Worker.
  if (args.length !== 1) {
    throw Error('deploy takes no overrides; edit the release config')
  }
  let config = parse(await io.readTextFile(`${root}/wrangler.toml`))
  activated(config, needs)
  let workflow = String(
    (config.workflows as { name?: string }[] | undefined)?.[0]?.name,
  )
  let scratch = await io.makeTempDir({ prefix: 'release-bundle-' })
  try {
    let bundled = await execute(['deploy', '--dry-run', '--outdir', scratch])
      .spawn().status
    if (!bundled.success) return bundled.code
    let hash = await fingerprint(scratch, root)
    // A release without its Workflow has accepted no work, so it is not yet
    // frozen: deploying finishes it, whatever its code.
    if (
      await workflowed(execute, workflow) &&
      reusable(hash, await published(execute), tag)
    ) {
      console.log('release unchanged; retaining its serving version')
      return 0
    }
    let commit = await command('git', {
      args: ['log', '-1', '--format=%H %s'],
      cwd: root,
      stdout: 'piped',
      stderr: 'inherit',
    }).output()
    if (!commit.success) throw Error('cannot identify the release commit')
    let code = 1
    let message = `${decode(commit.stdout).trim()}\n${tag}:${hash}`
    try {
      await call({
        service: 'cloudflare',
        name: 'release deploy',
        // The bundle is frozen, so deploying it again leaves the same release.
        replay: { kind: 'idempotent' },
        attempts: ATTEMPTS,
        transient: ({ response }) => response != null,
        retryDelay: () => PAUSE,
      }, async () => {
        code = (await execute(['deploy', '--message', message]).spawn().status)
          .code
        if (code || !await workflowed(execute, workflow)) {
          throw new AttemptFailure({ response: code })
        }
      })
      return 0
    } catch (e) {
      if (!(e instanceof CallFailed)) throw e
      if (e.raw instanceof Error) throw e.raw
    }
    return code || 1
  } finally {
    await io.remove(scratch, { recursive: true })
  }
}
