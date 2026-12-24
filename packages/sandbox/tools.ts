// Persisted tool calls are the explicit creation and disposal doors.
import { argsOf, identityEid } from '@yaks/graph'
import type { Runs } from '@yaks/graph/tools'
import { sandboxDispose, sandboxNew, sandboxRestore } from './lifecycle.ts'
import {
  type Configuration,
  type ConfigurationHost,
  resolveOptions,
} from './configuration.ts'

/** Resolve implementation bindings at invocation, after the graph is open. */
export let runs = (
  host: ConfigurationHost,
  configuration: Configuration = {},
): Runs => ({
  sandbox_new: async (call, graph) => {
    let options = await resolveOptions(host, configuration)
    let args = argsOf(call)
    let row = await sandboxNew(graph, options.providers, {
      id: identityEid('sandbox', [call.entity.eid]),
      provider: String(args.provider),
      ...(args.machine ? { machine: String(args.machine) } : {}),
      ...(args.from ? { from: String(args.from) } : {}),
      ...(args.branch ? { branch: String(args.branch) } : {}),
      ...(args.image ? { image: String(args.image) } : {}),
    }, options.tip)
    return [row]
  },
  sandbox_restore: async (call, graph) => {
    let options = await resolveOptions(host, configuration)
    return [
      await sandboxRestore(
        graph,
        options.providers,
        String(argsOf(call).sandbox),
      ),
    ]
  },
  sandbox_dispose: async (call, graph) => {
    let options = await resolveOptions(host, configuration)
    let args = argsOf(call)
    return [
      await sandboxDispose(graph, options.providers, String(args.sandbox)),
    ]
  },
})
