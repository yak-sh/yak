// Prepare upload policy and the generated entry independently of script I/O.
import {
  type AppAccount,
  details,
  type Module,
  namespace,
  uploadScript,
} from '@yaks/cloudflare/app-scripts'
import { WRAPPER } from '@yaks/store/app-worker-config'
import {
  type Bound,
  type Config,
  metadata,
} from '@yaks/store/app-worker-config'
import {
  archived,
  type Retirement,
  retirementExports,
  retirements,
} from '@yaks/store/app-migrations'
import { shim, WRAP } from './app-worker-shim.ts'

export type Uploaded = {
  worker: string
  retired: Retirement[]
  archives: string[]
  tag: string | undefined
}

/** Build a script upload from the app configuration and its deployed state. */
export let preparedWorker = (
  config: Config,
  bound: Bound[],
  secrets: Record<string, string>,
  typed: Record<string, string>,
  script?: { migration_tag?: string; named_handlers?: { name: string }[] },
  owner?: { script_name: string; dispatch_namespace: string },
  tags: string[] = [],
): {
  metadata: ReturnType<typeof metadata> & { tags: string[] }
  entry: string
  result: Omit<Uploaded, 'worker'>
} => {
  let tag = script?.migration_tag
  let settings = metadata(config, bound, tag, owner, secrets)
  let planned = new Set(retirements(config.migrations).map((r) => r.to))
  let retired =
    settings.migrations?.steps.flatMap((step) =>
      (step.renamed_classes as Retirement[] ?? []).filter((r) =>
        planned.has(r.to)
      )
    ) ?? []
  let archives = [
    ...new Set([...archived(script ?? {}), ...retired.map((r) => r.to)]),
  ]
  let tunneled = (config.vpc_services ?? []).map((v) => v.binding)
  return {
    metadata: { ...settings, tags: [WRAP, ...tags] },
    entry: shim(config.main, tunneled, config.ai?.binding, typed) +
      retirementExports(archives),
    result: { retired, archives, tag: settings.migrations?.new_tag ?? tag },
  }
}

// The account's Workers API, and what the platform is allowed to say to it.
// The token is the owner's (T-32781): Workers Scripts Edit for this account,
// set with `wrangler secret put CF_WORKERS_TOKEN`. Until it is set, an app
// with a worker deploys its files and is told what is missing — never a 400
// and never a half-deploy.
export let NEEDS_TOKEN: string =
  'this app has a worker.js, and the platform has no token to ' +
  'upload it with (CF_WORKERS_TOKEN) — the files are deployed and serving; ' +
  'the worker is not'

/** Upload an app's worker with its bindings and secrets, wrapped in the
 * platform's own module, and wearing `tags` to be found by. */
export let upload = async (
  env: AppAccount,
  store: string,
  modules: Module[],
  config: Config = {},
  bound: Bound[] = [],
  durableOwner?: string,
  secrets: Record<string, string> = {},
  tags: string[] = [],
): Promise<Uploaded> => {
  let { worker, result } = await uploadScript(
    env,
    store,
    modules,
    WRAPPER,
    async (typed) =>
      preparedWorker(
        config,
        bound,
        secrets,
        typed,
        durableOwner ? undefined : await details(env, store),
        durableOwner
          ? { script_name: durableOwner, dispatch_namespace: namespace(env) }
          : undefined,
        tags,
      ),
  )
  return { worker, ...result }
}
