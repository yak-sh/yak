// The files are staged when a release arrives here. Config and account
// capabilities are checked before any upload, so a refused resource never
// publishes a worker with only half of its requested bindings.
import { line } from '@yaks/query'
import { scriptOf, storeName } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { answering, carried, drop, NEEDS_TOKEN, upload } from './dispatch.ts'
import { WORKER } from '@yaks/platform/files'
import { type Env, hasAppAccount } from './env.ts'
import {
  bindingLines,
  bindings,
  discard,
  provision,
  retained,
} from './bindings.ts'
import {
  type Config,
  idReport,
  parse,
  type Parsed,
} from '@yaks/platform/app-worker-config'
import type { Compiled } from './esbuild.ts'
import { meta } from './speaks.ts'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import { moved } from '@yaks/durable-object/resets'
import { connectedEnv } from './connections.ts'
import { scriptName } from './dispatch.ts'
import { barred } from '@yaks/tunnel/hosted'
import { type Pending, retirementRequested } from './durable-retirement.ts'
import type { Clock } from './timing.ts'

type Deployment = {
  worker: string
  ready: boolean
  lines: string[]
  retirement?: Pending | null
}

type Read = (path: string) => Promise<Uint8Array<ArrayBuffer> | null>

export let configured = async (read: Read) => {
  let [jsonc, json] = await Promise.all([
    read('wrangler.jsonc'),
    read('wrangler.json'),
  ])
  let bytes = jsonc ?? json
  let parsed = parse(bytes ? new TextDecoder().decode(bytes) : '{}')
  if (jsonc && json) {
    parsed.report.push(
      'ignored wrangler.json: wrangler.jsonc takes precedence',
    )
  }
  return parsed
}

// Why a `vpc_services` door cannot reach the machine the app's space has a
// tunnel to (@yaks/tunnel/hosted `barred`), or null when it can; tunnel.ts
// `reach` asks again on every request.
let unreached = (space: Space, app: App, config: Config) => {
  let why = config.vpc_services?.length ? barred(space, app) : null
  return why && `refused vpc_services: ${why.message}`
}

/**
 * The app's worker, deployed: `parsed` is its wrangler config as
 * {@link configured} read it, and `compiled` the worker the release's compile
 * step made of a source that needed one (esbuild.ts), uploaded in place of
 * the source's own modules.
 */
