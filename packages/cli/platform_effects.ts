import type { Operation } from '@yaks/effects/invocation'
import type { Host } from '@yaks/host'
import { workspaceEffects } from '@yaks/machine/effects'

/** The box's operations use its chosen workspace connectors. */
export let platformEffects = (h: Host): Record<string, Operation> => ({
  ...h.workspaces
    ? workspaceEffects(
      h.graph,
      async (id, _actor, run) => await run(await h.workspaces!.connect(id)),
    )
    : {},
})
