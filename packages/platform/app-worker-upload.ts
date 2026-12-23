// Prepare upload policy and the generated entry independently of script I/O.
import { type Bound, type Config, metadata } from './app-worker-config.ts'
import {
  archived,
  type Retirement,
  retirementExports,
  retirements,
} from './app-migrations.ts'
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
    metadata: { ...settings, tags: [WRAP] },
    entry: shim(config.main, tunneled, config.ai?.binding, typed) +
      retirementExports(archives),
    result: { retired, archives, tag: settings.migrations?.new_tag ?? tag },
  }
}
