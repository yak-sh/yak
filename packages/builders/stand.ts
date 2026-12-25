// A builder may name a tool its host registers before anything has called it,
// so before the tool has a row: a local stack's plugin tool, or a store last
// deployed before the tool existed. Every door that builds stands it up first.

import type { Bundle, Eid, NamedTool } from '@yaks/graph'
import { type Runner, toolEid } from '@yaks/tools'

/** Writes the row of a tool a host registers. */
export type Stand = (tool: Eid) => Promise<unknown>

/** How this host stands a tool's row up; none where it runs no tools. The
 * host builds its runner late, so it is asked for only when needed. */
export let standing = (
  host: { tools?: NamedTool[]; runner?: Runner },
): Stand | undefined =>
  'runner' in host
    ? (to) =>
      host.runner!.ensure(
        (host.tools ?? []).filter((t) => toolEid(t.name) == to).map((t) =>
          t.name
        ),
      )
    : undefined

/** Stand up the tool a builder names, when it has no row yet. */
export let standUp = async (
  tx: { get: (eids: Eid[]) => Bundle[] | Promise<Bundle[]> },
  to: Eid,
  stand?: Stand,
): Promise<void> => {
  if (to && stand && !(await tx.get([to]))[0]?.tool) await stand(to)
}

/** Where a store stands a tool's row up for a host that runs its builders over
 * its door. */
export let STAND = '/builders/stand'

/** That path, for a host to serve to requests it trusts (@yaks/api
 * `Options.trusted`). */
export let standDoor = (
  host: () => { tools?: NamedTool[]; runner?: Runner },
): Record<string, (request: Request) => Promise<Response>> => ({
  [STAND]: async (request) => {
    let { tool } = await request.json() as { tool: Eid }
    await standing(host())?.(tool)
    return new Response(null, { status: 204 })
  },
})
