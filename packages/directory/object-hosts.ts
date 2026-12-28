export const BACKUP_METHOD = 'backupStorage'
export const RESTORE_METHOD = 'restoreStorage'
/** The held directory's (./held-directory.ts). */
export const RECOVER_METHOD = 'recoverStorage'

/** Object hosts keep the class names and bindings used by the kernel, Site
 * and query Workers. The update policy travels with the owning Worker. Each
 * host defers, since an immediate update restarts every live object at once
 * and cuts the calls in flight, and takes a deploy immediately when production
 * is failing (@yaks/cloudflare steps.ts `updateMode`). A Builder resumes its
 * checkpointed Operator work after a restart.
 *
 * A Store defers only a few seconds: while an object waits out its deferral,
 * calls sent on the new version queue unanswered until the old instance is
 * gone. Under 30 minutes a store active just before a deploy answered nothing
 * for 61 to 122 s (jeff/sound and locustgrove/directory, Dec 4 to 7), past
 * every reader's 10 s deadline (door.ts `GRAPH_WAIT`). Five seconds lets the
 * calls in flight finish and keeps that wait inside the deadline, and a call
 * the older code refuses is sent again for longer than that (running.ts
 * `skewed`, @yaks/durable-object `backoff`). */
let durableMethods = [
  'specify',
  'open',
  'accept',
  'enter',
  'billed',
  'turn',
] as const

let websocketMethods = [
  'webSocketMessage',
  'webSocketClose',
  'webSocketError',
] as const

export let objectHosts = {
  Store: {
    binding: 'STORE',
    entry: 'store-entry.ts',
    update: { mode: 'deferred', max_delay: 5 },
    methods: [
      BACKUP_METHOD,
      RESTORE_METHOD,
      RECOVER_METHOD,
      'tick',
      'alarm',
      'fetch',
      ...websocketMethods,
      ...durableMethods,
    ],
  },
  Builder: {
    binding: 'BUILDER',
    entry: 'builder-entry.ts',
    update: { mode: 'deferred', max_delay: 1800 },
    methods: [
      BACKUP_METHOD,
      RESTORE_METHOD,
      'alarm',
      'fetch',
      ...websocketMethods,
      ...durableMethods,
    ],
  },
} as const

export type ObjectHost = keyof typeof objectHosts

export type ObjectOwners = Partial<Record<ObjectHost, string>>

export let objectScript = (kernel: string, kind: ObjectHost) =>
  `yak-${kind.toLowerCase()}${kernel.slice('yak'.length)}`

/** The kernel's script, from its own name or an object host's. */
export let kernelOf = (script: string): string =>
  script.replace(/-(store|builder)/, '')

/** Resolve the particular namespaces the kernel binds. Existing bindings
 * follow a transfer, but a new upload must name the current owner. */
export let objectOwners = (
  kernel: string,
  namespaces: { id: string; class: string; script: string }[],
  bindings: { name: string; namespace_id?: string }[],
): ObjectOwners =>
  Object.fromEntries(
    Object.entries(objectHosts).flatMap(([kind, { binding }]) => {
      let id = bindings.find(({ name }) => name == binding)?.namespace_id
      let owner = namespaces.find((ns) => ns.id == id && ns.class == kind)
      return owner && owner.script != kernel ? [[kind, owner.script]] : []
    }),
  )

type ObjectConfig = {
  durable_objects?: {
    bindings?: { name: string; class_name: string; script_name?: string }[]
  }
  env?: Record<string, ObjectConfig>
}

export let bindObjectHosts = (
  config: ObjectConfig,
  env: string | undefined,
  owners: ObjectOwners,
): boolean => {
  let chosen = env ? config.env?.[env] : config
  let changed = false
  for (let binding of chosen?.durable_objects?.bindings ?? []) {
    let owner = owners[binding.class_name as ObjectHost]
    if (!owner || owner == binding.script_name) continue
    binding.script_name = owner
    changed = true
  }
  return changed
}

