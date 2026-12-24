// Bind sandbox intentions separately from existing computer transports.
import { Refused } from '@yaks/graph/errors'
import type { Config, Host } from '@yaks/host'
import { type Reveal, revealed } from '@yaks/host/config'
import type { SandboxSource } from '@yaks/sandbox'

// @yaks/git loads only once a sandbox is asked for or made.
let sourceOf = (
  origin: NonNullable<Config['sandboxes']>['origin'],
): SandboxSource | undefined =>
  origin && {
    tip: async () => (await import('@yaks/git/prepare')).tip(origin),
    prepare: async ({ id, from, branch }, workspace, root) => {
      if (!from) return
      let { prepare } = await import('@yaks/git/prepare')
      let start = { from, branch: branch ?? 'sandbox-' + id }
      await prepare(origin, start, workspace, root)
    },
  }

/** A config whose sandbox providers' options read each `{"secret": "NAME"}`
 * from the vault when used, as a plugin's do. */
export let sandboxSecrets = (config: Config, reveal: Reveal): Config => {
  let { sandboxes } = config
  if (!sandboxes?.providers) return config
  let providers = Object.fromEntries(
    Object.entries(sandboxes.providers).map(([name, entry]) => [
      name,
      'use' in entry && entry.with
        ? {
          ...entry,
          with: revealed(entry.with, reveal) as Record<string, unknown>,
        }
        : entry,
    ]),
  )
  return { ...config, sandboxes: { ...sandboxes, providers } }
}

export let sandboxCapabilities = (
  host: Pick<Host, 'graph'>,
  config: Config,
): NonNullable<Host['sandboxes']> => {
  let source = sourceOf(config.sandboxes?.origin)
  return {
    ...source ? { source } : {},
    request: async (id, request = {}) => {
      let provider = request.provider ?? config.sandboxes?.defaultProvider
      if (!provider) {
        let { unlent } = await import('@yaks/machine/targets')
        throw await unlent(host.graph)
      }
      let [{ resolveOptions }, { sandboxNew }] = await Promise.all([
        import('@yaks/sandbox/configuration'),
        import('@yaks/sandbox/lifecycle'),
      ])
      let { providers, tip } = await resolveOptions(
        { graph: host.graph, sandboxes: { source } },
        config.sandboxes,
      )
      let binding = providers[provider]
      if (!binding) {
        throw new Refused('Sandbox provider is not configured: ' + provider)
      }
      await sandboxNew(host.graph, providers, {
        ...request,
        id,
        provider,
        machine: binding.machine,
      }, tip)
      return id
    },
  }
}