export let deployWorker = async (
  env: Env,
  space: Space,
  app: App,
  read: Read,
  parsed: Parsed,
  compiled?: Compiled['worker'],
  clock?: Clock,
  /** The app's bindings, when the caller asked for them ahead. */
  asked: ReturnType<typeof bindings> = bindings(env, app),
): Promise<Deployment> => {
  let store = storeName(space, app)
  let target = scriptOf(space, app)
  let { config, report } = parsed
  let refused = [...parsed.refused]
  let why = unreached(space, app, config)
  if (why) refused.push(why)
  let main = compiled?.source ?? config.main ?? WORKER
  let worker = ''
  // A read or upload that failed is a refusal the caller can act on, except
  // where the runtime moved the object this runs in (@yaks/durable-object
  // `moved`): that work is its owner's to run again on the live instance (a
  // door resends, a wake fires again, wake.ts `resumed`), and a refusal made
  // of it would end the deploy as though the worker were at fault (bug
  // 1d9fbf05: a remake's connections read met a deploy's reset).
  let failed = (error: unknown, request: string, message: string) => {
    if (error instanceof CallError || moved(error)) throw error
    caught(error, { request, space: space.slug, app: app.slug })
    return { worker, ready: false, lines: [...report, message] }
  }
  // The app's bindings and whether it has a server source, read together.
  let input = await Promise.all([
    asked,
    compiled != null || read(main).then((bytes) => bytes != null),
  ]).catch((error) =>
    failed(
      error,
      'worker source',
      'We couldn’t read the worker source or its bindings. No upload was attempted.',
    )
  )
  if ('ready' in input) return input
  let [held, has] = input
  let unchanged = 'the files remain staged; the prior worker is unchanged'
  if (!has && config.main) {
    refused.push(
      `refused main: ${main} is not an app file; upload the server source at that path`,
    )
  }
  let ids = idReport(config, held)
  if (refused.length) {
    return {
      worker,
      ready: false,
      lines: [...report, ...ids, ...refused, unchanged, ...bindingLines(held)],
    }
  }
  // A release with no server source has no worker: its script name is its
  // own and nothing was uploaded under it, so serving finds no script and
  // answers from the files. The prior release's script stays for a rollback,
  // and there is nothing to remove (T-124005: removing this release's
  // never-made script was one call to Cloudflare per deploy, up to 4.6 s).
  if (!has) {
    return {
      worker,
      ready: true,
      lines: [...report, ...ids, ...refused, ...retained(held, {})],
    }
  }
  if (!hasAppAccount(env)) {
    return {
      worker,
      ready: false,
      lines: [...report, ...ids, NEEDS_TOKEN, ...bindingLines(held)],
    }
  }
  let bound
  // What its code reads as env.NAME rides in the upload: the release's script
  // is new, so it is born bound to the app's connections, and nothing asks
  // Cloudflare about a script it may not list yet (bug 3130eb30). Those, its
  // modules and its resources are read together, each its own round trip.
  let reading = Promise.all([
    connectedEnv(env, app),
    compiled?.modules ?? carried(read, config.main),
  ]).catch((error) =>
    failed(
      error,
      'worker inputs',
      'We couldn’t load the worker’s connections or modules. No upload was attempted.',
    )
  )
  reading.catch(() => {})
  try {
    bound = await provision(env, app, store, config, held)
  } catch (e) {
    if (!(await meta(env).query(line`.entity.eid=${app.eid}&.app`)).length) {
      throw e
    }
    caught(e, { request: 'deploy worker', app: app.slug })
    held = await bindings(env, app)
    let why = e instanceof Error ? e.message : String(e)
    return {
      worker,
      ready: false,
      lines: [
        ...report,
        ...idReport(config, held),
        `refused: ${why}`,
        unchanged,
        ...bindingLines(held),
      ],
    }
  }
  // Cloudflare's id for what was uploaded, or its script name where the API
  // answered none: never empty once something is up, since an empty worker
  // is a release that built none, and its pages ask for no worker at all
  // (dispatch.ts `called`).
  let prepared = await reading
  if ('ready' in prepared) return prepared
  let [secrets, modules] = prepared
  let settings = compiled ? { ...config, main: compiled.main } : config
  let owner = scriptName(store)
  // A release's binding points at the app's stable script. Publish its
  // classes there first, even when only their code changed. Only that
  // script owns migration history, storage and retirement requests.
  let separate = target != store &&
    (config.durable_objects?.bindings.length || config.migrations?.length)
  let updated = false
  let send = async () => {
    let classes = separate
      ? await upload(env, store, modules, settings, bound, undefined, secrets)
      : undefined
    updated = !!classes
    let release = await upload(
      env,
      target,
      modules,
      settings,
      bound,
      target == store ? undefined : owner,
      secrets,
    )
    return { release, classes: classes ?? release }
  }
  let uploaded = await (clock ? clock.time('worker_upload', send) : send())
    .catch((error) => {
      let kept = 'Shared storage code was updated.'
      if (updated && error instanceof CallError) {
        throw new CallError(
          error.code,
          kept + ' ' + error.summary,
          error.detail,
        )
      }
      return failed(
        error,
        'worker upload',
        updated
          ? kept + ' The worker host didn’t confirm the release upload.'
          : separate
          ? 'The worker host didn’t confirm the update to shared storage code. Check the storage classes before retrying.'
          : 'The worker host didn’t confirm the upload.',
      )
    })
  if ('ready' in uploaded) return uploaded
  let { release, classes } = uploaded
  worker = release.worker || scriptName(target)
  // The release goes live once its script answers, so no visitor meets one the
  // namespace does not run yet.
  let answers = () => answering(env, space, app)
  let [retirement] = await Promise.all([
    retirementRequested(env, app, owner, classes).catch((e) => {
      caught(e, { request: 'retire durable storage', app: app.slug })
      return null
    }),
    clock ? clock.time('worker_start', answers) : answers(),
  ])
  // An upload can finish after permanent deletion's script DELETE. Reconcile
  // that late effect while its ids are still in hand, before recording a release.
  if (!(await meta(env).query(line`.entity.eid=${app.eid}&.app`)).length) {
    await drop(env, target, true)
    if (separate) await drop(env, store, true)
    for (let binding of bound) await discard(env, binding)
    throw refuse(
      'conflict',
      'the app was permanently deleted during its worker upload',
    )
  }
  return {
    worker,
    ready: true,
    retirement,
    lines: [
      ...report,
      ...idReport(config, bound),
      `worker: ${main} answers first; a 404 from it serves the files (main is the server source; default worker.js, else worker.ts; the upload wrapper is platform-owned)`,
      ...bindingLines(bound),
      ...retained(held, config),
    ],
  }
}