type Service = { binding: string; service: string; entrypoint?: string }
type HostConfig = ObjectConfig & Record<string, unknown> & {
  compatibility_flags?: string[]
  services?: Service[]
  vars?: Record<string, unknown>
  queues?: { producers?: unknown[]; consumers?: unknown[] }
  workflows?: { name: string; class_name: string; script_name?: string }[]
  env?: Record<string, HostConfig>
}

let shared = [
  'ai',
  'analytics_engine_datasets',
  'browser',
  'd1_databases',
  'images',
  'kv_namespaces',
  'media',
  'r2_buckets',
  'ratelimits',
  'send_email',
  'stream',
  'version_metadata',
  'worker_loaders',
]

/** Compose an object host from the kernel's environment. It serves no
 * routes. Kernel assets and workflows stay with the Worker that serves
 * them, and each object namespace keeps its own lifecycle. A host goes live
 * before the kernel, so of the kernel's own objects it binds only those the
 * serving kernel binds (`standing`, by binding name, when given): a class the
 * kernel's deploy is creating has no namespace to bind yet, and joins the
 * host's next deploy. */
type ObjectHostConfig = {
  name: string
  main: 'builder-entry.ts' | 'store-entry.ts'
  account_id: unknown
  compatibility_date: unknown
  compatibility_flags: string[] | undefined
  limits: unknown
  observability: unknown
  workers_dev: boolean
  preview_urls: boolean
  services: Service[]
  vars: Record<string, unknown>
  durable_objects: {
    bindings: {
      name: string
      class_name: string
      script_name?: string | undefined
    }[] | undefined
    code_update_strategy: {
      readonly mode: 'deferred'
      readonly max_delay: 5
    } | {
      readonly mode: 'deferred'
      readonly max_delay: 1800
    }
  }
  queues: {
    producers: unknown[]
  }
  workflows: {
    name: string
    class_name: string
    script_name: string
  }[] | undefined
}

export let objectHostConfig = (
  config: HostConfig,
  env: string | undefined,
  kernel: string,
  kind: ObjectHost,
  owners: ObjectOwners,
  standing?: string[],
): ObjectHostConfig => {
  let from = env ? config.env?.[env] ?? config : config
  let name = objectScript(kernel, kind)
  let services: Service[] = [
    ...from.services ?? [],
    { binding: 'ASSETS', service: kernel, entrypoint: 'ObjectAssets' },
    ...from.dispatch_namespaces
      ? [{
        binding: 'APP_DISPATCH',
        service: kernel,
        entrypoint: 'AppDispatch',
      }]
      : [],
  ]
  let bindings = from.durable_objects?.bindings?.flatMap((binding) => {
    let { script_name, ...rest } = binding
    let at = owners[binding.class_name as ObjectHost] ?? script_name ?? kernel
    if (at == kernel && standing && !standing.includes(binding.name)) return []
    return [{ ...rest, ...at != name ? { script_name: at } : {} }]
  })
  let vars: Record<string, unknown> = {
    ...from.vars,
    WORKER_NAME: name,
    ...kind == 'Store' ? { STORE_RELEASE_OWNER: name } : {},
  }
  return {
    ...Object.fromEntries(
      shared.filter((key) => key in from).map((key) => [key, from[key]]),
    ),
    name,
    main: objectHosts[kind].entry,
    account_id: from.account_id ?? config.account_id,
    compatibility_date: from.compatibility_date ?? config.compatibility_date,
    compatibility_flags:
      (from.compatibility_flags ?? config.compatibility_flags)
        ?.filter((flag) => flag != 'new_module_registry'),
    limits: from.limits ?? config.limits,
    observability: from.observability ?? config.observability,
    workers_dev: false,
    preview_urls: false,
    services,
    vars,
    durable_objects: {
      bindings,
      code_update_strategy: objectHosts[kind].update,
    },
    queues: { producers: from.queues?.producers ?? [] },
    workflows: from.workflows?.map((workflow) => ({
      ...workflow,
      script_name: workflow.script_name ?? kernel,
    })),
  }
}
