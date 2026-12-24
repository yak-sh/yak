import * as system from '@yaks/process/system'
import { importing } from '@yaks/fp/imports'
// Bind explicitly configured computer transports to existing workspace records.
// No connector is enabled by the graph server's own launch directory.
import type { Config, Host } from '@yaks/host'
import type { ComputerConnector } from '@yaks/machine'
import type { Comp } from '@yaks/graph'

// Every command composes a host and few reach a workspace, so what connects
// one loads when one is asked for.
let connecting = async () => ({
  ...await import('@yaks/machine/connectors'),
  ...await import('@yaks/machine/workspaces'),
  ...await import('@yaks/sandbox/configuration'),
  ...await import('@yaks/sandbox/lifecycle'),
  ...await import('@yaks/session/who'),
})

export let workspaceCapabilities = (
  host: Pick<Host, 'graph'>,
  config: Config,
): Host['workspaces'] => {
  // This CLI already has the local computer's OS doors. Availability does not
  // select a workspace, and remote/unknown placements still never go local.
  let configured = config.workspaces ?? {
    connectors: {},
    receipts: config.db && config.db != ':memory:'
      ? (config.db.slice(0, config.db.lastIndexOf('/')) || '.') +
        '/workspace-receipts'
      : (system.env.get('TMPDIR') ?? '/tmp') + '/yak-workspace-receipts-' +
        system.uid(),
  }
  return {
    connect: async (id) => {
      let {
        localConnector,
        resolveOptions,
        sandboxConnect,
        sessionVars,
        sshConnector,
        workspaces,
      } = await connecting()
      let connectors: Record<string, ComputerConnector> = {
        local: localConnector(),
      }
      for (let [name, source] of Object.entries(configured.connectors)) {
        if (source.use == '@yaks/machine/local') {
          connectors[name] = localConnector()
        } else if (source.use == '@yaks/machine/ssh') {
          connectors[name] = sshConnector(source.with)
        } else {
          let loaded = await importing(import.meta.resolve(source.use))
          if (typeof loaded.connector != 'function') {
            throw new Error(
              'Connector module must export connector: ' + source.use,
            )
          }
          connectors[name] = await loaded.connector(source.with ?? {})
        }
      }
      return await workspaces(host.graph, {
        connectors,
        receipts: configured.receipts,
        // A `yak` a session's shell runs writes as that session (run.ts `via`).
        env: sessionVars,
        // A checkout collected while its session was settled stands again
        // where it was once the session, or a child sharing it, works on.
        enter: async (row) => {
          if (!(row.worktree as Comp | undefined)?.managed) return
          let { localFilesystem, restore } = await import('@yaks/git/host')
          let here = (await localFilesystem(host.graph)).workspace as Comp
          // Another computer's checkouts are its own to put back.
          if ((row.workspace as Comp).machine != here.machine) return
          await restore(host.graph, row)
        },
        sandbox: async (id) =>
          (await sandboxConnect(
            host.graph,
            (await resolveOptions(host, config.sandboxes)).providers,
            id,
          )).workspace,
      }).connect(id)
    },
  }
}
