// One Wrangler step of a deploy: its arguments, its retries, and how a deploy
// becomes the steps that upload a version, put it live and apply its triggers.
import { command as spawnCommand } from '@yaks/process/command'
import { sleep } from '@yaks/fp'
import { stripVTControlCharacters } from 'node:util'
import { handlerless } from './consumers.ts'
import { vars } from './deployed.ts'
import type { Door, Probe } from './door.ts'
import {
  command,
  DEPLOY_ATTEMPTS,
  retried,
  type StepResult,
} from './wrangler.ts'

/// bare(['deploy', '--env', 'staging']) -> true
/// bare(['deploy', '-c', 'other.toml']) -> false
/// bare(['tail']) -> false
/** Whether these arguments deploy the door's own Worker, naming no config. */
export let bare = (args: string[]): boolean =>
  command(args) == 'deploy' &&
  !args.some((a) => /^(-c|--config)(=|$)/.test(a))

// Wrangler accepts --env on either side of the command. Both forms need
// the same commit annotation, so production and staging identify one build.
export let deploying = (args: string[]): boolean =>
  command(args) == 'deploy' ||
  (command(args) == 'versions' && args.includes('deploy'))

// A staged deploy's last step (`staged` triggers) applies its crons, queue
// consumers and routes after its version went live: it rides out an outage
// or a throttled API as the steps before it do.
export let applying = (args: string[]): boolean =>
  command(args) == 'triggers' && args.includes('deploy')

/// without('--containers-rollout', ['deploy', '--containers-rollout', 'none', '-c', 'b.toml']) -> ['deploy', '-c', 'b.toml']
/// without('--containers-rollout', ['deploy', '--containers-rollout=none']) -> ['deploy']
/** Arguments without `flag` and its value, in either form. */
export let without = (flag: string, args: string[]): string[] =>
  args.filter((a, i) =>
    a != flag && !a.startsWith(`${flag}=`) && args[i - 1] != flag
  )

/** Wrangler's flag for how Durable Objects take a deployment's code. Only the
 * steps that go live (`deploy`, `versions deploy`) take it. */
export let UPDATE_MODE = '--durable-objects-code-update-mode'

/** The flags named, with their values, as the arguments give them. */
export let kept = (args: string[], ...flags: string[]): string[] =>
  args.flatMap((a, i) =>
    flags.includes(a)
      ? [a, args[i + 1]]
      : flags.some((f) => a.startsWith(`${f}=`))
      ? [a]
      : []
  )

/** Run one Wrangler step, keeping its arguments and exit code. The command
 * boundary supplies diagnostics; the timer and signal belong to the caller.
 * Deploys and a deploy's triggers get {@link DEPLOY_ATTEMPTS}; permanent
 * failures and other commands get one.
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
  }, {
    wait,
    signal,
    attempts: deploying(args) || applying(args) ? DEPLOY_ATTEMPTS : 1,
  })
  return code
}

// Wrangler's account of what its `versions upload` made.
let UPLOADED = /Worker Version ID: ([0-9a-f]{8}-[0-9a-f-]{27})/

/// tooSoon('This Worker has a pending Durable Object migration') -> true
/// tooSoon("Cannot create binding for class 'A' that is not exported by script 'b'. [code: 10061]") -> true
/// tooSoon('Queue handler is missing. [code: 11001]') -> true
/// tooSoon('Uncaught Error: Disallowed operation called within global scope. [code: 10021]') -> false
/** Whether an upload was refused only for coming before its turn: it has a
 * migration or is a new Worker, which only `wrangler deploy` makes live, or it
 * binds a Worker (10143) or an object class (10061) that goes live before it
 * in the same deploy. One that dropped a queue its serving version still
 * consumes ({@link handlerless}) waits too: detaching the queue changes what
 * serves. */
export let tooSoon = (output: string): boolean =>
  handlerless(output) ||
  /pending Durable Object migration|a Worker that does not yet exist|\[code: (10143|10061)\]/
    .test(stripVTControlCharacters(output))

