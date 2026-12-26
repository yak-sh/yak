// Container images named by their source: one is built and pushed only when the
// account's registry has none under its name.
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { sleep } from '@yaks/fp'
import { call, CallFailed } from '@yaks/outside'
import { resent } from './api.ts'
import { DEPLOY_ATTEMPTS, failure, retried } from './wrangler.ts'

export let REGISTRY: string = 'registry.cloudflare.com'

/** A finished command: whether it succeeded, its stdout, and its stderr,
 * which is also passed through to this process's own as it comes. */
export type Run = (cmd: string[], input?: string) => Promise<
  { ok: boolean; out: string; err?: string }
>

let text = async (from: ReadableStream<Uint8Array>, echo = false) => {
  let decoder = new TextDecoder(), all = ''
  for await (let bytes of from) {
    if (echo) {
      for (let at = 0; at < bytes.length;) {
        at += await system.stderr.write(bytes.subarray(at))
      }
    }
    all += decoder.decode(bytes, { stream: true })
  }
  return all + decoder.decode()
}

let run: Run = async ([cmd, ...args], input) => {
  let child = spawnCommand(cmd, {
    args,
    stdin: input == null ? 'null' : 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  if (input != null) {
    let w = child.stdin.getWriter()
    await w.write(new TextEncoder().encode(input))
    await w.close()
  }
  let [status, out, err] = await Promise.all([
    child.status,
    text(child.stdout),
    text(child.stderr, true),
  ])
  return { ok: status.success, out, err }
}

/** Whether the registry holds `ref`, asked over its own HTTP API rather than
 * `docker manifest`, whose answer for "missing" and "could not ask" is the
 * same exit code: a base taken for missing would be built and pushed again on
 * every deploy, which is the cost this file exists to remove. */
let held = async (ref: string, password: string) => {
  let [, account, name] = ref.split('/')
  let [repo, tag] = name.split(':')
  let r = await resent(
    `https://${REGISTRY}/v2/${account}/${repo}/manifests/${tag}`,
    {
      method: 'HEAD',
      headers: {
        Authorization: 'Basic ' + btoa(`v1:${password}`),
        Accept: [
          'application/vnd.oci.image.index.v1+json',
          'application/vnd.oci.image.manifest.v1+json',
          'application/vnd.docker.distribution.manifest.v2+json',
          'application/vnd.docker.distribution.manifest.list.v2+json',
        ].join(', '),
      },
    },
    { operation: 'container manifest' },
  )
  if (r.status == 404) return false
  if (r.ok) return true
  throw new Error(`${REGISTRY} answered ${r.status} for ${ref}`)
}

/** The build wrangler runs for an image, so the base is built the same way.
 * On Workers Builds a build container resolves no host without the host's
 * network, which wrangler adds when the build environment says so. */
let BUILD = [
  ...['docker', 'build', '--load', '--platform', 'linux/amd64'],
  '--provenance=false',
]

/** A known push failure, without the upload URL or arbitrary command output. */
let why = (err = ''): string => {
  let reason = err.match(
    /\b(?:timeout awaiting response headers|connection reset by peer|unexpected EOF)\b/g,
  )?.at(-1)
  return reason ? `: ${reason}` : ''
}

class PushFailed extends Error {}

let must = async (go: Run, cmd: string[], input?: string) => {
  let r = await go(cmd, input)
  if (!r.ok) throw new Error(`${cmd.slice(0, 3).join(' ')} failed`)
  return r.out
}

/** The registry's push and pull credentials, asked of Wrangler through a
 * passing outage of Cloudflare's API as long as a deploy waits out one. */
let registry = async (
  go: Run,
  wrangler: string[],
  wait: typeof sleep,
) => {
  let args = [
    ...['containers', 'registries', 'credentials', REGISTRY],
    ...['--pull', '--push', '--expiration-minutes', '60', '--json'],
  ]
  let r = await retried(args, async () => {
    let { ok, out, err = '' } = await go([...wrangler, ...args])
    return { code: ok ? 0 : 1, output: err, out }
  }, { wait, attempts: DEPLOY_ATTEMPTS })
  if (r.code) throw failure(args, r)
  return JSON.parse(r.out) as {
    username: string
    password: string
    account_id: string
  }
}

/** Ensure one source-addressed image exists, independently of Worker uploads.
 * `pull` also authenticates Docker for a later build that reads this image.
 * `base` names the image of the Dockerfile's `base` stage, kept in the same
 * repository: held, it stands in for the stage, so the large layers under a
 * change of code are neither built nor pushed again. */
export let imaged = async (
  {
    wrangler,
    context,
    dockerfile,
    ref,
    name,
    base,
    dry = false,
    pull = false,
    go = run,
    has = held,
    wait = sleep,
  }: {
    wrangler: string[]
    context: string
    dockerfile?: string
    ref?: string
    name?: string
    base?: string
    dry?: boolean
    pull?: boolean
    go?: Run
    has?: (ref: string, password: string) => Promise<boolean>
    wait?: typeof sleep
  },
): Promise<string> => {
  let { username, password, account_id } = await registry(go, wrangler, wait)
  let from = ref ?? `${REGISTRY}/${account_id}/${name}`
  if (!from.startsWith(`${REGISTRY}/${account_id}/`)) {
    throw new Error(`${from} is not in this account's registry`)
  }
  let login = () =>
    must(
      go,
      ['docker', 'login', '--password-stdin', '--username', username, REGISTRY],
      password,
    )
  // A held sibling image needs no Docker operation. The sandbox base also
  // authenticates its later pull, overlapping login with the registry read
  // and settling both even when either fails.
  let [logged, checked] = await Promise.allSettled([
    pull ? login() : Promise.resolve(),
    has(from, password),
  ])
  if (logged.status == 'rejected') throw logged.reason
  if (checked.status == 'rejected') throw checked.reason
  if (checked.value) return from
  if (!pull) await login()
  let build = (tag: string, ...rest: string[]) =>
    must(go, [
      ...BUILD,
      '-t',
      tag,
      ...dockerfile ? ['-f', dockerfile] : [],
      ...system.env.get('WRANGLER_CI_OVERRIDE_NETWORK_MODE_HOST')
        ? ['--network', 'host']
        : [],
      ...rest,
      context,
    ])
  // The push is what timed out; a second or third try resumes it, since the
  // layers that made it already exist.
  let push = (tag: string) =>
    call({
      service: 'cloudflare',
      name: 'container push',
      // The image is named by its source, so a second push is the same one.
      replay: { kind: 'idempotent' },
      attempts: 3,
      transient: () => true,
    }, async () => {
      let { ok, err } = await go(['docker', 'push', tag])
      if (!ok) throw new PushFailed(why(err))
    }).catch((e) => {
      if (!(e instanceof CallFailed)) throw e
      let reason = e.raw instanceof PushFailed ? e.raw.message : ''
      throw new Error(`docker push ${tag} failed three times${reason}`)
    })
  let under = base && `${REGISTRY}/${account_id}/${base}`
  let stands = !!under && await has(under, password)
  // Built here, the stage is in the builder's cache for the image over it.
  if (under && !stands) {
    await build(under, '--target', 'base')
    if (!dry) await push(under)
  }
  await build(
    from,
    ...stands ? ['--build-context', `base=docker-image://${under}`] : [],
  )
  if (!dry) await push(from)
  return from
}
