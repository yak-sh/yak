// A tool's row is written when something first calls it, so one a host only
// registers may have none yet: a local stack's plugin tool, or a store last
// deployed before the tool existed. Whoever names a tool before calling it
// stands its row up first. A host that opens no graph asks its store to, since
// only the store holds the tools.
import type { Eid, NamedTool } from '@yaks/graph'
import { type Go, posting } from './over.ts'
import { toolEid } from './result.ts'
import type { Runner } from './runner.ts'

/** Writes the row of a tool a host registers. */
export type Stand = (tool: Eid) => Promise<unknown>

/** What stands a row up: the tools a host registers and what runs them, or the
 * way its store lends it. */
export type Standing = {
  tools?: NamedTool[]
  runner?: Pick<Runner, 'ensure'>
  stand?: Stand
}

/** How this host stands a tool's row up; none where it runs no tools. The
 * host builds its runner late, so it is asked for only when needed. */
export let standing = (host: Standing): Stand | undefined =>
  host.stand ??
    ('runner' in host
      ? (to) =>
        host.runner!.ensure(
          (host.tools ?? []).filter((t) => toolEid(t.name) == to).map((t) =>
            t.name
          ),
        )
      : undefined)

/** Where a store stands a tool's row up for a host that works over its door. */
export let STAND = '/builders/stand'

/** That path, for a host to serve to requests it trusts (@yaks/api
 * `Options.trusted`). */
export let standDoor = (
  host: () => Standing,
): Record<string, (request: Request) => Promise<Response>> => ({
  [STAND]: async (request) => {
    let { tool } = await request.json() as { tool: Eid }
    await standing(host())?.(tool)
    return Response.json(null)
  },
})

/** The other half: {@link Stand} over a store's door. */
export let standOver = (go: Go): Stand => (tool) => posting(go)(STAND, { tool })
