#!/usr/bin/env -S deno run -A
// Each executor release keeps its Worker and Workflow names. A changed bundle
// gets another release, leaving accepted calls on the Worker that accepted them.
import { withoutPins, WRANGLER_VERSION } from '@yaks/cloudflare/wrangler'
import { installed } from '@yaks/cli/dependencies'
import { fileURLToPath } from 'node:url'
import { parse } from 'smol-toml'

export let root = fileURLToPath(new URL('./', import.meta.url)).replace(
  /\/$/,
  '',
)

export let ready = async () => {
  await installed()
}

// The kernel's Workers Builds build publishes this release too, so wrangler
// runs here without that build's pins: with them, a deploy goes up as a
// version of the kernel, `yak`, not of this release.
let [cmd, ...wrangler] = withoutPins()
let execute = (args: string[], piped = false) =>
  new Deno.Command(cmd, {
    args: [...wrangler, ...args],
    cwd: root,
    stdin: piped ? 'null' : 'inherit',
    stdout: piped ? 'piped' : 'inherit',
    stderr: piped ? 'piped' : 'inherit',
  })

let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

// A bundle includes every generated module and the bindings that give it its
// authority. Hashing both keeps a config-only change from replacing a release.
export let fingerprint = async (directory: string): Promise<string> => {
  let files: string[] = []
  let walk = async (at: string) => {
    for await (let entry of Deno.readDir(`${directory}/${at}`)) {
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
    let bytes = await Deno.readFile(`${directory}/${file}`)
    chunks.push(encoder.encode(`${file}\0${bytes.length}\0`), bytes)
  }
  chunks.push(
    encoder.encode(WRANGLER_VERSION),
    await Deno.readFile(`${root}/wrangler.toml`),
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
 * accepted no call and was finished by the next. */
export let reusable = (
  hash: string,
  versions: {
    annotations?: Record<string, string>
    metadata?: { created_on?: string }
  }[],
): boolean => {
  if (!versions.length) return false
  let [newest] = versions.toSorted((a, b) =>
    String(b.metadata?.created_on ?? '').localeCompare(
      String(a.metadata?.created_on ?? ''),
    )
  )
  let published = newest.annotations?.['workers/message']?.match(
    /model-bundle:([a-f\d]{64})/,
  )?.[1]
  if (published === hash) return true
  throw Error(
    'executor release is published; give the changed Worker and Workflow another release name and retain this release for accepted calls',
  )
}

let published = async () => {
  let result = await execute(['versions', 'list', '--json'], true).output()
  if (result.success) return JSON.parse(decode(result.stdout))
  let reason = decode(result.stderr)
  if (/\[code: 10007\]/.test(reason)) return []
  throw Error(`cannot inspect executor release: ${reason}`)
}

/** An immutable release must be activated with the host it needs to run. */
export let activated = (config: { services?: unknown }): void => {
  let services = config.services
  if (
    !Array.isArray(services) ||
    !services.some((service) =>
      service?.binding === 'KERNEL' && service?.service === 'yak' &&
      service?.entrypoint === 'ModelHost'
    )
  ) {
    throw Error(
      'executor deployment needs the KERNEL service binding to yak/ModelHost; complete kernel integration before publishing this immutable release',
    )
  }
}

/** Whether this release's Workflow exists. A first deploy can upload the
 * Worker and then fail to create it: Cloudflare answered wrangler's next read
 * of the new Worker with 10007 (yak-model-v2, Dec 10). */
let workflowed = async (name: string) =>
  (await execute(['workflows', 'describe', name], true).output()).success

// A deploy cut off after its upload is made whole by deploying the same
// bundle again, a few seconds apart.
let ATTEMPTS = 3, PAUSE = 10_000

export let run = async (args: string[]): Promise<number> => {
  await ready()
  if (args[0] !== 'deploy' || args.includes('--dry-run')) {
    return (await execute(args).spawn().status).code
  }
  // Deploy settings belong to this release's config. Passing another config
  // or name would make the frozen-release check inspect a different Worker.
  if (args.length !== 1) {
    throw Error('deploy takes no overrides; edit the release config')
  }
  let config = parse(await Deno.readTextFile(`${root}/wrangler.toml`))
  activated(config)
  let workflow = String(
    (config.workflows as { name?: string }[] | undefined)?.[0]?.name,
  )
  let scratch = await Deno.makeTempDir({ prefix: 'model-bundle-' })
  try {
    let bundled = await execute(['deploy', '--dry-run', '--outdir', scratch])
      .spawn().status
    if (!bundled.success) return bundled.code
    let hash = await fingerprint(scratch)
    // A release without its Workflow has accepted no call, so it is not yet
    // frozen: deploying finishes it, whatever its code.
    if (await workflowed(workflow) && reusable(hash, await published())) {
      console.log('executor release unchanged; retaining its serving version')
      return 0
    }
    let commit = await new Deno.Command('git', {
      args: ['log', '-1', '--format=%H %s'],
      cwd: root,
      stdout: 'piped',
      stderr: 'inherit',
    }).output()
    if (!commit.success) throw Error('cannot identify executor commit')
    let code = 1
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      if (attempt > 1) await new Promise((done) => setTimeout(done, PAUSE))
      code = (await execute([
        'deploy',
        '--message',
        `${decode(commit.stdout).trim()}\nmodel-bundle:${hash}`,
      ]).spawn().status).code
      if (code == 0 && await workflowed(workflow)) return 0
    }
    return code || 1
  } finally {
    await Deno.remove(scratch, { recursive: true })
  }
}

if (import.meta.main) Deno.exit(await run(Deno.args))
