// Bind sandbox intentions separately from existing computer transports.
import { Refused } from '@yaks/graph/errors'
import type { Config, Host } from '@yaks/host'

export let sandboxCapabilities = (
  host: Pick<Host, 'graph'>,
  config: Config,
): NonNullable<Host['sandboxes']> => ({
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
    let { providers } = await resolveOptions(host, config.sandboxes)
    let binding = providers[provider]
    if (!binding) {
      throw new Refused('Sandbox provider is not configured: ' + provider)
    }
    await sandboxNew(host.graph, providers, {
      ...request,
      id,
      provider,
      machine: binding.machine,
    })
    return id
  },
})
