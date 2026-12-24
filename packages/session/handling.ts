// Every session handler a host binds, in one place: transcripts advanced
// (./run.ts), a person's comment taken up (./start.ts) and sessions titled
// (./title.ts). A host gives each its data, and leaves none out.
import type { Handlers } from '@yaks/effects'
import type { Graph } from '@yaks/graph'
import { type Runner, running } from './run.ts'
import { type Starting, starting } from './start.ts'
import { type Titles, titling } from './title.ts'

/** What a host lends its sessions. */
export type Handling = {
  /** how a step is taken, and by whom */
  runner: Runner | Promise<Runner>
  /** the runner one transcript is answered with (./run.ts `running`) */
  scope?: Parameters<typeof running>[2]
  /** what a session started on a comment opens with, and how many may be at
   * work at once */
  starts: Starting
  /** the model that titles a session */
  titles: Titles
}

/**
 * The handlers of every session effect, over what the host lends.
 *
 * ```ts
 * import { handling } from '@yaks/session'
 *
 * // fx.handle(handling(graph, { runner, starts: { opening }, titles }))
 * ```
 */
export let handling = (
  g: Graph,
  { runner, scope, starts, titles }: Handling,
): Handlers => ({
  ...running(g, runner, scope),
  ...starting(g, starts),
  ...titling(g, titles),
})