/// staged(['deploy', '--message', 'm', '-c', 'b.toml']).upload -> ['versions', 'upload', '--message', 'm', '-c', 'b.toml']
/// staged(['--env', 's', 'deploy', '-c', 'b.toml', '--message', 'm']).promote('v1') -> ['versions', 'deploy', 'v1@100%', '--yes', '--env', 's', '-c', 'b.toml', '--message', 'm']
/// staged(['deploy', '--config=b.toml', '--message', 'm', '-e', 's']).triggers -> ['triggers', 'deploy', '--config=b.toml', '-e', 's']
/// staged(['deploy', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']).upload -> ['versions', 'upload', '-c', 'b.toml']
/// staged(['deploy', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']).promote('v1') -> ['versions', 'deploy', 'v1@100%', '--yes', '-c', 'b.toml', '--durable-objects-code-update-mode', 'immediate']
/** A `wrangler deploy` as the three steps it makes: upload a version that
 * serves nothing, put that version live (`versions deploy`, which also syncs
 * the settings versions don't carry, and takes the update mode), then apply
 * its triggers (crons, queue consumers, routes). */
export let staged = (
  args: string[],
): {
  upload: string[]
  promote: (version: string) => string[]
  triggers: string[]
} => {
  let at = args.indexOf(command(args)!)
  return {
    upload: without(
      '--containers-rollout',
      without(UPDATE_MODE, [
        ...args.slice(0, at),
        'versions',
        'upload',
        ...args.slice(at + 1),
      ]),
    ),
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

/** Deploys a Worker through its {@link staged} steps. `upload` runs a
 * Wrangler step and answers its output; `run` runs one the guard looks at
 * first when it puts a version live; `declined` says whether the guard
 * refused, and then the triggers stay as the live version left them.
 *
 * `ready` is asked between the upload and going live: it answers when this
 * Worker's turn comes, or false when it must not go live, because another
 * Worker of the same deploy was refused. A Worker with containers (`whole`) is
 * uploaded only to learn whether Cloudflare takes it, then deploys in one step
 * at its turn, since only `wrangler deploy` rolls out an image. So does one
 * whose upload came too {@link tooSoon}. A serving version deployed again
 * (./siblings `mainStep`) uploads nothing, but still applies its triggers: the
 * build that made it may have failed at them after it went live. */
export let stagedDeploy = async (
  args: string[],
  upload: (args: string[]) => Promise<StepResult>,
  run: (args: string[]) => Promise<number>,
  {
    declined,
    ready = () => Promise.resolve(true),
    whole = false,
    note = console.log,
    wentLive,
  }: {
    declined: () => boolean
    ready?: () => Promise<boolean>
    whole?: boolean
    note?: (line: string) => void
    wentLive?: (version: string) => void
  },
): Promise<number> => {
  let steps = staged(args)
  let again = command(args) == 'versions'
  let version: string | undefined
  if (!again) {
    let { code, output } = await upload(steps.upload)
    if (code && !tooSoon(output)) return code
    if (code) {
      note('this upload has to wait for its turn; deploying in one step then')
      whole = true
    } else version = UPLOADED.exec(output)?.[1]
    if (!whole && !version) {
      note('wrangler versions upload named no version; nothing went live')
      return 1
    }
  }
  if (!await ready()) {
    note('not going live: another Worker of this deploy failed')
    return 0
  }
  if (whole) return await run(args)
  let promoted = await run(again ? args : steps.promote(version!))
  if (promoted || declined()) return promoted
  if (version) wentLive?.(version)
  return await run(steps.triggers)
}

// Durable Objects take new code as wrangler.toml says, often deferred while
// an object is busy. An object that fails every request is busy too: on
// 2026-11-23 yaks.app's Stores kept failing for 17 minutes after their fix
// went live, until the same version was deployed again with immediate updates
// (T-2903, T-2954). So a deploy probes production beside its preparation, and
// when production does not answer, the version goes live with immediate
// updates. A bug fix alone does not: the update cuts every live object's calls
// in flight.

/** How long the probe waits for an answer. It runs beside a minute of
 * preparation, so waiting costs the deploy nothing. */
export let PROBE_WAIT = 10_000

/** Check the state this deploy intends for its environment. Wrangler does not
 * inherit top-level vars into a named environment. */
export let postDeployProbe = (
  { probes, held }: Pick<Door, 'probes' | 'held'>,
  config: string,
  env?: string,
): Probe | string | undefined => {
  let at = env ?? 'production'
  return held && vars(config, env)[held.variable] === held.value
    ? held.probes[at] ?? probes[at]
    : probes[at]
}

/** Why the probe failed, or null when the Worker answers as expected. A plain
 * liveness URL accepts any response below 500. */
export let failing = async (
  probe: Probe | string,
  get: typeof fetch = fetch,
  wait: number = PROBE_WAIT,
): Promise<string | null> => {
  let { url, method, expect } = typeof probe == 'string'
    ? { url: probe }
    : probe
  try {
    let res = await get(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(wait),
      ...(method ? { method } : {}),
    })
    if (res.status === expect?.status && expect.body !== undefined) {
      return await res.text() === expect.body
        ? null
        : `${url}: ${res.status} with an unexpected response body`
    }
    await res.body?.cancel()
    return expect
      ? res.status === expect.status
        ? null
        : `${url}: ${res.status}, expected ${expect.status}`
      : res.status >= 500
      ? `${url}: ${res.status}`
      : null
  } catch (e) {
    return `${url}: ${
      e instanceof Error && e.name == 'TimeoutError'
        ? `no answer in ${wait / 1000} s`
        : e instanceof Error
        ? e.message
        : String(e)
    }`
  }
}

/** Why the probe still fails after a version went live, or null once it
 * answers. Asked `tries` times: a version just put live starts cold. */
export let stillFailing = async (
  probe: Probe | string,
  { get = fetch, wait = sleep, tries = 3 }: {
    get?: typeof fetch
    wait?: (ms: number) => Promise<unknown>
    tries?: number
  } = {},
): Promise<string | null> => {
  for (let left = tries;; left--) {
    let why = await failing(probe, get)
    if (!why || left <= 1) return why
    await wait(2_000)
  }
}

/** The update-mode arguments for a deploy whose Worker answers at `url`:
 * immediate when the probe finds it failing, none (wrangler.toml's deferred)
 * otherwise. */
export let updateMode = async (
  url: string | undefined,
  get: typeof fetch = fetch,
  note: (line: string) => void = console.log,
  wait: number = PROBE_WAIT,
): Promise<string[]> => {
  if (!url) return []
  let why = await failing(url, get, wait)
  note(
    why
      ? `The deploy probe failed (${why}); Durable Objects take this deploy immediately`
      : `${url} answers`,
  )
  return why ? [UPDATE_MODE, 'immediate'] : []
}

// Forward bytes immediately, retaining only the diagnostic tail. Parallel
// siblings write directly rather than locking a shared stdout stream writer.
export let forwarded = async (
  from: ReadableStream<Uint8Array>,
  to: { write: (bytes: Uint8Array) => Promise<number> },
): Promise<string> => {
  let decoder = new TextDecoder(), tail = ''
  for await (let bytes of from) {
    tail = (tail + decoder.decode(bytes, { stream: true })).slice(-65536)
    for (let at = 0; at < bytes.length;) {
      at += await to.write(bytes.subarray(at))
    }
  }
  return tail + decoder.decode()
}

// Every process under `pid`, children before parents. Through pgrep(1):
// reading /proc is something Deno grants only to --allow-all.
export let descendants = (pid: number): number[] => {
  let out = spawnCommand('pgrep', { args: ['-P', String(pid)] })
    .outputSync()
  let kids = new TextDecoder().decode(out.stdout).split('\n').filter(Boolean)
    .map(Number)
  return kids.flatMap((kid) => [...descendants(kid), kid])
}
