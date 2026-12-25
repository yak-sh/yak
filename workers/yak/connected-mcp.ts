// A person's MCP servers (@yaks/connections/connected-mcp), lent this Worker's
// connections and its tunnels. The tunnel's code is loaded by the first server
// on a machine, which almost nobody has.
import { connectedServers } from '@yaks/connections/connected-mcp'
import { ctxOf } from './connections.ts'
import type { Env } from './env.ts'

export { heardFrom, reaches } from '@yaks/connections/connected-mcp'

export let {
  pageServers,
  mcpPage,
  sourceActed,
  listConnectedCommands,
  runConnectedCommand,
  runConnectedCommands,
  connectedInstructions,
  connectedTools,
  connectedCatalogue,
  serversReach,
} = connectedServers<Env>({
  ctxOf,
  machine: async (env, space, person, asking) =>
    (await import('./tunnel.ts')).machine(env, space, person, asking),
})
