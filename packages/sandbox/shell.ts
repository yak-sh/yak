// What a store lends its builders' shell jobs (@yaks/builders/shell): the
// app's own workspace, for a job an app editor wrote. The host says who may
// edit the app and opens the workspace, so nothing here names a container.
import type { Lend } from '@yaks/builders/shell'
import type { Actor, Bundle, Comp, Graph } from '@yaks/graph'
import { who } from '@yaks/graph/call'
import type { Workspace } from '@yaks/machine'
import { POOL_BUSY } from './cloudflare.ts'
import { Busy, CallError } from '@yaks/tools/errors'

/** The least a job waits before it asks a full pool again. */
let BUSY_WAIT = 60_000

/** What a host opens for the actor behind a call: whether they may edit the
 * app, and the app's workspace for as long as `run` runs. */
export type Opened = {
  edits: boolean
  use: <T>(run: (ws: Workspace) => Promise<T>) => Promise<T>
}

// A value's JSON with its keys in order and its nulls left out, so a job
// frozen on a call compares equal to the one its builder wears.
let plain = (v: unknown): string =>
  JSON.stringify(
    v,
    (_key, value) =>
      value && typeof value == 'object' && !Array.isArray(value)
        ? Object.fromEntries(
          Object.entries(value).filter(([, x]) => x != null).toSorted(
            ([a], [b]) => a < b ? -1 : 1,
          ),
        )
        : value,
  )

// Whether the call's job is the one its builder wears. Only an app editor
// writes a builder or a shell_job (@yaks/platform/app-authority `FLOORS`), while anyone
// whose row the builder reads can be the one a call is signed by.
let builders = async (call: Bundle, graph: Graph): Promise<boolean> => {
  let asked = call.call as Comp
  let [build] = await graph.get([String(asked.source)])
  let id = (build?.build as Comp | undefined)?.builder
  let [builder] = id ? await graph.get([String(id)]) : []
  let job = (asked.args as Comp | undefined)?.shell_job
  return !!builder?.builder && !!builder.shell_job && !!job &&
    plain(builder.shell_job) == plain(job)
}

/** The store's lend. A job runs when an editor asked for it or when it is its
 * builder's own. A full pool is `Busy`, which the shell tool asks again. */
export let shellLend =
  (open: (actor: Actor | undefined) => Promise<Opened>): Lend =>
  async (call, graph, body) => {
    let { edits, use } = await open(who(call) ?? undefined)
    if (!edits && !await builders(call, graph)) {
      throw new CallError('access', 'A shell job requires an app editor.')
    }
    try {
      return await use(body)
    } catch (error) {
      // The sandbox throws a plain Error when its pool stays full. Workbench
      // retrying may turn it into a refusal first. Either way the pool is full.
      if (error instanceof Error && error.message == POOL_BUSY) {
        throw new Busy(POOL_BUSY, BUSY_WAIT)
      }
      throw error
    }
  }
